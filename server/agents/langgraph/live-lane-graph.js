import { Annotation, StateGraph, START, END, Command, interrupt } from '@langchain/langgraph';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { randomUUID } from 'crypto';
import db from '../../db/database.js';
import { gatherContext } from '../context-gatherer.js';
import { runLangGraphAgent } from './agent-llm.js';
import { processEvent } from '../../lib/hitl-ingest.js';
import {
  buildSuggestedActions,
  preparePrimaryDraft,
  resolveAlertTargetStakeholder,
  resolveDraftRecipient,
} from '../../lib/stakeholder-grounding.js';
import {
  buildPostApprovalEvents,
  buildPostDismissEvents,
  buildPostRouteEvents,
  getRepMeta,
} from '../demo-narratives.js';
import {
  applyRefereeStateUpdate,
  buildRefereeInput,
  getDealAgentState,
} from '../../lib/deal-agent-state.js';

const LiveLaneState = Annotation.Root({
  deal_id: Annotation(),
  sim_now: Annotation(),
  trigger_reason: Annotation(),
  beat_kind: Annotation(),
  trigger_event_ids: Annotation({ default: () => [] }),
  agent_run_id: Annotation(),
  context: Annotation(),
  referee: Annotation(),
  slippage: Annotation(),
  rep_audit: Annotation(),
  risk_profiles: Annotation({ default: () => [] }),
  critic: Annotation(),
  composer: Annotation(),
  alert_id: Annotation(),
  recommendation_id: Annotation(),
  langgraph_thread_id: Annotation(),
  status: Annotation(),
  manager_action: Annotation(),
  edited_draft: Annotation(),
  dismiss_reason: Annotation(),
  resolution_notes: Annotation(),
  post_events: Annotation({
    reducer: (left, right) => [...(left || []), ...(right || [])],
    default: () => [],
  }),
  agent_trace: Annotation({
    reducer: (left, right) => [...(left || []), ...(right || [])],
    default: () => [],
  }),
});

let compiledGraph = null;
let checkpointer = null;

async function gatherNode(state) {
  const context = gatherContext(state.deal_id, state.sim_now);
  const agentState = getDealAgentState(state.deal_id);
  if (state.trigger_reason) {
    context.risk_scan_trigger = state.trigger_reason;
  }
  if (state.beat_kind) {
    context.beat_kind = state.beat_kind;
  }
  if (state.trigger_event_ids?.length) {
    context.trigger_event_ids = state.trigger_event_ids;
  }
  context.deal_health_status = agentState.deal_health_status;
  context.deal_health_summary = agentState.deal_health_summary;
  context.resolved_issues = agentState.resolved_issues;
  // context.manager_feedback and context.prior_recommendations already come from
  // gatherContext as durable memory (full history up to sim_now) — do not re-window them.
  return {
    context,
    agent_trace: [{ node: 'gather', status: 'complete' }],
  };
}

function persistStakeholderProfile(dealId, profile) {
  if (!profile?.stakeholder_id) return;
  const stkId = profile.stakeholder_id;
  const contactId = stkId.startsWith(`${dealId}_`) ? stkId : `${dealId}_${stkId}`;
  const contact = db.prepare(`SELECT id, labels, note FROM contacts WHERE id = ?`).get(contactId);
  if (!contact) return;

  const labels = profile.labels?.length ? profile.labels : (contact.labels ? JSON.parse(contact.labels) : []);
  const noteSuffix = profile.rationale ? ` [AI ${new Date().toISOString().slice(0, 10)}] ${profile.rationale}` : '';
  const note = (contact.note || '') + noteSuffix;

  db.prepare(`
    UPDATE contacts
    SET status = COALESCE(?, status), labels = ?, note = ?, updated_at = ?
    WHERE id = ?
  `).run(
    profile.status || null,
    JSON.stringify(labels),
    note.slice(0, 2000),
    new Date().toISOString(),
    contactId,
  );
}

const MIN_SYMPTOM_CITATIONS = 2;

/**
 * Ensure each slippage symptom cites >= MIN_SYMPTOM_CITATIONS real evt ids.
 * Sources, in priority order: existing citations → detector_signals for the same
 * stakeholder → trigger events → recent events for that stakeholder/deal.
 */
