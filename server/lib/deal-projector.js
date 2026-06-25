import db from '../db/database.js';
import { EVIDENCE_CONTENT } from '../../packages/fixtures/deals/evidence-content.js';
import { materializeCatalogEdges } from './demo-catalog.js';
import { reactToCommunication } from '../agents/state-reactor.js';

function sentimentToScore(sentiment) {
  const map = {
    very_positive: 0.85,
    positive: 0.5,
    neutral: 0,
    concerned: -0.35,
    negative: -0.65,
    very_negative: -0.9,
    hostile: -1,
  };
  return map[String(sentiment || '').toLowerCase()] ?? 0;
}

function parsePayload(evt) {
  return typeof evt.payload === 'string'
    ? JSON.parse(evt.payload || '{}')
    : (evt.payload || {});
}

function findContactByName(dealId, name) {
  if (!name) return null;
  return db.prepare(`SELECT id FROM contacts WHERE deal_id = ? AND name = ?`).get(dealId, name);
}

function resolveEmailContact(dealId, payload, direction) {
  const name = direction === 'inbound'
    ? payload.from || payload.participant
    : payload.to || payload.participant;
  return findContactByName(dealId, name)?.id || null;
}

function parseDerived(evt) {
  if (evt.derived == null) return null;
  return typeof evt.derived === 'string' ? JSON.parse(evt.derived || '{}') : evt.derived;
}

function projectCommunications(evt) {
  const payload = parsePayload(evt);
  const derived = parseDerived(evt) || {};
  const enrichment = EVIDENCE_CONTENT[evt.id] || {};
  const now = new Date().toISOString();

  if (evt.event_type === 'email_sent' || evt.event_type === 'email_received') {
    const direction = evt.event_type === 'email_received' ? 'inbound' : 'outbound';
    const contactId = payload.stakeholder_id
      ? (db.prepare(`SELECT id FROM contacts WHERE id = ?`).get(`${evt.deal_id}_${payload.stakeholder_id}`)?.id
        || resolveEmailContact(evt.deal_id, payload, direction))
      : resolveEmailContact(evt.deal_id, payload, direction);
    if (!contactId) return;

    const subject = payload.subject || enrichment.title || 'Email';
    const body = payload.body || enrichment.body || payload.body_preview || subject;
    const sentiment = enrichment.sentiment || derived.sentiment || payload.sentiment || 'neutral';
    const sentimentScore = sentimentToScore(sentiment);
    const existing = db.prepare(`SELECT id FROM communications WHERE id = ?`).get(`comm-${evt.id}`);
    if (existing) return;

    db.prepare(`
      INSERT INTO communications (
        id, deal_id, contact_id, channel, direction, timestamp, summary, raw_content,
        sentiment, sentiment_score, llm_analyzed, waiting_on, next_action, created_at
      ) VALUES (?, ?, ?, 'email', ?, ?, ?, ?, ?, ?, 1, 'none', '', ?)
    `).run(
      `comm-${evt.id}`,
      evt.deal_id,
      contactId,
      direction,
      evt.ts,
      subject,
      body,
      sentiment,
      sentimentScore,
      now
    );
    reactToCommunication(evt.deal_id, contactId, {
      direction,
      sentiment_score: sentimentScore,
      timestamp: evt.ts,
      manager_approved: payload.manager_approved === true || derived.manager_approved === true,
    });
    return;
  }

  if (evt.event_type === 'call_transcribed') {
    const participants = payload.participants || [];
    const external = participants.find((p) => !p.includes('.') || p.includes(' '));
    const contactId = findContactByName(evt.deal_id, external)?.id
      || findContactByName(evt.deal_id, participants[0])?.id;
    if (!contactId) return;

    const transcript = enrichment.transcript || enrichment.body || `Call with ${participants.join(', ')}`;
    const sentiment = enrichment.sentiment || 'neutral';
    const sentimentScore = sentimentToScore(sentiment);
    const existing = db.prepare(`SELECT id FROM communications WHERE id = ?`).get(`comm-${evt.id}`);
    if (existing) return;

    db.prepare(`
      INSERT INTO communications (
        id, deal_id, contact_id, channel, direction, timestamp, summary, raw_content,
        sentiment, sentiment_score, llm_analyzed, waiting_on, next_action, created_at
      ) VALUES (?, ?, ?, 'call', 'inbound', ?, ?, ?, ?, ?, 1, 'none', '', ?)
    `).run(
      `comm-${evt.id}`,
      evt.deal_id,
      contactId,
      evt.ts,
      enrichment.title || 'Call transcript',
      transcript,
      sentiment,
      sentimentScore,
      now
    );
    reactToCommunication(evt.deal_id, contactId, {
      direction: 'inbound',
      sentiment_score: sentimentScore,
      timestamp: evt.ts,
    });
  }
}

