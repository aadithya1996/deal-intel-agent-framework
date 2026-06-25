import db from '../db/database.js';
import { randomUUID } from 'crypto';
import { onRecommendationIngested } from '../agents/agent-pipeline.js';
import { demoEvents } from './demo-events.js';
import { getRepMap } from './demo-run-context.js';
import { resolveAlertContactId } from './stakeholder-grounding.js';

function getDealRepMap() {
  const active = getRepMap();
  if (Object.keys(active).length) return active;
  return {
    'deal-acme-corp': { rep_id: 'rep-alex', rep_name: 'Alex M.' },
    'deal-cloudsync': { rep_id: 'rep-maya', rep_name: 'Maya P.' },
    'deal-techflow': { rep_id: 'rep-sam', rep_name: 'Sam W.' },
  };
}

import { projectDealState } from './deal-projector.js';

export function processEvent(evt) {
  const now = new Date().toISOString();
  const dealRepMap = getDealRepMap();
  const dealRep = dealRepMap[evt.deal_id] || { rep_id: null, rep_name: evt.actor };

  projectDealState(evt);

  if (evt.event_type === 'alert_raised') {
    const payload = JSON.parse(evt.payload || '{}');
    const alertId = payload.alert_id || `alert-${randomUUID().slice(0, 8)}`;

    const existingAlert = db.prepare(`SELECT id FROM alerts WHERE id = ?`).get(alertId);
    if (!existingAlert) {
      db.prepare(`
        INSERT INTO alerts (id, deal_id, contact_id, type, severity, message, suggested_actions, dismissed, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        alertId,
        evt.deal_id,
        resolveAlertContactId(evt.deal_id, payload.stakeholder_id),
        payload.kind || 'decay',
        payload.severity || 'warning',
        payload.summary || 'Alert raised',
        JSON.stringify(payload.suggested_actions || []),
        now
      );
    }

    db.prepare(`
      INSERT INTO activity_feed (id, manager_id, item_type, deal_id, rep_id, ref_id, ts, payload, status, created_at)
      VALUES (?, 'mgr-jordan', 'alert', ?, ?, ?, ?, ?, 'awaiting_approval', ?)
    `).run(
      `feed-${randomUUID().slice(0, 8)}`,
      evt.deal_id,
      dealRep.rep_id,
      alertId,
      evt.ts,
      JSON.stringify({
        severity: payload.severity,
        summary: payload.summary,
        evidence: payload.evidence,
        suggested_actions: payload.suggested_actions || [],
        stakeholder_id: payload.stakeholder_id,
        stakeholder_name: payload.stakeholder_name || null,
      }),
      now
    );
  } else if (evt.event_type === 'recommendation_made') {
    const payload = JSON.parse(evt.payload || '{}');
    const recId = payload.recommendation_id || `rec-${randomUUID().slice(0, 8)}`;

    const existingRec = db.prepare(`SELECT id FROM recommendations WHERE id = ?`).get(recId);
    if (!existingRec) {
      db.prepare(`
        INSERT INTO recommendations (id, alert_id, deal_id, rep_id, audience, text, kind, payload, draft, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        recId,
        payload.alert_id || null,
        evt.deal_id,
        payload.rep_id || dealRep.rep_id,
        payload.audience || 'manager',
        payload.text || '',
        payload.kind || 'reactive_email',
        JSON.stringify(payload),
        JSON.stringify(payload.draft || null),
        payload.status || 'awaiting_approval',
        now
      );
    }

    db.prepare(`
      INSERT INTO activity_feed (id, manager_id, item_type, deal_id, rep_id, ref_id, ts, payload, status, created_at)
      VALUES (?, 'mgr-jordan', 'recommendation', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `feed-${randomUUID().slice(0, 8)}`,
      evt.deal_id,
      payload.rep_id || dealRep.rep_id,
      recId,
      evt.ts,
      JSON.stringify({
        text: payload.text,
        draft: payload.draft,
        kind: payload.kind,
        audience: payload.audience,
        alert_id: payload.alert_id || null,
        stakeholder_name: payload.stakeholder_name || payload.draft?.to || null,
      }),
      payload.status || 'awaiting_approval',
      now
    );

    onRecommendationIngested(evt, payload);
  } else if (evt.event_type === 'manager_feedback') {
    const payload = JSON.parse(evt.payload || '{}');
    if (payload.recommendation_id) {
      const rec = db.prepare(`SELECT alert_id FROM recommendations WHERE id = ?`).get(payload.recommendation_id);
      if (rec?.alert_id && ['approve', 'dismiss', 'route_to_rep'].includes(payload.action)) {
        const resolved = payload.action === 'dismiss' || payload.action === 'approve';
        db.prepare(`UPDATE alerts SET dismissed = ? WHERE id = ?`).run(resolved ? 1 : 0, rec.alert_id);
        db.prepare(`
          UPDATE activity_feed SET status = ?
          WHERE ref_id = ? AND item_type = 'alert'
        `).run(
          payload.action === 'approve' ? 'resolved' : payload.action === 'dismiss' ? 'dismissed' : 'routed',
          rec.alert_id,
        );
      }
    }
    db.prepare(`
      INSERT INTO activity_feed (id, manager_id, item_type, deal_id, rep_id, ref_id, ts, payload, status, created_at)
      VALUES (?, 'mgr-jordan', 'manager_feedback', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `feed-${randomUUID().slice(0, 8)}`,
      evt.deal_id,
      dealRep.rep_id,
      payload.recommendation_id || evt.id,
      evt.ts,
      JSON.stringify({
        action: payload.action,
        summary: payload.summary,
        reason: payload.reason,
        resolution_notes: payload.resolution_notes || payload.feedback_text || null,
        feedback_text: payload.feedback_text || payload.resolution_notes || null,
        manager: payload.manager || evt.actor,
      }),
      payload.action === 'approve' ? 'approved' : payload.action === 'dismiss' ? 'dismissed' : 'routed',
      now
    );
  } else if (evt.event_type === 'email_sent') {
    const payload = typeof evt.payload === 'string' ? JSON.parse(evt.payload || '{}') : (evt.payload || {});
    if (!payload.gated_write) return;
    db.prepare(`
      INSERT INTO activity_feed (id, manager_id, item_type, deal_id, rep_id, ref_id, ts, payload, status, created_at)
      VALUES (?, 'mgr-jordan', 'deal_event', ?, ?, ?, ?, ?, 'sent', ?)
    `).run(
      `feed-${randomUUID().slice(0, 8)}`,
      evt.deal_id,
      dealRep.rep_id,
      evt.id,
      evt.ts,
      JSON.stringify({
        event_type: 'email_sent',
        source: 'email',
        actor: evt.actor,
        payload,
        deal_name: db.prepare(`SELECT name FROM deals WHERE id = ?`).get(evt.deal_id)?.name,
        gated_write: true,
      }),
      now
    );
  } else if (evt.event_type === 'pattern_written' || evt.event_type === 'loss_rca') {
    const payload = JSON.parse(evt.payload || '{}');
    const patternId = payload.pattern_id || `pat-${randomUUID().slice(0, 8)}`;

    const existingPat = db.prepare(`SELECT id FROM pattern_library WHERE id = ?`).get(patternId);
    if (!existingPat) {
      db.prepare(`
        INSERT INTO pattern_library (id, scope, deal_id, kind, title, summary, evidence, source_deal_ids, created_ts)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        patternId,
        payload.scope || (evt.deal_id ? 'deal' : 'team'),
        evt.deal_id || null,
        evt.event_type,
        payload.title || 'New Pattern',
        payload.summary || '',
        JSON.stringify(payload.evidence || []),
        JSON.stringify(payload.source_deal_ids || (evt.deal_id ? [evt.deal_id] : [])),
        evt.ts
      );
    }
  } else {
    const deal = db.prepare(`SELECT name FROM deals WHERE id = ?`).get(evt.deal_id);
    db.prepare(`
      INSERT INTO activity_feed (id, manager_id, item_type, deal_id, rep_id, ref_id, ts, payload, status, created_at)
      VALUES (?, 'mgr-jordan', 'deal_event', ?, ?, ?, ?, ?, NULL, ?)
    `).run(
      `feed-${randomUUID().slice(0, 8)}`,
      evt.deal_id,
      dealRep.rep_id,
      evt.id,
      evt.ts,
      JSON.stringify({
        event_type: evt.event_type,
        source: evt.source,
        actor: evt.actor,
        payload: JSON.parse(evt.payload || '{}'),
        derived: evt.derived ? JSON.parse(evt.derived) : null,
        deal_name: deal?.name || evt.deal_id,
      }),
      now
    );
  }
}

export function ingestPostHitlEvents(events) {
  const simState = db.prepare(`SELECT sim_now FROM sim_state WHERE id = 'global'`).get();
  const simNow = simState?.sim_now || new Date().toISOString();

  for (const evt of events) {
    const fullEvt = {
      ...evt,
      deal_id: evt.deal_id,
      ingested_at: null,
    };

    const existing = db.prepare(`SELECT id FROM events WHERE id = ?`).get(fullEvt.id);
    if (!existing) {
      db.prepare(`
        INSERT INTO events (id, deal_id, source, event_type, ts, actor, payload, derived, ingested_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        fullEvt.id,
        fullEvt.deal_id,
        fullEvt.source,
        fullEvt.event_type,
        fullEvt.ts,
        fullEvt.actor,
        JSON.stringify(fullEvt.payload || {}),
        fullEvt.derived
          ? (typeof fullEvt.derived === 'object' ? JSON.stringify(fullEvt.derived) : fullEvt.derived)
          : null,
        new Date().toISOString()
      );
    }

    const dbEvt = {
      ...fullEvt,
      payload: typeof fullEvt.payload === 'object' ? JSON.stringify(fullEvt.payload) : fullEvt.payload,
      derived: fullEvt.derived
        ? (typeof fullEvt.derived === 'object' ? JSON.stringify(fullEvt.derived) : fullEvt.derived)
        : null,
    };

    processEvent(dbEvt);
  }

  demoEvents.emit('hitl_resumed', { sim_now: simNow, events_ingested: events.length });
  return events;
}
