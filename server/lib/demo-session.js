import db from '../db/database.js';
import { generateDemoRun } from './demo-generator.js';
import { getActiveDemoRun } from './demo-run-context.js';
import {
  loadCatalogForRun,
  extractAgentTriggers,
  enrichStakeholderCatalogEvents,
} from './demo-catalog.js';
import { resolveTimelineHops } from './timeline-hops.js';
import { persistActiveDemoRun } from './demo-run-persistence.js';
import { pickRandomScenario, inferScenarioFromPrompt } from './demo-scenario-picker.js';
import { resolveCustomDemoEvents } from './custom-demo-builder.js';

export const DEFAULT_DEMO_SCENARIO = 'techflow_exec_ghost';

export const DEMO_SCENARIOS = [
  {
    id: 'full_portfolio',
    label: 'Full portfolio replay',
    description: 'All 3 deals — timeline replays CRM signals; agents run at alert beats only.',
    deals: ['deal-acme-corp', 'deal-cloudsync', 'deal-techflow'],
    narrative: 'full_portfolio',
  },
  {
    id: 'acme_infosec_stall',
    label: 'CFO disengagement → RFP failure → loss',
    description: 'CFO ghosts on budget; security RFP incomplete at deadline; competitor submitted; retro RCA.',
    deals: ['deal-acme-corp'],
    narrative: 'rfp_submission_failure',
  },
  {
    id: 'cloudsync_legal',
    label: 'Legal stall → quote rejection → loss',
    description: 'Legal MSA ghosting; then procurement portal rejects discount; CFO approval missing; team pattern.',
    deals: ['deal-cloudsync'],
    narrative: 'quote_submission_failure',
  },
  {
    id: 'techflow_exec_ghost',
    label: 'Exec disengagement + competitive pricing → loss',
    description: 'VP sponsor ghosts; CFO has no mandate — then IncumbentCo undercuts 22% with no counter.',
    deals: ['deal-techflow'],
    narrative: 'competitive_pricing_loss',
  },
];

export const NARRATIVE_LABELS = {
  rfp_submission_failure: 'RFP submission failure',
  quote_submission_failure: 'Quote submission failure',
  competitive_pricing_loss: 'Competitive pricing gap',
  full_portfolio: 'Full portfolio',
};

function dealToRunInfo(deal) {
  return {
    id: deal.id,
    name: deal.name,
    arr: deal.arr,
    stage: deal.stage,
    narrative: deal.narrative || null,
    narrative_label: NARRATIVE_LABELS[deal.narrative] || deal.narrative || null,
  };
}