/**
 * Apply CRM-side effects when timeline events ingest (stage, contacts, heat, comms).
 */
export function projectDealState(evt) {
  const payload = parsePayload(evt);

  if (evt.event_type === 'stage_changed' && payload.to_stage) {
    db.prepare(`
      UPDATE deals SET stage = ?, arr = COALESCE(?, arr), updated_at = ? WHERE id = ?
    `).run(payload.to_stage, payload.amount || null, evt.ts, evt.deal_id);
  }

  if (evt.event_type === 'stakeholder_added' && payload.stakeholder_id) {
    const contactId = `${evt.deal_id}_${payload.stakeholder_id}`;
    const existing = db.prepare(`SELECT id FROM contacts WHERE id = ?`).get(contactId);
    if (!existing) {
      db.prepare(`
        INSERT INTO contacts (
          id, deal_id, name, title, email, department, seniority, status,
          heat_score, ib_ratio, ob_ratio, last_touchpoint, note, labels,
          graph_x, graph_y, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        contactId,
        evt.deal_id,
        payload.name || payload.stakeholder_id,
        payload.title || '',
        payload.email || `${payload.stakeholder_id}@demo.local`,
        payload.department || '',
        payload.seniority || 'Director',
        payload.status || 'active',
        payload.heat_score ?? 6,
        payload.ib_ratio ?? 50,
        payload.ob_ratio ?? 50,
        payload.last_touchpoint || evt.ts,
        payload.note || '',
        JSON.stringify(payload.labels || []),
        payload.graph_x ?? 300,
        payload.graph_y ?? 200,
        evt.ts,
        evt.ts
      );
      materializeCatalogEdges(evt.deal_id);
    }
  }

  if (evt.event_type === 'stakeholder_removed' && payload.stakeholder_id) {
    const contactId = `${evt.deal_id}_${payload.stakeholder_id}`;
    db.prepare(`DELETE FROM relationship_edges WHERE deal_id = ? AND (source_contact_id = ? OR target_contact_id = ?)`)
      .run(evt.deal_id, contactId, contactId);
    db.prepare(`DELETE FROM contacts WHERE id = ?`).run(contactId);
  }

  if (evt.event_type === 'stakeholder_updated' && payload.stakeholder_id) {
    const contactId = `${evt.deal_id}_${payload.stakeholder_id}`;
    const fields = [];
    const values = [];
    if (payload.heat_score != null) { fields.push('heat_score = ?'); values.push(payload.heat_score); }
    if (payload.status) { fields.push('status = ?'); values.push(payload.status); }
    if (payload.last_touchpoint) { fields.push('last_touchpoint = ?'); values.push(payload.last_touchpoint); }
    if (payload.ib_ratio != null) { fields.push('ib_ratio = ?'); values.push(payload.ib_ratio); }
    if (payload.ob_ratio != null) { fields.push('ob_ratio = ?'); values.push(payload.ob_ratio); }
    if (fields.length) {
      values.push(evt.ts, contactId);
      db.prepare(`UPDATE contacts SET ${fields.join(', ')}, updated_at = ? WHERE id = ?`).run(...values);
    }
  }

  if (evt.event_type === 'deal_closed_lost' || evt.event_type === 'deal_closed_won') {
    const stage = evt.event_type === 'deal_closed_lost' ? 'Closed Lost' : 'Closed Won';
    db.prepare(`UPDATE deals SET stage = ?, updated_at = ? WHERE id = ?`).run(stage, evt.ts, evt.deal_id);
  }

  projectCommunications(evt);
}
