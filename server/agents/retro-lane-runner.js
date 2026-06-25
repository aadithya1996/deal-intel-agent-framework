import { randomUUID } from 'crypto';
import db from '../db/database.js';
import { gatherContext } from '../agents/context-gatherer.js';
import { runLangGraphAgent } from './langgraph/agent-llm.js';
import { processEvent } from '../lib/hitl-ingest.js';
import { getActiveDemoRun } from '../lib/demo-run-context.js';
import { createAgentRun, updateAgentRun } from '../lib/deal-agent-state.js';
import { demoEvents } from '../lib/demo-events.js';

function parsePayload(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function getCatalogRetroTemplate(runId, dealId, eventType) {
  const row = db.prepare(`
    SELECT * FROM demo_catalog_events
    WHERE run_id = ? AND deal_id = ? AND event_type = ?
    ORDER BY ts ASC LIMIT 1
  `).get(runId, dealId, eventType);
  if (!row) return null;
  return parsePayload(row.payload);
}

function persistRetroEvent(evt) {
  db.prepare(`
    INSERT OR REPLACE INTO events (id, deal_id, source, event_type, ts, actor, payload, derived, ingested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(
    evt.id,
    evt.deal_id,
    evt.source,
    evt.event_type,
    evt.ts,
    evt.actor,
    JSON.stringify(evt.payload),
    new Date().toISOString(),
  );
  processEvent({ ...evt, payload: JSON.stringify(evt.payload) });
}

function buildLossRcaEvent(dealId, simNow, agentOutput, template) {
  const ts = simNow;
  const primary = agentOutput?.primary_cause || {};
  return {
    id: `evt-retro-rca-${randomUUID().slice(0, 8)}`,
    deal_id: dealId,
    source: 'system',
    event_type: 'loss_rca',
    ts,
    actor: 'system',
    payload: {
      pattern_id: template?.pattern_id || `pat-${dealId.slice(-6)}-rca`,
      scope: 'deal',
      title: primary.title || template?.title || 'Loss root cause analysis',
      summary: primary.summary || agentOutput?.counterfactual || template?.summary || 'Deal loss RCA',
      evidence: primary.citations || template?.evidence || [],
      primary_cause: primary,
      contributing_factors: agentOutput?.contributing_factors || [],
      missed_signals: agentOutput?.missed_signals || [],
    },
  };
}

function buildPatternEvent(dealId, simNow, agentOutput, template) {
  const ts = simNow;
  return {
    id: `evt-retro-pattern-${randomUUID().slice(0, 8)}`,
    deal_id: dealId,
    source: 'system',
    event_type: 'pattern_written',
    ts,
    actor: 'system',
    payload: {
      pattern_id: template?.pattern_id || `pat-team-${randomUUID().slice(0, 4)}`,
      scope: agentOutput?.scope || template?.scope || 'team',
      title: agentOutput?.title || template?.title || 'Team learning pattern',
      summary: agentOutput?.summary || template?.summary || '',
      evidence: agentOutput?.evidence || template?.evidence || [],
      source_deal_ids: agentOutput?.source_deal_ids || template?.source_deal_ids || [dealId],
      kind: agentOutput?.kind || 'anti_pattern',
    },
  };
}

/**
 * Retro lane — runs ONLY on deal close (decoupled from live lane graph).
 */
export async function runRetroLaneForDeal(dealId, simNow, closeEventType = 'deal_closed_lost') {
  const run = getActiveDemoRun();
  const runId = run?.runId;
  const agentRunId = createAgentRun({
    dealId,
    runTs: simNow,
    lane: 'retro',
    triggerReason: `${closeEventType} — retro lane`,
  });

  demoEvents.emit('live_lane_progress', {
    type: 'retro_started',
    deal_id: dealId,
    sim_now: simNow,
  });

  const context = gatherContext(dealId, simNow, 90);
  context.close_event_type = closeEventType;

  const rcaTemplate = runId ? getCatalogRetroTemplate(runId, dealId, 'loss_rca') : null;
  const patternTemplate = runId ? getCatalogRetroTemplate(runId, dealId, 'pattern_written') : null;

  let lossRca;
  let learningSynth;

  try {
    lossRca = await runLangGraphAgent(
      'loss_rca',
      JSON.stringify(context, null, 2),
      dealId,
    );
  } catch (err) {
    console.warn(`[RetroLane] loss_rca failed for ${dealId}, using catalog template:`, err.message);
    lossRca = { primary_cause: { title: rcaTemplate?.title, summary: rcaTemplate?.summary, citations: rcaTemplate?.evidence } };
  }

  try {
    learningSynth = await runLangGraphAgent(
      'learning_synthesizer',
      JSON.stringify({ deal_context: context, loss_rca: lossRca }, null, 2),
      dealId,
    );
  } catch (err) {
    console.warn(`[RetroLane] learning_synthesizer failed for ${dealId}, using catalog template:`, err.message);
    learningSynth = patternTemplate;
  }

  const rcaEvt = buildLossRcaEvent(dealId, simNow, lossRca, rcaTemplate);
  const patternEvt = buildPatternEvent(dealId, simNow, learningSynth, patternTemplate);

  persistRetroEvent(rcaEvt);
  persistRetroEvent(patternEvt);

  updateAgentRun(agentRunId, {
    status: 'complete',
    output_summary: `${rcaEvt.payload.title} · ${patternEvt.payload.title}`,
    agent_trace: JSON.stringify([
      { node: 'loss_rca', status: 'complete', summary: rcaEvt.payload.summary?.slice(0, 80) },
      { node: 'learning_synthesizer', status: 'complete', summary: patternEvt.payload.title },
    ]),
  });

  demoEvents.emit('live_lane_progress', {
    type: 'retro_complete',
    deal_id: dealId,
    sim_now: simNow,
    events: [rcaEvt.id, patternEvt.id],
  });

  return { run_id: agentRunId, events: [rcaEvt, patternEvt] };
}

export async function runRetroLaneForClosedDeals(closedDeals, simNow) {
  const results = [];
  for (const { deal_id: dealId, event_type: closeType } of closedDeals) {
    try {
      const result = await runRetroLaneForDeal(dealId, simNow, closeType);
      results.push({ deal_id: dealId, ...result });
    } catch (err) {
      console.error(`[RetroLane] Failed for ${dealId}:`, err.message);
      results.push({ deal_id: dealId, status: 'error', error: err.message });
    }
  }
  return results;
}
