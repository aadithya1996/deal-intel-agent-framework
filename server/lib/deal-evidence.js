import db from '../db/database.js';
import { EVIDENCE_CONTENT, DEAL_FAILURE_PROFILES } from '../../packages/fixtures/deals/evidence-content.js';

const EVIDENCE_EVENT_TYPES = new Set([
  'email_sent',
  'email_received',
  'call_transcribed',
  'quote_created',
  'quote_revised',
  'quote_sent',
  'meeting_scheduled',
  'meeting_cancelled',
  'activity_logged',
  'close_date_changed',
  'stage_changed',
  'manager_feedback',
]);

function parseJson(val) {
  if (!val) return null;
  try {
    return typeof val === 'string' ? JSON.parse(val) : val;
  } catch {
    return null;
  }
}

function inferKind(eventType, content) {
  if (content?.kind) return content.kind;
  if (eventType.includes('email')) return 'email';
  if (eventType.includes('call')) return 'call';
  if (eventType.includes('quote')) return 'quote';
  if (eventType === 'close_date_changed') return 'crm';
  if (eventType === 'stage_changed') return 'crm';
  return 'crm';
}

function buildPreview(item) {
  if (item.body) return item.body.slice(0, 160);
  if (item.transcript) return item.transcript.split('\n')[0].slice(0, 160);
  if (item.summary) return item.summary.slice(0, 160);
  if (item.payload?.subject) return item.payload.subject;
  return item.title || item.event_type?.replace(/_/g, ' ') || 'Event';
}

export function getDealEvidence(dealId, asOf = null) {
  const deal = db.prepare(`SELECT * FROM deals WHERE id = ?`).get(dealId);
  if (!deal) return null;

  let sql = `
    SELECT id, event_type, ts, actor, source, payload, derived
    FROM events
    WHERE deal_id = ? AND ingested_at IS NOT NULL
  `;
  const params = [dealId];
  if (asOf) {
    sql += ' AND ts <= ?';
    params.push(asOf);
  }
  sql += ' ORDER BY ts DESC';

  const rows = db.prepare(sql).all(...params);

  const comms = db.prepare(`
    SELECT c.id, c.channel, c.direction, c.timestamp, c.summary, c.raw_content,
           c.sentiment, ct.name AS contact_name
    FROM communications c
    LEFT JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.deal_id = ?
    ${asOf ? 'AND c.timestamp <= ?' : ''}
    ORDER BY c.timestamp DESC
  `).all(...(asOf ? [dealId, asOf] : [dealId]));

  const items = [];

  for (const row of rows) {
    if (!EVIDENCE_EVENT_TYPES.has(row.event_type) && !EVIDENCE_CONTENT[row.id]) continue;

    const payload = parseJson(row.payload) || {};
    const derived = parseJson(row.derived) || {};
    const enrichment = EVIDENCE_CONTENT[row.id] || {};

    const item = {
      id: row.id,
      event_type: row.event_type,
      ts: row.ts,
      actor: row.actor,
      source: row.source,
      kind: inferKind(row.event_type, enrichment),
      title: enrichment.title || payload.subject || payload.summary || payload.activity || row.event_type.replace(/_/g, ' '),
      payload,
      derived,
      failure_families: enrichment.failure_families || derived.failure_families || [],
      body: enrichment.body || payload.body || null,
      transcript: enrichment.transcript || payload.transcript || null,
      quote: enrichment.quote || payload.quote || null,
      highlights: enrichment.highlights || (payload.manager_approved ? ['Manager-approved outreach'] : []),
      preview: '',
    };
    item.preview = buildPreview(item);
    items.push(item);
  }

  for (const c of comms) {
    items.push({
      id: c.id,
      event_type: `comm_${c.channel}`,
      ts: c.timestamp,
      actor: c.contact_name || 'Unknown',
      source: c.channel,
      kind: c.channel === 'meeting' ? 'call' : c.channel,
      title: c.summary?.slice(0, 80) || `${c.channel} (${c.direction})`,
      payload: { direction: c.direction, contact: c.contact_name },
      derived: { sentiment: c.sentiment },
      failure_families: [],
      body: c.raw_content || c.summary,
      transcript: c.channel === 'meeting' ? c.raw_content : null,
      quote: null,
      highlights: c.sentiment ? [`Sentiment: ${c.sentiment}`] : [],
      preview: (c.raw_content || c.summary || '').slice(0, 160),
      from_comms_table: true,
    });
  }

  items.sort((a, b) => new Date(b.ts) - new Date(a.ts));

  const byKind = {
    all: items,
    email: items.filter((i) => i.kind === 'email'),
    call: items.filter((i) => i.kind === 'call'),
    quote: items.filter((i) => i.kind === 'quote'),
    crm: items.filter((i) => i.kind === 'crm'),
  };

  const familiesSeen = [...new Set(items.flatMap((i) => i.failure_families))];

  return {
    deal_id: dealId,
    deal_name: deal.name,
    stage: deal.stage,
    arr: deal.arr,
    profile: DEAL_FAILURE_PROFILES[dealId] || { headline: deal.notes, families: familiesSeen },
    families_seen: familiesSeen,
    counts: {
      total: items.length,
      email: byKind.email.length,
      call: byKind.call.length,
      quote: byKind.quote.length,
      crm: byKind.crm.length,
    },
    items,
    by_kind: byKind,
  };
}