/** Deal shell only — no contacts, comms, edges, or ingested events until timeline advance. */
function seedDealShell(deal) {
  const now = new Date().toISOString();

  db.prepare(`
    INSERT OR REPLACE INTO deals (id, name, arr, stage, close_date, lead_source, competitors, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    deal.id,
    deal.name,
    deal.arr,
    'Not Started',
    deal.close_date,
    deal.lead_source,
    deal.competitors,
    deal.notes,
    now,
    now
  );

  db.prepare(`DELETE FROM contacts WHERE deal_id = ?`).run(deal.id);
  db.prepare(`DELETE FROM relationship_edges WHERE deal_id = ?`).run(deal.id);
  db.prepare(`DELETE FROM communications WHERE deal_id = ?`).run(deal.id);
}

function clearRuntimeState() {
  db.exec(`DELETE FROM deals`);
  db.exec(`DELETE FROM activity_feed`);
  db.exec(`DELETE FROM recommendations`);
  db.exec(`DELETE FROM agent_checkpoints`);
  db.exec(`DELETE FROM deal_agent_runs`);
  db.exec(`DELETE FROM deal_agent_state`);
  db.exec(`DELETE FROM alerts`);
  db.exec(`DELETE FROM pattern_library`);
  db.exec(`DELETE FROM events`);
  db.exec(`DELETE FROM contacts`);
  db.exec(`DELETE FROM relationship_edges`);
  db.exec(`DELETE FROM communications`);
  db.exec(`DELETE FROM demo_catalog_events`);
  db.exec(`DELETE FROM demo_catalog_edges`);
  db.exec(`DELETE FROM demo_agent_triggers`);
  db.exec(`DELETE FROM demo_catalog_hops`);
  db.prepare(`UPDATE sim_state SET sim_now = NULL WHERE id = 'global'`).run();
}

function resolveScenarios(scenarioIds) {
  if (!scenarioIds?.length) return [DEMO_SCENARIOS[0]];
  return scenarioIds.map((id) => {
    const s = DEMO_SCENARIOS.find((x) => x.id === id);
    if (!s) throw new Error(`Unknown scenario: ${id}`);
    return s;
  });
}

/**
 * Reset runtime and load narrative catalog (templates). Live CRM/graph/comms
 * materialize only when the timeline slider advances.
 */
export async function startDemoSession(scenarioIds = [DEFAULT_DEMO_SCENARIO], options = {}) {
  const { mode = 'preset', customPrompt = null } = options;

  let resolvedIds = scenarioIds;
  if (mode === 'random') {
    const picked = pickRandomScenario(DEMO_SCENARIOS);
    resolvedIds = [picked.id];
  } else if (mode === 'custom' && customPrompt?.trim()) {
    const inferred = inferScenarioFromPrompt(customPrompt, DEMO_SCENARIOS);
    resolvedIds = [inferred.id];
  }

  const scenarios = resolveScenarios(resolvedIds);
  const activeDeals = [...new Set(scenarios.flatMap((s) => s.deals))];

  if (scenarios.some((s) => s.id === 'full_portfolio')) {
    return startDemoSession(['acme_infosec_stall', 'cloudsync_legal', 'techflow_exec_ghost'], options);
  }

  clearRuntimeState();

  const run = generateDemoRun(activeDeals, scenarios);
  let customBuildSource = null;

  if (mode === 'custom' && customPrompt?.trim() && activeDeals.length === 1) {
    const dealId = activeDeals[0];
    const deal = run.deals[dealId];
    const meta = run.repMap[dealId];

    const { events, source, timeline_hops: customTimelineHops } = await resolveCustomDemoEvents({
      customPrompt,
      dealId,
      dealName: deal.name,
      repName: meta.rep_name,
      repId: meta.rep_id,
      arr: deal.arr,
      stakeholders: deal.stakeholders,
      replacements: [],
      fallbackEvents: deal.events,
    });

    deal.events = events;
    deal.timeline_hops = customTimelineHops;
    deal.notes = `${deal.notes}\n\nCustom scenario: ${customPrompt.trim().slice(0, 280)}`;
    customBuildSource = source;
  }

  for (const dealId of activeDeals) {
    const deal = run.deals[dealId];
    seedDealShell(deal);

    const catalogEvents = enrichStakeholderCatalogEvents(deal.events, deal.stakeholders);
    const agentTriggers = extractAgentTriggers(catalogEvents, dealId, run.runId);
    const timelineHops = resolveTimelineHops({
      events: catalogEvents,
      timelineHops: deal.timeline_hops,
      narrative: deal.narrative,
      dealName: deal.name,
      repName: run.repMap[dealId]?.rep_name,
      competitors: deal.competitors,
      stakeholders: deal.stakeholders,
    });

    loadCatalogForRun({
      runId: run.runId,
      dealId,
      events: catalogEvents,
      edges: deal.relationships.map((r) => ({
        id: `${dealId}_${r.source}_${r.target}`,
        source: r.source,
        target: r.target,
        type: r.type,
        strength: r.strength,
        dashed: r.dashed,
        color: r.color,
      })),
      agentTriggers,
      timelineHops,
    });
  }

  const catalogCount = db.prepare(`
    SELECT COUNT(*) as c FROM demo_catalog_events WHERE run_id = ?
  `).get(run.runId).c;

  console.log(
    `[DemoSession] Run ${run.runId} — ${run.portfolioLabel} — ${catalogCount} catalog events (live tables empty until slider)`
  );

  persistActiveDemoRun(run);

  return {
    status: 'ok',
    run_id: run.runId,
    portfolio_label: run.portfolioLabel,
    scenarios: scenarios.map((s) => ({ id: s.id, label: s.label })),
    mode,
    custom_prompt: customPrompt?.trim() || null,
    custom_build_source: customBuildSource,
    deals: activeDeals,
    deal_names: run.seededDeals,
    loaded: run.seededDeals,
    sim_now: null,
    catalog_events: catalogCount,
    live_seeded: false,
  };
}

export function listDemoScenarios() {
  return DEMO_SCENARIOS.map(({ id, label, description, deals }) => ({ id, label, description, deals }));
}

export function getDemoDeals() {
  const run = getActiveDemoRun();
  const narrativeByDealId = run
    ? Object.fromEntries(Object.values(run.deals).map((d) => [d.id, d.narrative]))
    : {};

  const rows = db.prepare(`SELECT id, name, arr, stage FROM deals ORDER BY name`).all();
  return rows.map((row) => {
    const narrative = narrativeByDealId[row.id] || null;
    return {
      id: row.id,
      name: row.name,
      arr: row.arr,
      stage: row.stage,
      narrative,
      narrative_label: narrative ? (NARRATIVE_LABELS[narrative] || narrative) : null,
    };
  });
}

export { dealToRunInfo };
export { restoreActiveDemoRun, rehydrateDealShellsFromRun } from './demo-run-persistence.js';
