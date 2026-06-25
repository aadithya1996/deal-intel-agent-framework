import db from '../db/database.js';
import { gatherContext } from '../agents/context-gatherer.js';
import { loadFixture } from './evaluate-scenario.js';
import { preparePrimaryDraft } from '../lib/stakeholder-grounding.js';

function parseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function isNullishId(value) {
  return value == null || value === '' || value === 'null' || value === 'undefined';
}

function parseRunRow(row) {
  if (!row) return null;
  const trace = parseJson(row.agent_trace, []);
  const normalizedRow = {
    ...row,
    recommendation_id: isNullishId(row.recommendation_id) ? null : row.recommendation_id,
    alert_id: isNullishId(row.alert_id) ? null : row.alert_id,
  };
  return {
    ...normalizedRow,
    trigger_event_ids: parseJson(row.trigger_event_ids, []),
    agent_trace: normalizeAgentTrace(normalizedRow, trace),
  };
}

/** Backfill minimal trace for legacy runs saved before incremental tracing. */
function normalizeAgentTrace(row, trace) {
  if (trace.length) return trace;
  const lane = row.lane || 'live';
  if (lane !== 'live') return trace;

  if (!isNullishId(row.recommendation_id) || row.status === 'waiting') {
    return [
      { node: 'gather', status: 'complete' },
      { node: 'deal_referee', status: 'complete' },
      { node: 'calibration_critic', status: 'complete', decision: 'alert' },
      { node: 'feedback_composer', status: 'complete' },
      { node: 'emit_recommendation', status: 'complete' },
      { node: 'hitl_gate', status: 'paused', requires_human: true },
    ];
  }

  if (['clear', 'monitor', 'complete', 'healthy'].includes(row.status)) {
    return [
      { node: 'gather', status: 'complete' },
      { node: 'deal_referee', status: 'complete' },
      { node: 'calibration_critic', status: 'complete', decision: row.status === 'complete' ? 'monitor' : row.status },
    ];
  }

  return trace;
}

export function getLatestAgentRun() {
  const row = db.prepare(`
    SELECT *
    FROM deal_agent_runs
    WHERE status IN ('waiting', 'complete')
    ORDER BY run_ts DESC, created_at DESC
    LIMIT 1
  `).get();
  return parseRunRow(row);
}

export function getAgentRunsForDeal(dealId) {
  const rows = db.prepare(`
    SELECT *
    FROM deal_agent_runs
    WHERE deal_id = ?
    ORDER BY run_ts ASC, created_at ASC
  `).all(dealId);
  return rows.map(parseRunRow);
}

export function getLatestAgentRunForDeal(dealId) {
  const runs = getAgentRunsForDeal(dealId);
  return runs.length ? runs[runs.length - 1] : null;
}

export function getLatestLiveAgentRunForDeal(dealId) {
  const runs = getAgentRunsForDeal(dealId).filter((r) => (r.lane || 'live') === 'live');
  return runs.length ? runs[runs.length - 1] : null;
}

/** Prefer the latest live alert/HITL run; fall back to any traced live hop. Skip errored runs unless unavoidable. */
export function getBestLiveRunForPipelineEval(dealId) {
  const liveRuns = getAgentRunsForDeal(dealId).filter((r) => (r.lane || 'live') === 'live');

  // Pass 1: non-errored run with emit_recommendation in trace (best: full HITL path)
  for (let i = liveRuns.length - 1; i >= 0; i -= 1) {
    if (liveRuns[i].status === 'error') continue;
    const trace = liveRuns[i].agent_trace || [];
    if (trace.some((s) => s.node === 'emit_recommendation')) return liveRuns[i];
  }

  // Pass 2: any non-errored run with gather in trace
  for (let i = liveRuns.length - 1; i >= 0; i -= 1) {
    if (liveRuns[i].status === 'error') continue;
    if (liveRuns[i].agent_trace?.some((s) => s.node === 'gather')) return liveRuns[i];
  }

  // Pass 3: any non-errored run (will be backfilled by normalizeAgentTrace)
  for (let i = liveRuns.length - 1; i >= 0; i -= 1) {
    if (liveRuns[i].status !== 'error') return liveRuns[i];
  }

  // Last resort: return latest regardless of status
  return liveRuns.length ? liveRuns[liveRuns.length - 1] : null;
}

export function getAgentRunById(runId) {
  const row = db.prepare(`SELECT * FROM deal_agent_runs WHERE id = ?`).get(runId);
  return parseRunRow(row);
}

export function loadRunEvalContext(run) {
  if (!run) {
    return { run: null, recommendation: null, context: null };
  }

  let recommendation = null;
  if (run.recommendation_id) {
    const rec = db.prepare(`
      SELECT id, deal_id, kind, text, draft, status, alert_id, payload
      FROM recommendations WHERE id = ?
    `).get(run.recommendation_id);
    if (rec) {
      recommendation = {
        ...rec,
        draft: rec.draft ? parseJson(rec.draft, null) : null,
        payload: rec.payload ? parseJson(rec.payload, null) : null,
      };
    }
  }

  const context = gatherContext(run.deal_id, run.run_ts);
  return { run, recommendation, context };
}

