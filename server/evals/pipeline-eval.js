import db from '../db/database.js';
import { LIVE_LANE_PIPELINE } from '../agents/langgraph/runner.js';

const PRE_HITL_NODES = LIVE_LANE_PIPELINE
  .filter((n) => n.phase === 'pre_hitl' || n.id === 'hitl_gate')
  .map((n) => n.id);

function parseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function checkResult(id, dimension, pass, message, weight = 1) {
  return { id, dimension, pass, message, weight };
}

function scoreDimension(checks) {
  const total = checks.reduce((n, c) => n + (c.weight || 1), 0);
  const passed = checks.filter((c) => c.pass).reduce((n, c) => n + (c.weight || 1), 0);
  return {
    score: total ? Math.round((passed / total) * 100) : 0,
    passed,
    total,
    checks,
  };
}

function traceIndex(trace, nodeId) {
  return trace.findIndex((s) => s.node === nodeId);
}

function isAlertPath(run, trace) {
  const recId = run?.recommendation_id;
  const hasRec = recId != null && recId !== '' && recId !== 'null';
  return !!(
    hasRec
    || run?.status === 'waiting'
    || traceIndex(trace, 'emit_recommendation') >= 0
    || traceIndex(trace, 'feedback_composer') >= 0
  );
}

function citationsExistInEvents(dealId, citations = [], asOf = null) {
  if (!citations.length) return { pass: false, missing: citations };
  const missing = [];
  for (const cite of citations) {
    let sql = `SELECT id FROM events WHERE deal_id = ? AND id = ?`;
    const params = [dealId, cite];
    if (asOf) {
      sql += ` AND ts <= ? AND ingested_at IS NOT NULL`;
      params.push(asOf);
    }
    const row = db.prepare(sql).get(...params);
    if (!row) missing.push(cite);
  }
  return { pass: missing.length === 0, missing };
}

/**
 * Pipeline-level eval dimensions for a live agent run (input → job → outcome → handoff).
 */
