import db from '../db/database.js';
import { gatherContext } from '../agents/context-gatherer.js';

const EMPTY_ISSUES = [];

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function getDealAgentState(dealId) {
  const row = db.prepare(`SELECT * FROM deal_agent_state WHERE deal_id = ?`).get(dealId);
  if (!row) {
    return {
      deal_id: dealId,
      last_referee_summary: null,
      open_issues: [],
      resolved_issues: [],
      last_run_ts: null,
      prior_sentiment_snapshot: null,
      deal_health_status: 'unknown',
      deal_health_summary: null,
    };
  }
  return {
    ...row,
    open_issues: parseJson(row.open_issues, EMPTY_ISSUES),
    resolved_issues: parseJson(row.resolved_issues, EMPTY_ISSUES),
    prior_sentiment_snapshot: parseJson(row.prior_sentiment_snapshot, null),
  };
}

export function saveDealAgentState(dealId, patch) {
  const existing = getDealAgentState(dealId);
  const now = new Date().toISOString();
  const merged = {
    ...existing,
    ...patch,
    deal_id: dealId,
    updated_at: now,
  };

  db.prepare(`
    INSERT INTO deal_agent_state (
      deal_id, last_referee_summary, open_issues, resolved_issues,
      last_run_ts, prior_sentiment_snapshot, deal_health_status, deal_health_summary, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(deal_id) DO UPDATE SET
      last_referee_summary = excluded.last_referee_summary,
      open_issues = excluded.open_issues,
      resolved_issues = excluded.resolved_issues,
      last_run_ts = excluded.last_run_ts,
      prior_sentiment_snapshot = excluded.prior_sentiment_snapshot,
      deal_health_status = excluded.deal_health_status,
      deal_health_summary = excluded.deal_health_summary,
      updated_at = excluded.updated_at
  `).run(
    dealId,
    merged.last_referee_summary || null,
    JSON.stringify(merged.open_issues || EMPTY_ISSUES),
    JSON.stringify(merged.resolved_issues || EMPTY_ISSUES),
    merged.last_run_ts || null,
    merged.prior_sentiment_snapshot ? JSON.stringify(merged.prior_sentiment_snapshot) : null,
    merged.deal_health_status || 'unknown',
    merged.deal_health_summary || null,
    now,
  );

  return merged;
}

export function buildSentimentSnapshot(stakeholders = []) {
  return stakeholders.map((s) => ({
    stakeholder_id: s.id,
    name: s.name,
    heat_score: s.heat_score,
    status: s.status,
  }));
}

/**
 * Incremental referee input — deal snapshot + prior state + new events since last run.
 */
export function buildRefereeInput(dealId, simNow, triggerEventIds = [], agentState = null) {
  const state = agentState || getDealAgentState(dealId);
  const fullContext = gatherContext(dealId, simNow, 14);
  const lastRunTs = state.last_run_ts;

  let newEvents = fullContext.recent_events || [];
  if (lastRunTs) {
    newEvents = newEvents.filter((e) => new Date(e.ts) > new Date(lastRunTs));
  }
  if (triggerEventIds?.length) {
    const triggerSet = new Set(triggerEventIds);
    const triggered = (fullContext.recent_events || []).filter((e) => triggerSet.has(e.id));
    if (triggered.length) {
      newEvents = triggered;
    }
  }

  const managerFeedback = (fullContext.recent_events || []).filter(
    (e) => e.event_type === 'manager_feedback',
  );
  const managerFeedbackSinceLastRun = lastRunTs
    ? managerFeedback.filter((e) => new Date(e.ts) > new Date(lastRunTs))
    : managerFeedback;

  const pendingRecommendation = db.prepare(`
    SELECT id, status, text, kind, alert_id
    FROM recommendations
    WHERE deal_id = ? AND status = 'awaiting_approval'
    ORDER BY created_at DESC LIMIT 1
  `).get(dealId);

  const compactSnapshot = {
    stage: fullContext.snapshot?.stage,
    arr: fullContext.snapshot?.arr,
    owner: fullContext.snapshot?.owner,
    age_days: fullContext.snapshot?.age_days,
    lifecycle_summary: fullContext.lifecycle_summary,
  };

  return {
    deal_id: dealId,
    sim_now: simNow,
    deal_snapshot: compactSnapshot,
    stakeholders: fullContext.stakeholders,
    graph_edges: fullContext.graph_edges,
    detector_signals: fullContext.detector_signals,
    rep_baseline: fullContext.rep_baseline,
    transcript_hits: fullContext.transcript_hits?.slice(0, 5) || [],
    prior_agent_state: {
      last_referee_summary: state.last_referee_summary,
      open_issues: state.open_issues,
      resolved_issues: state.resolved_issues,
      last_run_ts: state.last_run_ts,
      prior_sentiment_snapshot: state.prior_sentiment_snapshot,
      deal_health_status: state.deal_health_status,
      deal_health_summary: state.deal_health_summary,
    },
    manager_feedback_since_last_run: managerFeedbackSinceLastRun,
    manager_feedback_history: managerFeedback.slice(-5),
    prior_recommendations: fullContext.prior_recommendations || [],
    pending_recommendation: pendingRecommendation
      ? {
        id: pendingRecommendation.id,
        status: pendingRecommendation.status,
        kind: pendingRecommendation.kind,
        alert_id: pendingRecommendation.alert_id,
        text: pendingRecommendation.text?.slice(0, 200),
      }
      : null,
    new_events_since_last_run: newEvents,
    recent_events_window: (fullContext.recent_events || []).slice(-12),
    trigger_event_ids: triggerEventIds,
  };
}