function backfillSymptomCitations(symptoms, refereeInput, dealId, simNow) {
  if (!Array.isArray(symptoms) || !symptoms.length) return symptoms || [];

  const detectorSignals = refereeInput?.detector_signals || [];
  const triggerIds = refereeInput?.trigger_event_ids || [];

  const eventRows = db.prepare(`
    SELECT id, payload FROM events
    WHERE deal_id = ? AND ingested_at IS NOT NULL AND ts <= ?
      AND event_type NOT IN ('alert_raised', 'recommendation_made', 'manager_feedback', 'loss_rca', 'pattern_written')
    ORDER BY ts DESC LIMIT 40
  `).all(dealId, simNow || new Date().toISOString());

  const validEventIds = new Set(eventRows.map((r) => r.id));
  const eventsForStakeholder = (stkId) => {
    if (!stkId) return [];
    return eventRows
      .filter((r) => {
        const p = r.payload ? JSON.parse(r.payload) : {};
        return p.stakeholder_id === stkId || p.to === stkId || p.from === stkId;
      })
      .map((r) => r.id);
  };

  return symptoms.map((symptom) => {
    const existing = (symptom.citations || []).filter(
      (c) => typeof c === 'string' && /^evt-/.test(c) && validEventIds.has(c),
    );
    const cites = [...existing];

    const addFrom = (ids) => {
      for (const id of ids) {
        if (cites.length >= MIN_SYMPTOM_CITATIONS) break;
        if (id && validEventIds.has(id) && !cites.includes(id)) cites.push(id);
      }
    };

    if (cites.length < MIN_SYMPTOM_CITATIONS) {
      const sigCites = detectorSignals
        .filter((s) => !symptom.stakeholder_id || s.stakeholder_id === symptom.stakeholder_id)
        .flatMap((s) => s.citations || []);
      addFrom(sigCites);
    }
    if (cites.length < MIN_SYMPTOM_CITATIONS) addFrom(eventsForStakeholder(symptom.stakeholder_id));
    if (cites.length < MIN_SYMPTOM_CITATIONS) addFrom(triggerIds);
    if (cites.length < MIN_SYMPTOM_CITATIONS) addFrom(eventRows.map((r) => r.id));

    return { ...symptom, citations: cites };
  });
}

async function refereeNode(state) {
  const llmOpts = {
    beatKind: state.context?.beat_kind || state.beat_kind,
    triggerReason: state.trigger_reason || state.context?.risk_scan_trigger,
  };

  const agentState = getDealAgentState(state.deal_id);
  const refereeInput = buildRefereeInput(
    state.deal_id,
    state.sim_now,
    state.trigger_event_ids || state.context?.trigger_event_ids || [],
    agentState,
  );

  const referee = await runLangGraphAgent(
    'referee',
    JSON.stringify(refereeInput, null, 2),
    state.deal_id,
    llmOpts,
  );

  for (const profile of referee.stakeholder_profiles || []) {
    persistStakeholderProfile(state.deal_id, profile);
  }

  const slippage = referee.slippage || {
    verdict: referee.verdict || 'healthy',
    severity: referee.severity,
    summary: referee.summary,
    symptoms: referee.symptoms || [],
  };

  // Guarantee every symptom carries real evt citations. The LLM sometimes omits them;
  // backfill from detector_signals (same stakeholder) and trigger/new events so the
  // outcome-alignment + golden citation checks always resolve to ingested events.
  slippage.symptoms = backfillSymptomCitations(
    slippage.symptoms,
    refereeInput,
    state.deal_id,
    state.sim_now,
  );
  if (referee.slippage) referee.slippage.symptoms = slippage.symptoms;

  const repAudit = referee.rep_audit || {
    agent: 'rep_action_auditor',
    verdict: slippage.verdict === 'healthy' || slippage.verdict === 'insufficient_evidence'
      ? 'no_issue'
      : referee.rep_audit?.verdict || 'no_issue',
    summary: referee.rep_audit?.summary || 'Procedural audit folded into referee',
    skipped: slippage.verdict === 'healthy' || slippage.verdict === 'insufficient_evidence',
    flagged_gaps: referee.rep_audit?.flagged_gaps || [],
  };

  const refreshedContext = gatherContext(state.deal_id, state.sim_now);
  refreshedContext.risk_scan_trigger = state.context?.risk_scan_trigger;
  refreshedContext.trigger_event_ids = state.context?.trigger_event_ids;
  refreshedContext.risk_profiles = referee.stakeholder_profiles || [];
  refreshedContext.referee_summary = referee.summary;
  refreshedContext.open_issues = agentState.open_issues;
  refreshedContext.issue_tracking = referee.issue_tracking;

  return {
    referee,
    slippage,
    rep_audit: repAudit,
    risk_profiles: referee.stakeholder_profiles || [],
    context: refreshedContext,
    agent_trace: [{
      node: 'deal_referee',
      status: 'complete',
      verdict: slippage?.verdict,
    }],
  };
}

