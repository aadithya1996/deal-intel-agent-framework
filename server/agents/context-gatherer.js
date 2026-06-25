import db from '../db/database.js';
import { EVIDENCE_CONTENT } from '../../packages/fixtures/deals/evidence-content.js';
import { getRepMap } from '../lib/demo-run-context.js';

function stripDealPrefix(dealId, contactId) {
  if (!contactId) return null;
  const prefix = `${dealId}_`;
  return contactId.startsWith(prefix) ? contactId.slice(prefix.length) : contactId;
}

function buildLifecycleSummary(events) {
  const parts = [];
  for (const e of events) {
    if (e.event_type === 'stage_changed' && e.payload?.to_stage) {
      parts.push(`${e.ts.slice(0, 10)} stage→${e.payload.to_stage}`);
    } else if (e.event_type === 'quote_sent') {
      parts.push(`${e.ts.slice(0, 10)} quote_sent`);
    } else if (e.event_type === 'deal_closed_lost' || e.event_type === 'deal_closed_won') {
      parts.push(`${e.ts.slice(0, 10)} ${e.event_type}`);
    }
  }
  return parts.join('; ') || 'No stage or quote milestones yet';
}

function buildTranscriptHits(events, limit = 5) {
  const hits = [];
  for (const e of events) {
    if (!['call_transcribed', 'email_received', 'email_sent'].includes(e.event_type)) continue;
    const enrichment = EVIDENCE_CONTENT[e.id] || {};
    const text = enrichment.transcript || enrichment.body || e.payload?.subject || e.payload?.body_preview;
    if (!text) continue;
    hits.push({
      source_evt: e.id,
      ts: e.ts,
      channel: e.event_type.includes('call') ? 'call' : 'email',
      excerpt: String(text).slice(0, 400),
      derived: e.derived || null,
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

/**
 * gather_context node — assembles DealState-like context from SQL (no LLM).
 */
export function gatherContext(dealId, simNow, windowDays = 30) {
  const deal = db.prepare(`SELECT * FROM deals WHERE id = ?`).get(dealId);
  if (!deal) throw new Error(`Deal not found: ${dealId}`);

  const simTs = simNow || new Date().toISOString();
  const windowStart = new Date(new Date(simTs).getTime() - windowDays * 86400000).toISOString();

  const recentEvents = db.prepare(`
    SELECT id, event_type, ts, actor, source, payload, derived
    FROM events
    WHERE deal_id = ? AND ingested_at IS NOT NULL AND ts <= ? AND ts >= ?
    ORDER BY ts ASC
  `).all(dealId, simTs, windowStart);

  const lifecycleEvents = db.prepare(`
    SELECT id, event_type, ts, actor, source, payload, derived
    FROM events
    WHERE deal_id = ? AND ingested_at IS NOT NULL AND ts <= ?
      AND event_type IN ('stage_changed', 'quote_sent', 'quote_created', 'quote_revised', 'deal_closed_lost', 'deal_closed_won')
    ORDER BY ts ASC
  `).all(dealId, simTs);

  const stakeholders = db.prepare(`
    SELECT id, name, title, department, status, heat_score, ib_ratio, ob_ratio, last_touchpoint, labels
    FROM contacts WHERE deal_id = ?
  `).all(dealId);

  const edges = db.prepare(`
    SELECT source_contact_id, target_contact_id, type, strength
    FROM relationship_edges WHERE deal_id = ?
  `).all(dealId);

  const openAlerts = db.prepare(`
    SELECT id, severity, message, type FROM alerts
    WHERE deal_id = ? AND dismissed = 0
  `).all(dealId);

  const repMeta = getRepMap()[dealId] || {};
  const repBaseline = { false_alarm_rate: 0.12, avg_lead_time_days: 9 };

  const parsedRecent = recentEvents.map((e) => ({
    id: e.id,
    event_type: e.event_type,
    ts: e.ts,
    actor: e.actor,
    source: e.source,
    payload: e.payload ? JSON.parse(e.payload) : null,
    derived: e.derived ? JSON.parse(e.derived) : null,
  }));

  const parsedLifecycle = lifecycleEvents.map((e) => ({
    id: e.id,
    event_type: e.event_type,
    ts: e.ts,
    payload: e.payload ? JSON.parse(e.payload) : null,
  }));

  const detectorSignals = runDeterministicDetectors(dealId, simTs, stakeholders, parsedRecent);

  // Manager feedback is durable memory — pull ALL prior HITL feedback up to sim_now,
  // not just the 30-day window, so the referee never "forgets" a manager's decision.
  const managerFeedback = db.prepare(`
    SELECT id, ts, payload FROM events
    WHERE deal_id = ? AND event_type = 'manager_feedback'
      AND ingested_at IS NOT NULL AND ts <= ?
    ORDER BY ts ASC
  `).all(dealId, simTs).map((e) => ({
    id: e.id,
    event_type: 'manager_feedback',
    ts: e.ts,
    payload: e.payload ? JSON.parse(e.payload) : null,
  })).slice(-8);

  const priorRecommendations = buildPriorRecommendations(dealId, simTs, managerFeedback);

  return {
    deal_id: dealId,
    sim_now: simTs,
    snapshot: {
      name: deal.name,
      stage: deal.stage,
      arr: deal.arr,
      close_date: deal.close_date,
      owner: repMeta.rep_name || deal.notes?.slice(0, 40) || 'Unknown rep',
      age_days: Math.floor((new Date(simTs) - new Date(deal.created_at || simTs)) / 86400000),
    },
    recent_events: parsedRecent,
    lifecycle_summary: buildLifecycleSummary(parsedLifecycle),
    transcript_hits: buildTranscriptHits(parsedRecent),
    stakeholders: stakeholders.map((s) => ({
      id: stripDealPrefix(dealId, s.id),
      contact_id: s.id,
      name: s.name,
      role: s.title,
      title: s.title,
      department: s.department,
      status: s.status,
      heat_score: s.heat_score,
      inbound_ratio: s.ib_ratio,
      outbound_ratio: s.ob_ratio,
      ib_ratio: s.ib_ratio,
      ob_ratio: s.ob_ratio,
      last_touch: s.last_touchpoint,
      last_touchpoint: s.last_touchpoint,
      labels: s.labels ? JSON.parse(s.labels) : [],
    })),
    graph_edges: edges.map((e) => ({
      source: stripDealPrefix(dealId, e.source_contact_id),
      target: stripDealPrefix(dealId, e.target_contact_id),
      type: e.type,
      strength: e.strength,
    })),
    open_alerts: openAlerts,
    rep_baseline: repBaseline,
    detector_signals: detectorSignals,
    manager_feedback: managerFeedback,
    prior_recommendations: priorRecommendations,
  };
}

/**
 * Prior recommendations already surfaced on this deal (up to sim_now) with how the
 * manager responded. Gives referee/critic/composer the memory needed to AVOID
 * repeating the same play and to escalate with a distinct approach instead.
 */
function buildPriorRecommendations(dealId, simTs, managerFeedback = []) {
  const recEvents = db.prepare(`
    SELECT id, ts, payload FROM events
    WHERE deal_id = ? AND event_type = 'recommendation_made'
      AND ingested_at IS NOT NULL AND ts <= ?
    ORDER BY ts ASC
  `).all(dealId, simTs);

  const resolutionByRecId = new Map();
  for (const fb of managerFeedback) {
    const recId = fb.payload?.recommendation_id;
    if (recId) {
      resolutionByRecId.set(recId, {
        action: fb.payload.action || null,
        reason: fb.payload.reason || fb.payload.summary || null,
        ts: fb.ts,
      });
    }
  }

  return recEvents.map((e) => {
    const p = e.payload ? JSON.parse(e.payload) : {};
    const recId = p.recommendation_id;
    const resolution = resolutionByRecId.get(recId) || null;
    return {
      recommendation_id: recId,
      ts: e.ts,
      kind: p.kind || null,
      target_stakeholder_id: p.primary_stakeholder_id || p.stakeholder_id || null,
      target_stakeholder_name: p.stakeholder_name || p.draft?.to || null,
      via_stakeholder_id: p.via_stakeholder_id || null,
      action_text: (p.text || '').slice(0, 200),
      manager_action: resolution?.action || 'pending',
      manager_reason: resolution?.reason || null,
    };
  }).slice(-8);
}

function runDeterministicDetectors(dealId, simNow, stakeholders, recentEvents = []) {
  const signals = [];

  for (const e of recentEvents) {
    const derived = e.derived || {};
    const sentiment = String(derived.sentiment || '').toLowerCase();
    if (['negative', 'very_negative', 'concerned', 'hostile'].includes(sentiment)) {
      signals.push({
        kind: 'bad_sentiment',
        severity: sentiment === 'very_negative' || sentiment === 'hostile' ? 'critical' : 'warning',
        detail: `${e.event_type} ${e.id} sentiment=${derived.sentiment}`,
        citations: [e.id],
      });
    }
    if (derived.competitor_mention) {
      signals.push({
        kind: 'competitive_mention',
        severity: 'warning',
        detail: `Competitor ${derived.competitor_mention} on ${e.id}`,
        citations: [e.id],
      });
    }
    if (derived.suspected_mode) {
      signals.push({
        kind: 'content_signal',
        severity: 'warning',
        detail: `${derived.suspected_mode} on ${e.id}`,
        citations: [e.id],
      });
    }
  }

  for (const s of stakeholders) {
    const stkId = stripDealPrefix(dealId, s.id);
    if (s.status === 'ghosting' || (s.heat_score != null && s.heat_score <= 2)) {
      signals.push({
        kind: 'ghosting',
        stakeholder_id: stkId,
        severity: s.heat_score <= 1.5 ? 'critical' : 'warning',
        detail: `${s.name} heat=${s.heat_score} status=${s.status}`,
      });
    }
    if (s.ob_ratio >= 80 && s.ib_ratio <= 10) {
      signals.push({
        kind: 'outbound_imbalance',
        stakeholder_id: stkId,
        severity: 'warning',
        detail: `${s.name} outbound-heavy (${s.ob_ratio}/${s.ib_ratio})`,
      });
    }
  }

  const financeCount = stakeholders.filter((s) =>
    ['Finance', 'Procurement'].includes(s.department) && s.heat_score > 3
  ).length;
  if (financeCount === 0 && stakeholders.length >= 4) {
    signals.push({
      kind: 'persona_gap',
      severity: 'warning',
      detail: 'No engaged Finance/Procurement persona in late-stage deal',
    });
  }

  return signals;
}
