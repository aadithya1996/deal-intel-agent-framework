import db from '../db/database.js';
import { gatherContext } from '../agents/context-gatherer.js';
import { runLangGraphAgent } from '../agents/langgraph/agent-llm.js';
import {
  createAgentRun,
  getDealAgentState,
  saveDealAgentState,
  updateAgentRun,
} from './deal-agent-state.js';

/**
 * Lightweight post-HITL health pass — updates deal health status from manager feedback + state.
 */
export async function runDealHealthCheck({
  dealId,
  simNow,
  action,
  resolutionNotes = null,
  recommendationId = null,
}) {
  const runId = createAgentRun({
    dealId,
    runTs: simNow,
    lane: 'health',
    triggerReason: `Post-HITL ${action}${resolutionNotes ? ': manager feedback' : ''}`,
  });

  const state = getDealAgentState(dealId);
  const context = gatherContext(dealId, simNow, 14);
  const rec = recommendationId
    ? db.prepare(`SELECT * FROM recommendations WHERE id = ?`).get(recommendationId)
    : null;

  let healthStatus = 'at_risk';
  let healthSummary = 'Manager action logged — monitoring deal health';

  if (action === 'approve') {
    healthStatus = state.open_issues?.length ? 'monitoring' : 'healthy';
    healthSummary = resolutionNotes
      ? `Approved with notes: ${resolutionNotes.slice(0, 120)}`
      : 'Recommended action approved — issue remediation in progress';
  } else if (action === 'dismiss') {
    healthStatus = 'monitoring';
    healthSummary = resolutionNotes
      ? `Dismissed — ${resolutionNotes.slice(0, 120)}`
      : 'Alert dismissed — calibration feedback recorded';
  } else if (action === 'route_to_rep') {
    healthStatus = 'at_risk';
    healthSummary = resolutionNotes
      ? `Routed to rep: ${resolutionNotes.slice(0, 120)}`
      : 'Routed to rep for execution';
  }

  const resolvedIssues = [...(state.open_issues || [])];
  if (action === 'approve' || action === 'dismiss') {
    if (rec?.alert_id) {
      db.prepare(`UPDATE alerts SET dismissed = 1 WHERE id = ?`).run(rec.alert_id);
      db.prepare(`
        UPDATE activity_feed SET status = 'resolved'
        WHERE ref_id = ? AND item_type = 'alert'
      `).run(rec.alert_id);
    }
    resolvedIssues.push({
      id: `resolved-${recommendationId || Date.now()}`,
      summary: healthSummary,
      resolution_notes: resolutionNotes,
      action,
      resolved_ts: simNow,
    });
  }

  try {
    const analyzerInput = {
      deal_id: dealId,
      sim_now: simNow,
      manager_action: action,
      resolution_notes: resolutionNotes,
      recommendation_id: recommendationId,
      open_issues: state.open_issues,
      snapshot: context.snapshot,
      stakeholders: context.stakeholders?.slice(0, 8),
    };

    const health = await runLangGraphAgent(
      'deal_health_analyzer',
      JSON.stringify(analyzerInput, null, 2),
      dealId,
    );

    if (health?.deal_health_status) healthStatus = health.deal_health_status;
    if (health?.summary) healthSummary = health.summary;
  } catch {
    // Rule-based fallback above is sufficient for demo
  }

  saveDealAgentState(dealId, {
    open_issues: action === 'approve' ? [] : state.open_issues,
    resolved_issues: resolvedIssues.slice(-20),
    deal_health_status: healthStatus,
    deal_health_summary: healthSummary,
    last_run_ts: simNow,
  });

  updateAgentRun(runId, {
    status: 'complete',
    output_summary: healthSummary,
    agent_trace: JSON.stringify([
      { node: 'deal_health_check', status: 'complete', action, health_status: healthStatus },
    ]),
  });

  return { run_id: runId, deal_health_status: healthStatus, summary: healthSummary };
}