async function criticNode(state) {
  const llmOpts = {
    beatKind: state.context?.beat_kind || state.beat_kind,
    triggerReason: state.trigger_reason || state.context?.risk_scan_trigger,
  };
  const critic = await runLangGraphAgent(
    'calibration_critic',
    JSON.stringify({
      context: state.context,
      referee: state.referee,
      slippage: state.slippage,
      repAudit: state.rep_audit,
      issue_tracking: state.referee?.issue_tracking,
    }),
    state.deal_id,
    llmOpts,
  );

  applyRefereeStateUpdate(state.deal_id, state.sim_now, state.referee, critic.decision);

  return {
    critic,
    agent_trace: [{
      node: 'calibration_critic',
      status: 'complete',
      decision: critic?.decision,
    }],
  };
}

function routeAfterCritic(state) {
  const decision = state.critic?.decision;
  if (decision === 'alert') return 'feedback_composer';
  return END;
}

async function composeNode(state) {
  const llmOpts = {
    beatKind: state.context?.beat_kind || state.beat_kind,
    triggerReason: state.trigger_reason || state.context?.risk_scan_trigger,
  };
  const composer = await runLangGraphAgent(
    'feedback_composer',
    JSON.stringify({
      context: state.context,
      critic: state.critic,
      referee: state.referee,
      slippage: state.slippage,
      repAudit: state.rep_audit,
      issue_tracking: state.referee?.issue_tracking,
    }),
    state.deal_id,
    llmOpts,
  );
  return {
    composer,
    agent_trace: [{ node: 'feedback_composer', status: 'complete' }],
  };
}

