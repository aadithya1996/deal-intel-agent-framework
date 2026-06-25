import { randomUUID } from 'crypto';
import {
  getLiveLaneGraph,
  saveAgentCheckpoint,
  Command,
} from './live-lane-graph.js';
import db from '../../db/database.js';
import { updateAgentRun } from '../../lib/deal-agent-state.js';

export const LIVE_LANE_PIPELINE = [
  { id: 'gather', label: 'Gather context', detail: 'SQL snapshot — no LLM', phase: 'pre_hitl' },
  { id: 'deal_referee', label: 'Deal referee', detail: 'Risk scan + slippage + rep audit (combined)', phase: 'pre_hitl' },
  { id: 'calibration_critic', label: 'Calibration critic', detail: 'Merge signals, suppress false positives', phase: 'pre_hitl' },
  { id: 'feedback_composer', label: 'Feedback composer', detail: 'Draft email for manager/rep', phase: 'pre_hitl' },
  { id: 'emit_recommendation', label: 'Emit recommendation', detail: 'alert_raised + recommendation_made', phase: 'pre_hitl' },
  { id: 'hitl_gate', label: 'HITL gate', detail: 'interrupt() — graph paused', phase: 'hitl' },
  { id: 'gated_write', label: 'Gated write', detail: 'Send only after manager approves', phase: 'post_hitl' },
  { id: 'post_hitl_finalize', label: 'Post-HITL finalize', detail: 'Dismiss or route to rep', phase: 'post_hitl' },
];

function isInterrupted(result) {
  return Array.isArray(result?.__interrupt__) && result.__interrupt__.length > 0;
}

export function summarizeNodeOutput(nodeName, update = {}) {
  switch (nodeName) {
    case 'gather': {
      const ctx = update.context || {};
      const events = ctx.recent_events?.length ?? 0;
      const stakeholders = ctx.stakeholders?.length ?? 0;
      return `Loaded ${events} events, ${stakeholders} stakeholders`;
    }
    case 'deal_referee': {
      const r = update.referee || {};
      const profiles = update.risk_profiles?.length || r.stakeholder_profiles?.length || 0;
      const slip = update.slippage || r.slippage || {};
      const combined = r.issue_tracking?.combined_task;
      const base = slip.summary || r.summary || `${slip.verdict || 'unknown'} · ${slip.severity || 'n/a'}`;
      return combined ? `${base} · ${combined}` : profiles
        ? `Referee: ${profiles} profile(s) · ${base}`
        : base;
    }
    case 'calibration_critic': {
      const c = update.critic || {};
      return c.merged_summary || `Decision: ${c.decision || 'n/a'}`;
    }
    case 'feedback_composer': {
      const d = update.composer?.primary_draft;
      return d?.subject ? `Draft: "${d.subject}"` : 'Draft composed';
    }
    case 'emit_recommendation':
      return update.recommendation_id
        ? `Recommendation ${update.recommendation_id} awaiting approval`
        : 'Recommendation emitted';
    case 'hitl_gate':
      return 'Graph paused — manager approval required';
    case 'gated_write':
      return 'Approved email sent via gated actuator';
    case 'post_hitl_finalize':
      return update.status === 'dismiss'
        ? 'Dismissal logged for calibration'
        : update.status === 'route_to_rep'
          ? 'Draft routed to rep'
          : 'HITL finalized';
    default:
      return null;
  }
}

function finalizeLiveLaneRun(result, threadId, dealId, agentRunId) {
  if (result.critic?.decision === 'clear' || result.critic?.decision === 'monitor') {
    if (agentRunId) {
      updateAgentRun(agentRunId, {
        status: 'complete',
        output_summary: result.critic.merged_summary || result.critic.decision,
        agent_trace: JSON.stringify(result.agent_trace || []),
        langgraph_thread_id: threadId,
      });
    }
    return {
      status: result.critic.decision,
      langgraph_thread_id: threadId,
      referee: result.referee,
      slippage: result.slippage,
      repAudit: result.rep_audit,
      critic: result.critic,
      context: result.context,
      engine: 'langgraph',
      agent_trace: result.agent_trace,
    };
  }

  if (!result.recommendation_id) {
    if (agentRunId) {
      updateAgentRun(agentRunId, {
        status: result.status || 'complete',
        output_summary: result.referee?.summary || result.status,
        agent_trace: JSON.stringify(result.agent_trace || []),
        langgraph_thread_id: threadId,
      });
    }
    return {
      status: result.status || 'cleared',
      langgraph_thread_id: threadId,
      critic: result.critic,
      referee: result.referee,
      engine: 'langgraph',
      agent_trace: result.agent_trace,
    };
  }

  db.prepare(`
    DELETE FROM agent_checkpoints
    WHERE recommendation_id = ? AND status = 'awaiting_approval'
  `).run(result.recommendation_id);

  const rec = db.prepare(`SELECT draft FROM recommendations WHERE id = ?`).get(result.recommendation_id);
  const draft = rec?.draft ? JSON.parse(rec.draft) : result.composer?.primary_draft;

  const checkpointId = saveAgentCheckpoint({
    dealId,
    recommendationId: result.recommendation_id,
    alertId: result.alert_id,
    draft,
    agentTrace: result.agent_trace,
    langgraphThreadId: threadId,
  });

  if (agentRunId) {
    updateAgentRun(agentRunId, {
      status: 'waiting',
      recommendation_id: result.recommendation_id,
      alert_id: result.alert_id,
      output_summary: result.critic?.merged_summary || result.referee?.summary,
      agent_trace: JSON.stringify(result.agent_trace || []),
      langgraph_thread_id: threadId,
    });
  }

  return {
    status: 'awaiting_approval',
    alert_id: result.alert_id,
    recommendation_id: result.recommendation_id,
    checkpoint_id: checkpointId,
    langgraph_thread_id: threadId,
    referee: result.referee,
    slippage: result.slippage,
    repAudit: result.rep_audit,
    critic: result.critic,
    composer: result.composer,
    engine: 'langgraph',
    agent_trace: result.agent_trace,
    interrupted: true,
  };
}

