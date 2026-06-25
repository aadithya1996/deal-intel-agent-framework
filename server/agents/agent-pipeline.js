import db from '../db/database.js';
import { randomUUID } from 'crypto';
import {
  buildPostApprovalEvents,
  buildPostDismissEvents,
  buildPostRouteEvents,
  getRepMeta,
} from './demo-narratives.js';
import { resumeLiveLaneGraph } from './langgraph/runner.js';

/**
 * Simulated LangGraph agent pipeline for demo mode.
 *
 * LIVE LANE HITL FLOW (supported):
 *   gather → referee → critic → compose → **interrupt (checkpoint)**
 *   → [manager weighs in via Compose Drawer]
 *   → **resume** → gated_write (email_sent event)
 *
 * When SYNC_AGENTS_ON_TIMELINE=true (default), timeline advance substitutes
 * fixture alert_raised/recommendation_made beats with a real LangGraph run.
 *
 * RETRO LANE (no HITL — fixture events ingested on timeline advance):
 *   deal_closed_lost → loss_rca → pattern_written
 */

export function pauseAtComposeInterrupt({ dealId, recommendationId, alertId, draft, agentTrace }) {
  const id = `ckpt-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  const state = {
    deal_id: dealId,
    recommendation_id: recommendationId,
    alert_id: alertId,
    paused_at: 'compose_interrupt',
    draft,
    agent_trace: agentTrace || [
      { node: 'gather_context', status: 'complete' },
      { node: 'slippage_detector', status: 'complete' },
      { node: 'rep_action_auditor', status: 'complete' },
      { node: 'calibration_critic', status: 'complete', decision: 'alert' },
      { node: 'feedback_composer', status: 'complete' },
      { node: 'interrupt', status: 'paused', requires_human: true },
    ],
  };

  db.prepare(`
    INSERT INTO agent_checkpoints (id, deal_id, recommendation_id, alert_id, graph_lane, paused_at_node, state_json, status, created_ts)
    VALUES (?, ?, ?, ?, 'live', 'compose_interrupt', ?, 'awaiting_approval', ?)
  `).run(id, dealId, recommendationId, alertId || null, JSON.stringify(state), now);

  console.log(`[AgentPipeline] Checkpoint ${id} — paused at compose→interrupt for rec ${recommendationId}`);
  return { checkpoint_id: id, status: 'awaiting_approval', state };
}

export function getCheckpointForRecommendation(recommendationId) {
  return db.prepare(`
    SELECT * FROM agent_checkpoints
    WHERE recommendation_id = ? AND status = 'awaiting_approval'
    ORDER BY created_ts DESC LIMIT 1
  `).get(recommendationId);
}

/**
 * Resume graph after manager HITL action.
 * Returns new events to ingest immediately (post-resume agent output).
 */
export async function resumeAfterManagerFeedback({
  recommendationId,
  action,
  editedDraft = null,
  dismissReason = null,
  resolutionNotes = null,
  simNow = null,
}) {
  const rec = db.prepare(`SELECT * FROM recommendations WHERE id = ?`).get(recommendationId);
  if (!rec) {
    throw new Error(`Recommendation not found: ${recommendationId}`);
  }

  const checkpoint = getCheckpointForRecommendation(recommendationId);
  const dealId = rec.deal_id;
  const meta = getRepMeta(dealId);
  const now = simNow || new Date().toISOString();

  // Prefer LangGraph resume when checkpoint was created by the graph engine
  const langGraphResult = await resumeLiveLaneGraph({
    recommendationId,
    action,
    editedDraft,
    dismissReason,
    resolutionNotes,
    simNow: now,
  });

  if (langGraphResult) {
    return langGraphResult;
  }

  let postEvents = [];
  let pipelineResult = { action, resumed: true, post_events: [] };

  if (action === 'approve') {
    const draft = editedDraft
      ? { ...JSON.parse(rec.draft || '{}'), body: editedDraft }
      : JSON.parse(rec.draft || '{}');

    postEvents = buildPostApprovalEvents(dealId, recommendationId, draft, now);

    pipelineResult.nodes_completed = ['gated_write', 'email_sent'];
    pipelineResult.message = 'Graph resumed: Actuator sent approved email';

    db.prepare(`UPDATE alerts SET dismissed = 0 WHERE id = ?`).run(rec.alert_id);
  } else if (action === 'dismiss') {
    postEvents = buildPostDismissEvents(dealId, recommendationId, dismissReason, now, resolutionNotes);
    pipelineResult.nodes_completed = ['calibration_feedback'];
    pipelineResult.message = 'Graph ended: dismissal logged for calibration critic';

    if (rec.alert_id) {
      db.prepare(`UPDATE alerts SET dismissed = 1 WHERE id = ?`).run(rec.alert_id);
    }
  } else if (action === 'route_to_rep') {
    postEvents = buildPostRouteEvents(dealId, recommendationId, meta.rep_name, now, resolutionNotes);
    pipelineResult.nodes_completed = ['route_to_rep'];
    pipelineResult.message = `Routed to ${meta.rep_name}; rep executes customer draft`;
  } else {
    throw new Error(`Unsupported HITL action: ${action}`);
  }

  if (checkpoint) {
    db.prepare(`
      UPDATE agent_checkpoints SET status = ?, resumed_ts = ? WHERE id = ?
    `).run(action === 'dismiss' ? 'dismissed' : 'resumed', now, checkpoint.id);
  }

  pipelineResult.post_events = postEvents;
  return pipelineResult;
}

/**
 * Called when recommendation_made is ingested during timeline advance.
 * Creates checkpoint simulating compose→interrupt pause.
 */
export function onRecommendationIngested(evt, payload) {
  if (payload.status !== 'awaiting_approval') return null;
  // LangGraph runner saves its own checkpoint after invoke
  if (payload.langgraph_managed) return null;

  return pauseAtComposeInterrupt({
    dealId: evt.deal_id,
    recommendationId: payload.recommendation_id,
    alertId: payload.alert_id,
    draft: payload.draft,
    agentTrace: payload.agent_trace || undefined,
  });
}

export function getHitlFlowDoc() {
  return {
    supported_flow: 'live_lane_hitl_gate',
    engine: '@langchain/langgraph',
    description: 'LangGraph live lane pauses at hitl_gate after feedback_composer. Retro lane runs on deal close via retro-lane-runner.',
    steps: [
      'Timeline advance ingests CRM events → one referee run per deal with new events',
      'gather → referee (risk + slippage + rep audit) → critic → compose → emit → hitl_gate (interrupt)',
      'SqliteSaver persists graph checkpoint; agent_checkpoints maps recommendation_id → thread_id',
      'Manager Compose Drawer → Approve | Dismiss | Route to rep',
      'POST /manager/inbox/:id/action → Command({ resume }) → gated_write or post_hitl_finalize',
      'Post-resume events appear in Activity Feed / Audit tab',
    ],
    not_hitl_gated: ['loss_rca', 'pattern_written', 'deal_event ingestion'],
  };
}
