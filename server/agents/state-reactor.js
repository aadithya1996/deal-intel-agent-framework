import db from '../db/database.js';

/**
 * Deterministically updates contact status, heat score, touchpoint text,
 * and auto-dismisses relevant alerts based on new communication events.
 * 
 * @param {string} dealId 
 * @param {string} contactId 
 * @param {object} comm - { channel, direction, sentiment_score, timestamp }
 */
export function reactToCommunication(dealId, contactId, comm) {
  console.log(`State Reactor: Processing comm for contact ${contactId} in deal ${dealId}`);
  
  // 1. Fetch current contact state
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ? AND deal_id = ?').get(contactId, dealId);
  if (!contact) {
    console.error(`State Reactor: Contact ${contactId} not found in deal ${dealId}`);
    return;
  }

  let newHeatScore = contact.heat_score;
  let newStatus = contact.status;
  const oldStatus = contact.status;

  const direction = comm.direction || 'outbound';
  const sentimentScore = comm.sentiment_score !== undefined ? comm.sentiment_score : 0.0;

  // 2. State transition rules
  if (direction === 'outbound') {
    newHeatScore = Math.min(10.0, newHeatScore + (comm.manager_approved ? 2.5 : 2.0));

    if (contact.status === 'ghosting' || contact.status === 'unengaged') {
      newStatus = comm.manager_approved ? 'at-risk' : 'neutral';
    } else if (comm.manager_approved && contact.status === 'at-risk') {
      newStatus = 'neutral';
    }
  } else if (direction === 'inbound') {
    // Client reached out
    if (sentimentScore > 0) {
      // Positive feedback
      newHeatScore = Math.min(10.0, newHeatScore + 3.0);
      if (contact.status === 'ghosting' || contact.status === 'unengaged' || contact.status === 'at-risk') {
        newStatus = 'neutral';
      } else if (contact.status === 'neutral') {
        newStatus = 'champion';
      }
    } else if (sentimentScore < 0) {
      // Negative sentiment
      newHeatScore = Math.max(0.0, newHeatScore - 2.0);
      if (contact.status === 'champion') {
        newStatus = 'neutral';
      } else if (contact.status === 'neutral') {
        newStatus = 'at-risk';
      }
    } else {
      // Neutral inbound
      newHeatScore = Math.min(10.0, newHeatScore + 1.0);
      if (contact.status === 'ghosting' || contact.status === 'unengaged') {
        newStatus = 'neutral';
      }
    }
  }

  // 3. Update ratios
  // Calculate new ratios based on communication direction counts
  const counts = db.prepare(`
    SELECT 
      SUM(CASE WHEN direction = 'inbound' THEN 1 ELSE 0 END) as inbound_count,
      SUM(CASE WHEN direction = 'outbound' THEN 1 ELSE 0 END) as outbound_count
    FROM communications
    WHERE deal_id = ? AND contact_id = ?
  `).get(dealId, contactId);

  let inboundCount = (counts.inbound_count || 0) + (direction === 'inbound' ? 1 : 0);
  let outboundCount = (counts.outbound_count || 0) + (direction === 'outbound' ? 1 : 0);
  let totalCount = inboundCount + outboundCount;

  let ibRatio = totalCount > 0 ? Math.round((inboundCount / totalCount) * 100) : 0;
  let obRatio = totalCount > 0 ? Math.round((outboundCount / totalCount) * 100) : 100;

  // 4. Update the contact row
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE contacts
    SET heat_score = ?, status = ?, ib_ratio = ?, ob_ratio = ?, last_touchpoint = 'Just now', updated_at = ?
    WHERE id = ? AND deal_id = ?
  `).run(newHeatScore, newStatus, ibRatio, obRatio, now, contactId, dealId);

  console.log(`State Reactor: Updated contact ${contact.name}. Heat score: ${contact.heat_score} -> ${newHeatScore}. Status: ${oldStatus} -> ${newStatus}. ratios: ${ibRatio}% inbound / ${obRatio}% outbound`);

  // 5. Dismiss related alerts
  // If an action was taken on this contact, mark any active alerts for this contact as dismissed!
  const dismissResult = db.prepare(`
    UPDATE alerts
    SET dismissed = 1
    WHERE deal_id = ? AND contact_id = ? AND dismissed = 0
  `).run(dealId, contactId);

  if (dismissResult.changes > 0) {
    console.log(`State Reactor: Auto-dismissed ${dismissResult.changes} alerts for contact ${contactId}`);
  }
}
