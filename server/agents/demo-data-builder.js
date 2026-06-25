import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../db/database.js';
import { llmCall } from '../llm/client.js';
import { DEMO_DATA_BUILDER_SYSTEM_PROMPT } from '../llm/langgraph-prompts.js';
import { resolveAgentModel } from '../llm/model-router.js';
import { buildCloudSyncRepActionBeat, REP_MAP } from './demo-narratives.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '../../packages/fixtures/deals');

/**
 * Demo Data Builder Agent
 * Generates or enriches timeline fixtures that showcase multi-agent capabilities.
 */
export async function runDemoDataBuilderAgent({
  dealId = 'deal-acme-corp',
  narrative = 'rfp_submission_failure',
  useLlm = false,
  writeFixture = false,
  reloadDb = true,
}) {
  const meta = REP_MAP[dealId] || {
    rep_id: 'rep-alex',
    rep_name: 'Alex M.',
    deal_name: dealId.replace('deal-', ''),
  };

  let events;

  if (useLlm) {
    const userPrompt = `
Build a demo timeline for:
- deal_id: ${dealId}
- deal_name: ${meta.deal_name}
- rep_id: ${meta.rep_id}
- narrative: ${narrative}
- arr: ${dealId === 'deal-acme-corp' ? 1250000 : dealId === 'deal-cloudsync' ? 850000 : 2100000}

Timeline slider: EXACTLY 4 ingest hops. Output timeline_hops[] with scenario-specific labels and hop-tagged events — vary dates and copy every run.
Must include 2 catalog alert_raised + recommendation_made pairs (template triggers) and deal close on hop 4.
`;
    const raw = await llmCall({
      systemPrompt: DEMO_DATA_BUILDER_SYSTEM_PROMPT,
      userPrompt,
      responseFormat: 'json',
      temperature: 0.3,
      dealId,
      agentType: 'demo_data_builder',
      model: resolveAgentModel('demo_data_builder'),
    });
    const parsed = JSON.parse(raw);
    events = parsed.events || [];
  } else {
    events = buildDeterministicNarrative(dealId, narrative);
  }

  const fixture = {
    deal_id: dealId,
    deal_name: meta.deal_name,
    rep_id: meta.rep_id,
    narrative,
    demo_beats: describeBeats(events),
    events,
  };

  if (writeFixture) {
    mkdirSync(FIXTURES_DIR, { recursive: true });
    const outPath = path.join(FIXTURES_DIR, `${dealId.replace('deal-', '')}.json`);
    writeFileSync(outPath, JSON.stringify(fixture, null, 2));
    console.log(`[DemoDataBuilder] Wrote fixture: ${outPath}`);
  }

  if (reloadDb) {
    await loadEventsIntoDb(fixture);
  }

  return fixture;
}

function buildDeterministicNarrative(dealId, narrative) {
  const fixturePath = path.join(FIXTURES_DIR, `${dealId.replace('deal-', '')}.json`);
  if (!existsSync(fixturePath)) {
    throw new Error(`No base fixture for ${dealId}`);
  }
  const base = JSON.parse(readFileSync(fixturePath, 'utf-8'));
  let events = [...base.events];

  if (narrative === 'quote_submission_failure' && dealId === 'deal-cloudsync') {
    events = [...events, ...buildCloudSyncRepActionBeat()];
  }

  if (narrative === 'full_demo_pack') {
    if (dealId === 'deal-cloudsync') {
      const hasLegal = events.some((e) => e.id === 'evt-cs-rec-legal');
      if (!hasLegal) events = [...events, ...buildCloudSyncRepActionBeat()];
    }
  }

  return events.sort((a, b) => new Date(a.ts) - new Date(b.ts));
}

function describeBeats(events) {
  const beats = [];
  if (events.some((e) => e.event_type === 'stage_changed')) beats.push('discovery');
  if (events.some((e) => e.event_type === 'email_sent' && !e.payload?.gated_write)) beats.push('velocity');
  if (events.some((e) => e.event_type === 'alert_raised')) beats.push('live_alert');
  if (events.some((e) => e.event_type === 'recommendation_made')) beats.push('hitl_pause');
  if (events.some((e) => e.event_type === 'manager_feedback')) beats.push('hitl_resume');
  if (events.some((e) => e.event_type === 'email_sent' && e.payload?.gated_write)) beats.push('gated_write');
  if (events.some((e) => e.event_type === 'deal_closed_lost')) beats.push('close');
  if (events.some((e) => e.event_type === 'loss_rca' || e.event_type === 'pattern_written')) beats.push('retro_learnings');
  return beats;
}

async function loadEventsIntoDb(fixture) {
  db.prepare(`DELETE FROM events WHERE deal_id = ?`).run(fixture.deal_id);
  db.exec(`DELETE FROM activity_feed`);
  db.exec(`DELETE FROM recommendations`);
  db.exec(`DELETE FROM agent_checkpoints`);
  db.exec(`UPDATE alerts SET dismissed = 0`);
  db.prepare(`UPDATE sim_state SET sim_now = NULL WHERE id = 'global'`).run();

  const insert = db.prepare(`
    INSERT INTO events (id, deal_id, source, event_type, ts, actor, payload, derived, ingested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `);

  for (const evt of fixture.events) {
    insert.run(
      evt.id,
      fixture.deal_id,
      evt.source,
      evt.event_type,
      evt.ts,
      evt.actor,
      JSON.stringify(evt.payload || {}),
      JSON.stringify(evt.derived || null)
    );
  }

  console.log(`[DemoDataBuilder] Loaded ${fixture.events.length} events for ${fixture.deal_id}`);
}

export function listDemoNarratives() {
  return [
    { id: 'rfp_submission_failure', deal_id: 'deal-acme-corp', description: 'Acme RFP incomplete at deadline → HITL → loss → team learnings' },
    { id: 'quote_submission_failure', deal_id: 'deal-cloudsync', description: 'CloudSync quote portal rejection → CFO approval → loss' },
    { id: 'competitive_pricing_loss', deal_id: 'deal-techflow', description: 'TechFlow incumbent undercut → no counter → loss RCA' },
  ];
}