export function applyRefereeStateUpdate(dealId, simNow, refereeOutput, criticDecision) {
  const issueTracking = refereeOutput?.issue_tracking || {};
  const prior = getDealAgentState(dealId);

  let openIssues = issueTracking.still_open?.length
    ? issueTracking.still_open
    : [...(prior.open_issues || [])];

  if (issueTracking.new_issues?.length) {
    openIssues = [...openIssues, ...issueTracking.new_issues];
  }

  if (criticDecision === 'clear' || criticDecision === 'monitor') {
    openIssues = issueTracking.still_open || prior.open_issues || [];
  } else if (criticDecision === 'alert' && issueTracking.new_issues?.length) {
    openIssues = [...(issueTracking.still_open || []), ...issueTracking.new_issues];
  }

  const resolved = [
    ...(prior.resolved_issues || []),
    ...(issueTracking.resolved || []),
  ];

  return saveDealAgentState(dealId, {
    last_referee_summary: refereeOutput?.summary || refereeOutput?.slippage?.summary || null,
    open_issues: openIssues,
    resolved_issues: resolved.slice(-20),
    last_run_ts: simNow,
    prior_sentiment_snapshot: buildSentimentSnapshot(refereeOutput?.stakeholder_profiles?.length
      ? refereeOutput.stakeholder_profiles.map((p) => ({
        id: p.stakeholder_id,
        name: p.name,
        heat_score: p.heat_score,
        status: p.status,
      }))
      : []),
  });
}

export function createAgentRun({
  dealId,
  runTs,
  lane = 'live',
  triggerReason = null,
  triggerEventIds = [],
  langgraphThreadId = null,
}) {
  const id = `run-${dealId.slice(-6)}-${Date.now().toString(36)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO deal_agent_runs (
      id, deal_id, run_ts, lane, trigger_reason, trigger_event_ids,
      status, agent_trace, output_summary, langgraph_thread_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'running', '[]', NULL, ?, ?)
  `).run(
    id,
    dealId,
    runTs || now,
    lane,
    triggerReason,
    JSON.stringify(triggerEventIds || []),
    langgraphThreadId,
    now,
  );
  return id;
}

export function updateAgentRun(runId, patch) {
  const sets = [];
  const params = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    sets.push(`${key} = ?`);
    params.push(typeof value === 'object' ? JSON.stringify(value) : value);
  }
  if (!sets.length) return;
  params.push(runId);
  db.prepare(`UPDATE deal_agent_runs SET ${sets.join(', ')} WHERE id = ?`).run(...params);
}

export function listAgentRuns(dealId, limit = 50) {
  const rows = db.prepare(`
    SELECT * FROM deal_agent_runs
    WHERE deal_id = ?
    ORDER BY run_ts DESC, created_at DESC
    LIMIT ?
  `).all(dealId, limit);

  return rows.map((row) => ({
    ...row,
    trigger_event_ids: parseJson(row.trigger_event_ids, []),
    agent_trace: parseJson(row.agent_trace, []),
  }));
}