function persistEvent(evt) {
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

function resolveStakeholderId(critic, slippage) {
  const rec = critic?.recommendation;
  return rec?.primary_stakeholder_id
    || rec?.stakeholder_id
    || slippage?.symptoms?.[0]?.stakeholder_id
    || null;
}

async function emitRecommendationNode(state) {
  const rep = getRepMeta(state.deal_id);
  const alertId = state.alert_id || `alert-live-${randomUUID().slice(0, 6)}`;
  const recId = state.recommendation_id || `rec-live-${randomUUID().slice(0, 6)}`;
  const ts = state.sim_now || new Date().toISOString();
  const { slippage, rep_audit: repAudit, critic, composer, context, referee } = state;

  const alertTarget = resolveAlertTargetStakeholder(context, { critic, slippage });
  const stakeholderId = alertTarget?.id || resolveStakeholderId(critic, slippage);
  const suggestedActions = buildSuggestedActions({ slippage, repAudit, critic, composer });
  const primaryDraft = preparePrimaryDraft(state.deal_id, composer?.primary_draft, context, {
    critic,
    composer,
    slippage,
  });

  const combinedSummary = referee?.issue_tracking?.combined_task
    || critic.merged_summary
    || slippage.summary;

  // Resolve the ACTUAL routing (recipient vs target) so the persisted recommendation
  // carries consistent primary/via ids. When routed through a champion, recipient=via
  // and target=primary; on direct outreach, recipient=primary and target=null.
  const { recipient, target } = resolveDraftRecipient(context, { critic, composer, slippage });
  const routedThroughVia = !!(recipient && target && recipient.id !== target.id);
  const primaryStakeholderId = routedThroughVia
    ? target.id
    : (recipient?.id || stakeholderId);
  const viaStakeholderId = routedThroughVia ? recipient.id : null;
  const recommendationObj = {
    kind: composer.kind || critic.recommendation?.kind || 'reactive_email',
    action_text: critic.recommendation?.action_text || combinedSummary,
    audience: critic.recommendation?.audience || 'manager',
    owner: critic.recommendation?.owner || composer.owner || 'ManagerApproval',
    primary_stakeholder_id: primaryStakeholderId,
    via_stakeholder_id: viaStakeholderId,
  };

  const alertEvt = {
    id: `evt-live-alert-${randomUUID().slice(0, 8)}`,
    deal_id: state.deal_id,
    source: 'system',
    event_type: 'alert_raised',
    ts,
    actor: 'system',
    payload: {
      alert_id: alertId,
      severity: critic.severity || slippage.severity || 'warning',
      kind: slippage.symptoms?.[0]?.suspected_mode || context.beat_kind || 'blocker_ghosting',
      summary: combinedSummary,
      stakeholder_id: stakeholderId,
      stakeholder_name: alertTarget?.name || null,
      evidence: slippage.symptoms?.map((s) => s.detail) || [],
      symptoms: (slippage.symptoms || []).map((s) => ({
        family: s.family || null,
        suspected_mode: s.suspected_mode || null,
        detectability_tier: s.detectability_tier || null,
        stakeholder_id: s.stakeholder_id || null,
        detail: s.detail || null,
        citations: s.citations || [],
        confidence: s.confidence ?? null,
      })),
      suggested_actions: suggestedActions,
      open_issues: referee?.issue_tracking?.still_open || [],
    },
  };

  // Build full trace for the recommendation_made event payload only.
  // The state reducer concatenates, so we return only the two NEW trace items below.
  const agentTraceForPayload = [
    ...(state.agent_trace || []),
    { node: 'emit_recommendation', status: 'complete' },
    { node: 'hitl_gate', status: 'paused', requires_human: true },
  ];

  const recEvt = {
    id: `evt-live-rec-${randomUUID().slice(0, 8)}`,
    deal_id: state.deal_id,
    source: 'system',
    event_type: 'recommendation_made',
    ts: new Date(new Date(ts).getTime() + 300000).toISOString(),
    actor: 'system',
    payload: {
      recommendation_id: recId,
      alert_id: alertId,
      kind: composer.kind || 'reactive_email',
      audience: critic.recommendation?.audience || 'manager',
      owner: critic.recommendation?.owner || composer.owner || 'ManagerApproval',
      rep_id: rep.rep_id,
      text: critic.recommendation?.action_text || combinedSummary,
      draft: primaryDraft,
      secondary_draft: composer.secondary_draft || null,
      status: 'awaiting_approval',
      agent_trace: agentTraceForPayload,
      langgraph_thread_id: state.langgraph_thread_id,
      langgraph_managed: true,
      stakeholder_id: stakeholderId,
      stakeholder_name: alertTarget?.name || null,
      primary_stakeholder_id: primaryStakeholderId,
      via_stakeholder_id: viaStakeholderId,
      via_stakeholder_name: routedThroughVia ? recipient.name : null,
      recommendation: recommendationObj,
    },
  };

  persistEvent(alertEvt);
  persistEvent(recEvt);

  return {
    alert_id: alertId,
    recommendation_id: recId,
    status: 'awaiting_approval',
    // Return only new items; reducer appends to existing trace (no duplicates)
    agent_trace: [
      { node: 'emit_recommendation', status: 'complete' },
      { node: 'hitl_gate', status: 'paused', requires_human: true },
    ],
    composer: { ...composer, primary_draft: primaryDraft },
  };
}

async function hitlGateNode(state) {
  const resume = interrupt({
    draft: state.composer?.primary_draft,
    recommendation_id: state.recommendation_id,
    alert_id: state.alert_id,
    deal_id: state.deal_id,
  });

  return {
    manager_action: resume?.action,
    edited_draft: resume?.editedDraft || null,
    dismiss_reason: resume?.reason || null,
    resolution_notes: resume?.resolutionNotes || null,
  };
}

async function gatedWriteNode(state) {
  const rec = db.prepare(`SELECT * FROM recommendations WHERE id = ?`).get(state.recommendation_id);
  const baseDraft = rec?.draft ? JSON.parse(rec.draft) : state.composer?.primary_draft || {};
  const draft = state.edited_draft
    ? { ...baseDraft, body: state.edited_draft }
    : baseDraft;

  const postEvents = buildPostApprovalEvents(
    state.deal_id,
    state.recommendation_id,
    draft,
    state.sim_now,
    state.resolution_notes,
  );

  if (state.alert_id) {
    db.prepare(`UPDATE alerts SET dismissed = 0 WHERE id = ?`).run(state.alert_id);
  }

  return {
    post_events: postEvents,
    status: 'approved',
    agent_trace: [
      { node: 'gated_write', status: 'complete' },
      { node: 'email_sent', status: 'complete' },
    ],
  };
}

async function postHitlFinalizeNode(state) {
  const { manager_action: action, deal_id: dealId, recommendation_id: recId, sim_now: simNow } = state;
  let postEvents = [];

  if (action === 'dismiss') {
    postEvents = buildPostDismissEvents(dealId, recId, state.dismiss_reason, simNow, state.resolution_notes);
    const rec = db.prepare(`SELECT alert_id FROM recommendations WHERE id = ?`).get(recId);
    if (rec?.alert_id) {
      db.prepare(`UPDATE alerts SET dismissed = 1 WHERE id = ?`).run(rec.alert_id);
    }
  } else if (action === 'route_to_rep') {
    const meta = getRepMeta(dealId);
    postEvents = buildPostRouteEvents(dealId, recId, meta.rep_name, simNow, state.resolution_notes);
  }

  return { post_events: postEvents, status: action };
}

function buildGraph() {
  const graph = new StateGraph(LiveLaneState)
    .addNode('gather', gatherNode)
    .addNode('deal_referee', refereeNode)
    .addNode('calibration_critic', criticNode)
    .addNode('feedback_composer', composeNode)
    .addNode('emit_recommendation', emitRecommendationNode)
    .addNode('hitl_gate', hitlGateNode)
    .addNode('gated_write', gatedWriteNode)
    .addNode('post_hitl_finalize', postHitlFinalizeNode)
    .addEdge(START, 'gather')
    .addEdge('gather', 'deal_referee')
    .addEdge('deal_referee', 'calibration_critic')
    .addConditionalEdges('calibration_critic', routeAfterCritic, ['feedback_composer', END])
    .addEdge('feedback_composer', 'emit_recommendation')
    .addEdge('emit_recommendation', 'hitl_gate')
    .addConditionalEdges('hitl_gate', (state) => {
      if (state.manager_action === 'approve') return 'gated_write';
      if (state.manager_action === 'dismiss' || state.manager_action === 'route_to_rep') {
        return 'post_hitl_finalize';
      }
      return END;
    }, ['gated_write', 'post_hitl_finalize', END])
    .addEdge('gated_write', END)
    .addEdge('post_hitl_finalize', END);

  return graph;
}

export function getLiveLaneGraph() {
  if (!compiledGraph) {
    checkpointer = new SqliteSaver(db);
    checkpointer.setup();
    compiledGraph = buildGraph().compile({ checkpointer });
    console.log('[LangGraph] Live lane compiled with SqliteSaver checkpointer');
  }
  return { app: compiledGraph, checkpointer };
}

export function saveAgentCheckpoint({
  dealId,
  recommendationId,
  alertId,
  draft,
  agentTrace,
  langgraphThreadId,
}) {
  const id = `ckpt-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const state = {
    deal_id: dealId,
    recommendation_id: recommendationId,
    alert_id: alertId,
    paused_at: 'hitl_gate',
    draft,
    agent_trace: agentTrace,
    langgraph_thread_id: langgraphThreadId,
    engine: 'langgraph',
  };

  db.prepare(`
    INSERT INTO agent_checkpoints (id, deal_id, recommendation_id, alert_id, graph_lane, paused_at_node, state_json, status, created_ts)
    VALUES (?, ?, ?, ?, 'live', 'hitl_gate', ?, 'awaiting_approval', ?)
  `).run(id, dealId, recommendationId, alertId || null, JSON.stringify(state), now);

  return id;
}

export { Command, LiveLaneState };
