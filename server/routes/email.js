import express from 'express';
import db from '../db/database.js';
import { randomUUID } from 'crypto';
import { reactToCommunication } from '../agents/state-reactor.js';
import { runEmailDrafterAgent } from '../agents/email-drafter.js';

const router = express.Router({ mergeParams: true }); // Enable dealId parameter merging

// POST /api/deals/:dealId/email/send - Mock send email -> logs comm and triggers state reactor
router.post('/send', (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { contactId, subject, body, collateralId } = req.body;

    if (!contactId || !subject || !body) {
      return res.status(400).json({ 
        error: { 
          message: 'contactId, subject, and body are required', 
          status: 400 
        } 
      });
    }

    // Verify contact exists
    const contact = db.prepare('SELECT id, name FROM contacts WHERE id = ? AND deal_id = ?').get(contactId, dealId);
    if (!contact) {
      return res.status(404).json({ error: { message: 'Contact not found in this deal', status: 404 } });
    }

    const commId = `comm-${randomUUID().substring(0, 8)}`;
    const timestamp = new Date().toISOString();
    const summary = `Sent email: ${subject}`;

    // 1. Insert into communications table
    const insertComm = db.prepare(`
      INSERT INTO communications (
        id, deal_id, contact_id, channel, direction, timestamp, 
        summary, raw_content, sentiment, sentiment_score, 
        llm_analyzed, waiting_on, next_action, created_at
      )
      VALUES (?, ?, ?, ?, 'outbound', ?, ?, ?, 'neutral', 0.0, 1, 'them', ?, ?)
    `);

    const nextAction = 'Wait for response from customer.';
    insertComm.run(commId, dealId, contactId, 'email', timestamp, summary, body, nextAction, timestamp);

    // 2. Track collateral as sent if provided
    let collateralDetails = null;
    if (collateralId) {
      // Verify collateral exists
      const collateral = db.prepare('SELECT id, title FROM collateral_library WHERE id = ?').get(collateralId);
      if (collateral) {
        const sentId = `sent-${randomUUID().substring(0, 8)}`;
        
        // Insert into deal_collateral_sent
        const insertSentCollateral = db.prepare(`
          INSERT OR REPLACE INTO deal_collateral_sent (id, deal_id, collateral_id, contact_id, sent_at, channel, response_status)
          VALUES (?, ?, ?, ?, ?, 'email', 'pending')
        `);
        insertSentCollateral.run(sentId, dealId, collateralId, contactId, timestamp);
        collateralDetails = collateral;
        console.log(`Email Sent: Logged collateral "${collateral.title}" as sent to ${contact.name}`);
      } else {
        console.warn(`Email Sent: Collateral ID "${collateralId}" not found in library.`);
      }
    }

    const commData = {
      id: commId,
      deal_id: dealId,
      contact_id: contactId,
      channel: 'email',
      direction: 'outbound',
      timestamp,
      summary,
      raw_content: body,
      sentiment: 'neutral',
      sentiment_score: 0.0,
      waiting_on: 'them',
      next_action: nextAction
    };

    // 3. Trigger state reactor
    reactToCommunication(dealId, contactId, commData);

    // Get the updated contact to return details
    const updatedContact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);

    res.json({
      success: true,
      communication: {
        id: commId,
        dealId,
        stakeholderId: contactId,
        channel: 'email',
        direction: 'outbound',
        timestamp,
        summary,
        rawContent: body,
        sentiment: 'neutral',
        sentimentScore: 0.0,
        waitingOn: 'them',
        nextAction
      },
      collateralSent: collateralDetails,
      contact: {
        id: updatedContact.id,
        status: updatedContact.status,
        heatScore: updatedContact.heat_score,
        lastTouchpoint: updatedContact.last_touchpoint
      }
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/email/draft - Draft email using LLM
router.post('/draft', async (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { contactId, goal, tone, collateralId } = req.body;

    if (!contactId || !goal) {
      return res.status(400).json({ error: { message: 'contactId and goal are required', status: 400 } });
    }

    const draft = await runEmailDrafterAgent(dealId, contactId, goal, tone || 'casual', collateralId);
    res.json(draft);
  } catch (err) {
    next(err);
  }
});

export default router;
