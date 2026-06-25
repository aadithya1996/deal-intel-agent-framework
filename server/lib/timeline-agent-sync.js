import db from '../db/database.js';
import { config } from '../config.js';
import { runLiveLaneGraphStream } from '../agents/live-lane-runner.js';
import { demoEvents } from './demo-events.js';
import { getDealDisplayName } from './demo-run-context.js';
import { markAgentTriggerFired, getAgentTriggersInWindow } from './demo-catalog.js';
import {
  createAgentRun,
  updateAgentRun,
} from './deal-agent-state.js';

export function isTimelineAgentSyncEnabled() {
  return config.demo.syncAgentsOnTimeline && config.demo.liveLaneEnabled;
}

function hasPendingRecommendation(dealId) {
  return !!db.prepare(`
    SELECT id FROM recommendations
    WHERE deal_id = ? AND status = 'awaiting_approval'
    LIMIT 1
  `).get(dealId);
}

function getDealName(dealId) {
  return getDealDisplayName(dealId) || db.prepare(`SELECT name FROM deals WHERE id = ?`).get(dealId)?.name || dealId;
}

/**
 * Build trigger context for a deal from ingested events + optional catalog alert beat in window.
 */
export function buildDealTriggerContext(dealId, ingestedEvents, runId, fromTs, toTs) {
  const dealEvents = ingestedEvents.filter((e) => e.deal_id === dealId);
  if (!dealEvents.length) return null;

  const commReasons = [];
  for (const evt of dealEvents) {
    if (evt.event_type === 'stakeholder_updated') commReasons.push('stakeholder shift');
    if (evt.event_type === 'competitive_quote_received') commReasons.push('competitive pricing');
    if (evt.event_type === 'call_transcribed') commReasons.push('call signal');
    if (evt.event_type === 'email_received') commReasons.push('email signal');
  }

  let beatKind = null;
  let beatReason = null;
  if (runId) {
    const catalogTriggers = getAgentTriggersInWindow(runId, fromTs, toTs)
      .filter((t) => t.deal_id === dealId);
    if (catalogTriggers.length) {
      beatReason = catalogTriggers[0].reason;
      const alertRow = db.prepare(`
        SELECT payload FROM demo_catalog_events
        WHERE run_id = ? AND deal_id = ? AND event_type = 'alert_raised'
          AND ts <= ? AND (? IS NULL OR ts > ?)
        ORDER BY ts ASC LIMIT 1
      `).get(runId, dealId, toTs, fromTs, fromTs);
      if (alertRow?.payload) {
        try {
          beatKind = JSON.parse(alertRow.payload).kind || null;
        } catch { /* ignore */ }
      }
    }
  }

  const last = dealEvents[dealEvents.length - 1];
  const reasonParts = [
    beatReason ? `Alert beat — ${beatReason}` : null,
    commReasons.length ? `New signals: ${[...new Set(commReasons)].slice(0, 3).join(', ')}` : null,
    `${dealEvents.length} event(s) ingested`,
  ].filter(Boolean);

  return {
    deal_id: dealId,
    trigger_ts: last.ts,
    reason: reasonParts.join(' · '),
    beat_kind: beatKind,
    trigger_event_ids: dealEvents.map((e) => e.id),
    catalog_trigger_ids: runId
      ? getAgentTriggersInWindow(runId, fromTs, toTs).filter((t) => t.deal_id === dealId).map((t) => t.id)
      : [],
  };
}

/**
 * Run LangGraph live lane (referee) for deals that ingested events on timeline advance.
 */
export async function runTimelineSyncedAgents(dealTriggers, simNow) {
  if (!isTimelineAgentSyncEnabled() || !dealTriggers?.length) {
    return [];
  }

  const results = [];

  demoEvents.emit('live_lane_progress', {
    type: 'timeline_batch_started',
    source: 'timeline',
    sim_now: simNow,
    deals: dealTriggers.map((t) => ({
      deal_id: t.deal_id,
      deal_name: getDealName(t.deal_id),
    })),
  });

  for (const trigger of dealTriggers) {
    const dealId = trigger.deal_id;

    if (hasPendingRecommendation(dealId)) {
      console.log(`[TimelineSync] Skipping ${dealId} — recommendation awaiting approval`);
      continue;
    }

    const agentRunId = createAgentRun({
      dealId,
      runTs: simNow,
      lane: 'live',
      triggerReason: trigger.reason,
      triggerEventIds: trigger.trigger_event_ids,
    });

    try {
      console.log(`[TimelineSync] Referee run for ${dealId} at ${simNow} (${trigger.reason?.slice(0, 60) || 'events'})`);
      let finalResult = null;

      for await (const event of runLiveLaneGraphStream(dealId, simNow, {
        triggerReason: trigger.reason,
        beatKind: trigger.beat_kind,
        triggerEventIds: trigger.trigger_event_ids || [],
        agentRunId,
      })) {
        demoEvents.emit('live_lane_progress', {
          ...event,
          source: 'timeline',
          deal_id: dealId,
          deal_name: getDealName(dealId),
          agent_run_id: agentRunId,
        });
        if (event.type === 'run_complete') {
          finalResult = event;
        }
      }

      updateAgentRun(agentRunId, {
        status: finalResult?.status === 'awaiting_approval' ? 'waiting' : (finalResult?.status || 'complete'),
        output_summary: finalResult?.critic?.merged_summary
          || finalResult?.referee?.summary
          || finalResult?.slippage?.summary
          || finalResult?.status,
        recommendation_id: finalResult?.recommendation_id || null,
        alert_id: finalResult?.alert_id || null,
        langgraph_thread_id: finalResult?.langgraph_thread_id || null,
        agent_trace: JSON.stringify(finalResult?.agent_trace || []),
      });

      for (const triggerId of trigger.catalog_trigger_ids || []) {
        markAgentTriggerFired(triggerId);
      }

      results.push({ deal_id: dealId, agent_run_id: agentRunId, ...finalResult });
    } catch (err) {
      console.error(`[TimelineSync] Live lane failed for ${dealId}:`, err.message);
      updateAgentRun(agentRunId, {
        status: 'error',
        output_summary: err.message,
      });
      demoEvents.emit('live_lane_progress', {
        type: 'run_error',
        source: 'timeline',
        deal_id: dealId,
        deal_name: getDealName(dealId),
        message: err.message,
        agent_run_id: agentRunId,
      });
      results.push({
        deal_id: dealId,
        agent_run_id: agentRunId,
        status: 'error',
        error: err.message,
      });
    }
  }

  demoEvents.emit('live_lane_progress', {
    type: 'timeline_batch_complete',
    source: 'timeline',
    sim_now: simNow,
    results,
  });

  return results;
}