export function evaluatePipelineRun({
  run,
  context,
  agents,
  critic,
  slippage,
  composer,
  preparedDraft,
  agentTrace = [],
}) {
  const inputChecks = [];
  const jobChecks = [];
  const outcomeChecks = [];
  const handoffChecks = [];

  const trace = agentTrace || [];
  const triggerIds = parseJson(run?.trigger_event_ids, []);
  const simNow = run?.run_ts;
  const dealId = run?.deal_id;

  // --- Input handoff: data fetched from prior step / gather ---
  inputChecks.push(checkResult(
    'gather_node_complete',
    'input_handoff',
    trace.some((s) => s.node === 'gather' && s.status === 'complete'),
    trace.some((s) => s.node === 'gather')
      ? 'Gather node completed — context loaded from events + deal_agent_state'
      : 'Missing gather step in agent trace',
  ));

  const recentEvents = context?.recent_events?.length ?? 0;
  inputChecks.push(checkResult(
    'context_has_recent_events',
    'input_handoff',
    recentEvents > 0,
    recentEvents > 0
      ? `Context includes ${recentEvents} recent event(s) from ingested timeline`
      : 'Gather context has no recent_events — prior ingest step may not have landed',
  ));

  const stakeholders = context?.stakeholders?.length ?? 0;
  inputChecks.push(checkResult(
    'context_has_stakeholders',
    'input_handoff',
    stakeholders > 0,
    stakeholders > 0
      ? `${stakeholders} stakeholder(s) available for routing`
      : 'No stakeholders in gathered context',
  ));

  if (triggerIds.length) {
    const triggerFound = triggerIds.filter((id) =>
      db.prepare(`
        SELECT id FROM events
        WHERE deal_id = ? AND id = ? AND ingested_at IS NOT NULL
      `).get(dealId, id),
    ).length;
    inputChecks.push(checkResult(
      'trigger_events_ingested',
      'input_handoff',
      triggerFound === triggerIds.length,
      triggerFound === triggerIds.length
        ? `All ${triggerIds.length} trigger event(s) ingested before run`
        : `${triggerFound}/${triggerIds.length} trigger events found in events table`,
    ));
  }

  const managerFeedback = context?.manager_feedback?.length ?? 0;
  const priorFeedbackEvents = db.prepare(`
    SELECT COUNT(*) as c FROM events
    WHERE deal_id = ? AND event_type = 'manager_feedback'
      AND ingested_at IS NOT NULL
      ${simNow ? 'AND ts <= ?' : ''}
  `).get(dealId, ...(simNow ? [simNow] : [])).c;

  if (priorFeedbackEvents > 0) {
    inputChecks.push(checkResult(
      'manager_feedback_in_context',
      'input_handoff',
      managerFeedback > 0,
      managerFeedback > 0
        ? `${managerFeedback} manager_feedback event(s) passed into referee input`
        : 'Prior HITL feedback exists in DB but not in gathered context',
      2,
    ));
  }

  if (context?.deal_health_status && context.deal_health_status !== 'unknown') {
    inputChecks.push(checkResult(
      'deal_agent_state_carried',
      'input_handoff',
      true,
      `deal_agent_state merged — health=${context.deal_health_status}`,
    ));
  }

  // --- Job to be done: detect → decide → draft ---
  const slipVerdict = slippage?.verdict;
  jobChecks.push(checkResult(
    'slippage_ran',
    'job_to_be_done',
    !!slippage && !!slipVerdict,
    slippage ? `Slippage verdict: ${slipVerdict}` : 'No slippage detector output',
  ));

  const alertPath = isAlertPath(run, trace);

  if (slipVerdict === 'slipping') {
    jobChecks.push(checkResult(
      'critic_surfaces_on_slippage',
      'job_to_be_done',
      ['alert', 'monitor'].includes(critic?.decision),
      critic?.decision
        ? `Critic decision ${critic.decision} on slipping verdict`
        : 'Slipping but critic did not surface alert/monitor',
      2,
    ));
  }

  if (alertPath || critic?.decision === 'alert') {
    jobChecks.push(checkResult(
      'recommendation_action_text',
      'job_to_be_done',
      !!(critic?.recommendation?.action_text || critic?.merged_summary),
      critic?.recommendation?.action_text || critic?.merged_summary
        ? 'Action text defined for manager queue'
        : 'Missing recommendation action_text / merged_summary',
    ));
  }

  const criticKind = critic?.recommendation?.kind;
  const composerKind = composer?.kind;
  if (criticKind && composerKind) {
    jobChecks.push(checkResult(
      'composer_kind_matches_critic',
      'job_to_be_done',
      criticKind === composerKind,
      criticKind === composerKind
        ? `Composer kind matches critic (${criticKind})`
        : `Critic kind ${criticKind} ≠ composer kind ${composerKind}`,
      2,
    ));
  }

  // --- Outcome alignment: draft vs evidence vs job ---
  if (preparedDraft?.to) {
    outcomeChecks.push(checkResult(
      'prepared_draft_complete',
      'outcome_alignment',
      !!(preparedDraft.to && preparedDraft.subject && preparedDraft.body),
      'Prepared draft has to, subject, body',
    ));
  }

  const symptoms = slippage?.symptoms || [];
  const allCites = symptoms.flatMap((s) => s.citations || []);
  if (allCites.length) {
    const citeCheck = citationsExistInEvents(dealId, allCites, simNow);
    outcomeChecks.push(checkResult(
      'slippage_citations_in_events',
      'outcome_alignment',
      citeCheck.pass,
      citeCheck.pass
        ? `${allCites.length} slippage citation(s) resolve to ingested events`
        : `Missing events: ${citeCheck.missing.join(', ')}`,
      2,
    ));
  }

  if (critic?.decision === 'alert' && preparedDraft?.to) {
    outcomeChecks.push(checkResult(
      'alert_produced_draft',
      'outcome_alignment',
      true,
      `Alert path produced draft to ${preparedDraft.to}`,
    ));
  }

  // --- Agent handoff: pipeline order + HITL pause ---
  const ordered = PRE_HITL_NODES.filter((nodeId) => traceIndex(trace, nodeId) >= 0);
  const minNodes = alertPath ? 4 : 3;
  let orderOk = true;
  let lastIdx = -1;
  for (const nodeId of ordered) {
    const idx = traceIndex(trace, nodeId);
    if (idx < lastIdx) orderOk = false;
    lastIdx = Math.max(lastIdx, idx);
  }
  handoffChecks.push(checkResult(
    'pipeline_node_order',
    'agent_handoff',
    orderOk && ordered.length >= minNodes,
    orderOk && ordered.length >= minNodes
      ? `Pipeline order OK through ${ordered[ordered.length - 1]}`
      : `Trace order invalid or incomplete (${ordered.join(' → ')})`,
    2,
  ));

  const criticIdx = traceIndex(trace, 'calibration_critic');
  const composerIdx = traceIndex(trace, 'feedback_composer');
  const criticBeforeComposer = criticIdx >= 0 && (composerIdx < 0 || composerIdx > criticIdx);
  handoffChecks.push(checkResult(
    'critic_before_composer',
    'agent_handoff',
    criticBeforeComposer,
    criticBeforeComposer
      ? composerIdx < 0
        ? 'Critic ran — composer not needed on this path'
        : 'Critic handoff → composer in correct order'
      : criticIdx < 0
        ? 'Missing calibration_critic in agent trace'
        : 'Composer ran before critic or missing handoff step',
    2,
  ));

  if (alertPath) {
    const emitIdx = traceIndex(trace, 'emit_recommendation');
    const hitlIdx = traceIndex(trace, 'hitl_gate');
    handoffChecks.push(checkResult(
      'emit_before_hitl_gate',
      'agent_handoff',
      emitIdx >= 0 && hitlIdx > emitIdx,
      emitIdx >= 0 && hitlIdx > emitIdx
        ? 'Recommendation emitted before HITL interrupt'
        : 'emit_recommendation / hitl_gate order wrong',
      2,
    ));
  }

  const hitlStep = trace.find((s) => s.node === 'hitl_gate');
  if (run?.status === 'waiting' || hitlStep) {
    handoffChecks.push(checkResult(
      'hitl_gate_paused',
      'agent_handoff',
      hitlStep?.status === 'paused' || hitlStep?.requires_human || run?.status === 'waiting',
      hitlStep?.status === 'paused' || run?.status === 'waiting'
        ? 'Graph paused at hitl_gate awaiting manager'
        : 'Expected HITL pause not recorded in trace',
      2,
    ));
  }

  const refIdx = traceIndex(trace, 'deal_referee');
  const critIdx = traceIndex(trace, 'calibration_critic');
  const refereeBeforeCritic = refIdx >= 0 && critIdx >= 0 && refIdx < critIdx;
  handoffChecks.push(checkResult(
    'referee_before_critic',
    'agent_handoff',
    refereeBeforeCritic,
    refereeBeforeCritic
      ? 'Deal referee completes before calibration critic'
      : refIdx < 0
        ? 'deal_referee missing from agent trace'
        : critIdx < 0
          ? 'calibration_critic missing from agent trace'
          : 'Deal referee did not complete before calibration critic',
    2,
  ));

  const dimensions = {
    input_handoff: scoreDimension(inputChecks),
    job_to_be_done: scoreDimension(jobChecks),
    outcome_alignment: scoreDimension(outcomeChecks),
    agent_handoff: scoreDimension(handoffChecks),
  };

  const allChecks = [...inputChecks, ...jobChecks, ...outcomeChecks, ...handoffChecks];
  const totalWeight = allChecks.reduce((n, c) => n + (c.weight || 1), 0);
  const passedWeight = allChecks.filter((c) => c.pass).reduce((n, c) => n + (c.weight || 1), 0);

  return {
    dimensions,
    overall_score: totalWeight ? Math.round((passedWeight / totalWeight) * 100) : 0,
    pass: allChecks.every((c) => c.pass),
    checks: allChecks,
  };
}
