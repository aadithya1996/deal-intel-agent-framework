/**
 * Deterministic demo timeline templates — showcase multi-agent beats without LLM.
 * Each narrative includes: discovery → rot → alert+rec (HITL pause) → close → retro learnings.
 */

import db from '../db/database.js';
import { getRepMap } from '../lib/demo-run-context.js';

const DEFAULT_REP_MAP = {
  'deal-acme-corp': { rep_id: 'rep-alex', rep_name: 'Alex M.', deal_name: 'Acme Corp' },
  'deal-cloudsync': { rep_id: 'rep-maya', rep_name: 'Maya P.', deal_name: 'CloudSync' },
  'deal-techflow': { rep_id: 'rep-sam', rep_name: 'Sam W.', deal_name: 'TechFlow Inc.' },
};

export function getRepMeta(dealId) {
  const active = getRepMap();
  return active[dealId] || DEFAULT_REP_MAP[dealId] || { rep_name: 'Rep', deal_name: dealId };
}

/** @deprecated use getRepMeta(dealId) */
export const REP_MAP = DEFAULT_REP_MAP;

function resolveStakeholderIdFromDraft(dealId, draft) {
  if (!draft?.to) return null;
  const contact = db.prepare(`SELECT id FROM contacts WHERE deal_id = ? AND name = ?`).get(dealId, draft.to);
  if (!contact) return null;
  const prefix = `${dealId}_`;
  return contact.id.startsWith(prefix) ? contact.id.slice(prefix.length) : contact.id;
}

/** Post-HITL events scheduled after manager approval (ingested when resume runs) */
export function buildPostApprovalEvents(dealId, recId, draft, simNow, resolutionNotes = null) {
  const meta = getRepMeta(dealId);
  const baseTs = new Date(simNow || Date.now());
  const emailTs = new Date(baseTs.getTime() + 3600000).toISOString();
  const feedbackTs = new Date(baseTs.getTime() + 60000).toISOString();
  const stakeholderId = resolveStakeholderIdFromDraft(dealId, draft);

  return [
    {
      id: `evt-post-fb-${Date.now()}`,
      deal_id: dealId,
      source: 'system',
      event_type: 'manager_feedback',
      ts: feedbackTs,
      actor: 'Jordan Lee',
      payload: {
        action: 'approve',
        recommendation_id: recId,
        manager: 'Jordan Lee',
        summary: resolutionNotes || 'Manager approved draft and resumed agent run',
        resolution_notes: resolutionNotes || null,
        feedback_text: resolutionNotes || null,
        stakeholder_id: stakeholderId,
      },
    },
    {
      id: `evt-post-email-${Date.now()}`,
      deal_id: dealId,
      source: 'email',
      event_type: 'email_sent',
      ts: emailTs,
      actor: meta.rep_name,
      payload: {
        to: draft?.to || 'Stakeholder',
        subject: draft?.subject || 'Follow-up',
        body: draft?.body || '',
        body_preview: (draft?.body || '').slice(0, 120),
        recommendation_id: recId,
        stakeholder_id: stakeholderId,
        manager_approved: true,
        manager: 'Jordan Lee',
        gated_write: true,
      },
      derived: {
        sentiment: 'positive',
        manager_approved: true,
        outreach_type: 'manager_gated_follow_up',
      },
    },
  ];
}

export function buildPostDismissEvents(dealId, recId, reason, simNow, resolutionNotes = null) {
  const feedbackTs = simNow || new Date().toISOString();
  const notes = resolutionNotes || reason || 'Not actionable';
  return [
    {
      id: `evt-post-dismiss-${Date.now()}`,
      deal_id: dealId,
      source: 'system',
      event_type: 'manager_feedback',
      ts: feedbackTs,
      actor: 'Jordan Lee',
      payload: {
        action: 'dismiss',
        recommendation_id: recId,
        reason: reason || 'Not actionable',
        summary: notes,
        resolution_notes: resolutionNotes || reason || null,
        feedback_text: resolutionNotes || reason || null,
      },
    },
  ];
}

export function buildPostRouteEvents(dealId, recId, repName, simNow, resolutionNotes = null) {
  const feedbackTs = simNow || new Date().toISOString();
  return [
    {
      id: `evt-post-route-${Date.now()}`,
      deal_id: dealId,
      source: 'system',
      event_type: 'manager_feedback',
      ts: feedbackTs,
      actor: 'Jordan Lee',
      payload: {
        action: 'route_to_rep',
        recommendation_id: recId,
        rep_name: repName,
        summary: resolutionNotes || `Routed to ${repName} for execution`,
        resolution_notes: resolutionNotes || null,
        feedback_text: resolutionNotes || null,
      },
    },
  ];
}

/** CloudSync quote submission failure — RepAction narrative for "Team must act" */
export function buildCloudSyncRepActionBeat() {
  return [
    {
      id: 'evt-cs-alert-legal',
      source: 'system',
      event_type: 'alert_raised',
      ts: '2026-05-20T16:00:00Z',
      actor: 'system',
      payload: {
        alert_id: 'alert-cs-legal-1',
        severity: 'critical',
        kind: 'quote_submission_failure',
        summary: 'Quote v2 rejected by procurement portal — 15% discount lacks CFO approval.',
        stakeholder_id: 'proc',
        evidence: [
          'CPQ quote_rejected May 24 — discount exceeds rep authority',
          'Tom R. confirmed PO ready once valid quote submitted',
          'Resubmission deadline May 28'
        ],
      },
    },
    {
      id: 'evt-cs-rec-legal',
      source: 'system',
      event_type: 'recommendation_made',
      ts: '2026-05-20T16:05:00Z',
      actor: 'system',
      payload: {
        recommendation_id: 'rec-cs-legal-1',
        alert_id: 'alert-cs-legal-1',
        kind: 'internal_nudge',
        audience: 'rep',
        rep_id: 'rep-maya',
        owner: 'RepAction',
        text: 'Route quote to CFO for discount approval before portal resubmission',
        draft: {
          to: 'Sarah J.',
          subject: 'CloudSync Quote Approval — 15% Discount Required',
          body: 'Hi Sarah,\n\nProcurement rejected our quote because the 15% discount needs your pre-approval. Tom confirmed they can PO same-day once a valid quote is in.\n\nCan we get your sign-off today?\n\nBest,\nMaya',
        },
        secondary_draft: {
          to: 'Maya P.',
          subject: 'Action: Quote rejected — get CFO approval',
          body: 'Maya — portal rejected the 15% discount. Route to Sarah J. today and resubmit before May 28.',
        },
        status: 'awaiting_approval',
      },
    },
  ];
}