function slippageFromAlert(dealId, alertId, simNow) {
  if (!alertId) return null;
  const alertEvt = db.prepare(`
    SELECT payload FROM events
    WHERE deal_id = ? AND event_type = 'alert_raised'
    ORDER BY ts DESC LIMIT 20
  `).all(dealId).find((row) => {
    const p = parseJson(row.payload, {});
    return p.alert_id === alertId;
  });
  if (!alertEvt?.payload) return null;
  const payload = parseJson(alertEvt.payload, {});
  const evidence = payload.evidence || [];

  // Prefer the full persisted symptoms (carry real evt citations from the live run).
  // Fall back to reconstructing detail-only symptoms from the evidence strings.
  const symptoms = Array.isArray(payload.symptoms) && payload.symptoms.length
    ? payload.symptoms.map((s) => ({
      family: s.family || null,
      suspected_mode: s.suspected_mode || null,
      detectability_tier: s.detectability_tier || null,
      detail: s.detail,
      stakeholder_id: s.stakeholder_id ?? payload.stakeholder_id,
      citations: Array.isArray(s.citations) ? s.citations : [],
      confidence: s.confidence ?? 0.8,
    }))
    : evidence.map((detail) => ({
      detail,
      stakeholder_id: payload.stakeholder_id,
      citations: [],
      confidence: 0.8,
    }));

  return {
    verdict: 'slipping',
    severity: payload.severity || 'warning',
    summary: payload.summary,
    symptoms,
    suggested_actions: payload.suggested_actions || [],
  };
}

function agentsFromTrace(trace, recommendation, alertSlippage) {
  const steps = trace || [];
  const refereeStep = steps.find((s) => s.node === 'deal_referee');
  const criticStep = steps.find((s) => s.node === 'calibration_critic');

  const slippage = alertSlippage || {
    verdict: refereeStep?.verdict || 'slipping',
    severity: 'warning',
    summary: recommendation?.text,
    symptoms: [],
  };

  const summaryText = recommendation?.text || slippage.summary || criticStep?.summary
    || (recommendation ? 'Risk indicator detected — see deal timeline' : null);

  const critic = {
    decision: criticStep?.decision || (recommendation ? 'alert' : 'monitor'),
    severity: slippage.severity,
    merged_summary: summaryText,
    recommendation: recommendation?.payload?.recommendation || {
      kind: recommendation?.kind,
      action_text: summaryText,
      primary_stakeholder_id: recommendation?.payload?.stakeholder_id,
      via_stakeholder_id: recommendation?.payload?.via_stakeholder_id,
    },
  };

  const composer = {
    kind: recommendation?.kind || critic.recommendation?.kind,
    owner: 'ManagerApproval',
    voice: 'rep',
    primary_draft: recommendation?.draft,
  };

  return {
    slippage_detector: slippage,
    rep_action_auditor: { verdict: 'no_issue', summary: 'From live run trace' },
    calibration_critic: critic,
    feedback_composer: composer,
  };
}

function stakeholdersFromContext(context) {
  return (context?.stakeholders || []).map((s) => ({
    id: s.id?.replace(/^deal-[^_]+_/, '') || s.id,
    name: s.name,
    title: s.title,
    status: s.status,
  }));
}

export function buildEvalBundleFromRun(run) {
  const { recommendation, context } = loadRunEvalContext(run);
  const alertSlippage = slippageFromAlert(run.deal_id, run.alert_id || recommendation?.alert_id, run.run_ts);
  const agents = agentsFromTrace(run.agent_trace, recommendation, alertSlippage);

  const inputContext = {
    deal_id: run.deal_id,
    stakeholders: stakeholdersFromContext(context),
    beat_kind: context?.beat_kind,
    manager_feedback: context?.manager_feedback,
    deal_health_status: context?.deal_health_status,
  };

  const preparedDraft = preparePrimaryDraft(
    run.deal_id,
    agents.feedback_composer?.primary_draft,
    inputContext,
    {
      critic: agents.calibration_critic,
      composer: agents.feedback_composer,
      slippage: agents.slippage_detector,
    },
  );

  return {
    agents,
    agentOverrides: agents,
    context: {
      ...context,
      stakeholders: inputContext.stakeholders,
    },
    inputContext,
    preparedDraft,
    recommendation,
  };
}

export function buildOverridesFromRun(ctx) {
  const bundle = buildEvalBundleFromRun(ctx.run || ctx);
  return {
    agentOverrides: bundle.agentOverrides,
    runMeta: {
      deal_id: ctx.run?.deal_id || ctx.deal_id,
      trigger_reason: ctx.run?.trigger_reason,
      beat_kind: ctx.context?.beat_kind || null,
      recommendation_id: ctx.recommendation?.id,
    },
  };
}