export async function runLiveLaneGraph(dealId, simNow, options = {}) {
  const { app } = getLiveLaneGraph();
  const threadId = `live-${dealId}-${randomUUID().slice(0, 8)}`;
  const config = { configurable: { thread_id: threadId } };

  const input = {
    deal_id: dealId,
    sim_now: simNow || new Date().toISOString(),
    langgraph_thread_id: threadId,
    trigger_reason: options.triggerReason || null,
    beat_kind: options.beatKind || null,
    trigger_event_ids: options.triggerEventIds || [],
    agent_run_id: options.agentRunId || null,
  };

  console.log(`[LangGraph] Starting live lane thread=${threadId} deal=${dealId}`);

  const result = await app.invoke(input, config);
  return finalizeLiveLaneRun(result, threadId, dealId, options.agentRunId);
}

export async function* runLiveLaneGraphStream(dealId, simNow, options = {}) {
  const { app } = getLiveLaneGraph();
  const threadId = `live-${dealId}-${randomUUID().slice(0, 8)}`;
  const config = { configurable: { thread_id: threadId } };
  const input = {
    deal_id: dealId,
    sim_now: simNow || new Date().toISOString(),
    langgraph_thread_id: threadId,
    trigger_reason: options.triggerReason || null,
    beat_kind: options.beatKind || null,
    trigger_event_ids: options.triggerEventIds || [],
    agent_run_id: options.agentRunId || null,
  };

  console.log(`[LangGraph] Streaming live lane thread=${threadId} deal=${dealId}`);

  yield {
    type: 'run_started',
    deal_id: dealId,
    thread_id: threadId,
    agent_run_id: options.agentRunId,
    engine: '@langchain/langgraph',
    checkpointer: 'SqliteSaver',
    pipeline: LIVE_LANE_PIPELINE.filter((s) => s.phase === 'pre_hitl' || s.phase === 'hitl'),
  };

  for await (const chunk of await app.stream(input, { ...config, streamMode: 'updates' })) {
    for (const [nodeName, update] of Object.entries(chunk)) {
      if (nodeName === '__interrupt__') {
        yield {
          type: 'node_complete',
          node: 'hitl_gate',
          summary: 'Graph paused — manager approval required',
          phase: 'hitl',
        };
        continue;
      }

      yield {
        type: 'node_complete',
        node: nodeName,
        summary: summarizeNodeOutput(nodeName, update),
        phase: nodeName === 'hitl_gate' ? 'hitl' : 'pre_hitl',
      };
    }
  }

  const snapshot = await app.getState(config);
  const final = finalizeLiveLaneRun(snapshot.values, threadId, dealId, options.agentRunId);

  yield {
    type: 'run_complete',
    ...final,
    thread_id: threadId,
    agent_run_id: options.agentRunId,
  };
}

export async function resumeLiveLaneGraph({
  recommendationId,
  action,
  editedDraft = null,
  dismissReason = null,
  resolutionNotes = null,
  simNow = null,
}) {
  const checkpoint = db.prepare(`
    SELECT * FROM agent_checkpoints
    WHERE recommendation_id = ? AND status = 'awaiting_approval'
    ORDER BY created_ts DESC LIMIT 1
  `).get(recommendationId);

  if (!checkpoint) {
    return null;
  }

  const state = JSON.parse(checkpoint.state_json || '{}');
  const threadId = state.langgraph_thread_id;

  if (!threadId || state.engine !== 'langgraph') {
    return null;
  }

  const { app } = getLiveLaneGraph();
  const config = { configurable: { thread_id: threadId } };

  const resumePayload = {
    action,
    editedDraft: editedDraft || null,
    reason: dismissReason || null,
    resolutionNotes: resolutionNotes || null,
  };

  console.log(`[LangGraph] Resuming thread=${threadId} action=${action}`);

  const resumeNode = action === 'approve' ? 'gated_write' : 'post_hitl_finalize';
  const resumeEvents = [
    {
      type: 'node_started',
      node: resumeNode,
      phase: 'post_hitl',
    },
  ];

  const result = await app.invoke(new Command({ resume: resumePayload }), config);

  const now = simNow || new Date().toISOString();
  db.prepare(`
    UPDATE agent_checkpoints SET status = ?, resumed_ts = ? WHERE id = ?
  `).run(action === 'dismiss' ? 'dismissed' : 'resumed', now, checkpoint.id);

  return {
    action,
    resumed: true,
    post_events: result.post_events || [],
    nodes_completed: action === 'approve'
      ? ['gated_write', 'email_sent']
      : action === 'dismiss'
        ? ['post_hitl_finalize']
        : ['post_hitl_finalize'],
    resume_events: [
      ...resumeEvents,
      {
        type: 'node_complete',
        node: resumeNode,
        summary: summarizeNodeOutput(resumeNode, result),
        phase: 'post_hitl',
      },
    ],
    message: action === 'approve'
      ? 'LangGraph resumed: gated_write sent approved email'
      : action === 'dismiss'
        ? 'LangGraph ended: dismissal logged'
        : 'LangGraph routed draft to rep',
    engine: 'langgraph',
    langgraph_thread_id: threadId,
  };
}

export function getLangGraphStatus() {
  const { checkpointer } = getLiveLaneGraph();
  return {
    engine: '@langchain/langgraph',
    checkpointer: 'SqliteSaver',
    version: '1.4.x',
    checkpointer_ready: !!checkpointer,
  };
}
