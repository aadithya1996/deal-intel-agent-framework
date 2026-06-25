import express from 'express';
import db from '../db/database.js';
import { randomUUID } from 'crypto';
import { reactToCommunication } from '../agents/state-reactor.js';
import { runSentimentAgent } from '../agents/sentiment.js';

const router = express.Router();

// GET /api/deals/:dealId/comms - Get communication history for a deal, optionally filtered by contact_id
router.get('/deals/:dealId/comms', (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { contact_id } = req.query;

    // Verify deal exists
    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    let comms;
    if (contact_id) {
      comms = db.prepare(`
        SELECT c.*, co.name as contact_name 
        FROM communications c
        JOIN contacts co ON c.contact_id = co.id
        WHERE c.deal_id = ? AND c.contact_id = ?
        ORDER BY c.timestamp DESC
      `).all(dealId, contact_id);
    } else {
      comms = db.prepare(`
        SELECT c.*, co.name as contact_name 
        FROM communications c
        JOIN contacts co ON c.contact_id = co.id
        WHERE c.deal_id = ?
        ORDER BY c.timestamp DESC
      `).all(dealId);
    }

    // Map database names to frontend property names
    const formattedComms = comms.map(c => ({
      id: c.id,
      dealId: c.deal_id,
      stakeholderId: c.contact_id, // Map database contact_id to frontend stakeholderId
      contactName: c.contact_name,
      channel: c.channel,
      direction: c.direction,
      timestamp: c.timestamp,
      summary: c.summary,
      rawContent: c.raw_content,
      sentiment: c.sentiment,
      sentimentScore: c.sentiment_score,
      waitingOn: c.waiting_on,
      nextAction: c.next_action,
      llmAnalyzed: c.llm_analyzed === 1
    }));

    res.json(formattedComms);
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/comms - Log a new communication
router.post('/deals/:dealId/comms', (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { contactId, channel, direction, summary, rawContent, sentiment, sentimentScore, waitingOn, nextAction } = req.body;

    if (!contactId || !channel || !direction || !summary) {
      return res.status(400).json({ 
        error: { 
          message: 'contactId, channel, direction, and summary are required', 
          status: 400 
        } 
      });
    }

    // Verify contact exists
    const contact = db.prepare('SELECT id FROM contacts WHERE id = ? AND deal_id = ?').get(contactId, dealId);
    if (!contact) {
      return res.status(404).json({ error: { message: 'Contact not found in this deal', status: 404 } });
    }

    const id = `comm-${randomUUID().substring(0, 8)}`;
    const timestamp = new Date().toISOString();
    
    // Parse sentiment score
    let score = sentimentScore !== undefined ? parseFloat(sentimentScore) : 0.0;
    if (sentimentScore === undefined && sentiment) {
      if (sentiment === 'very_positive') score = 1.0;
      else if (sentiment === 'positive') score = 0.5;
      else if (sentiment === 'neutral') score = 0.0;
      else if (sentiment === 'negative') score = -0.5;
      else if (sentiment === 'very_negative') score = -1.0;
    }

    const insert = db.prepare(`
      INSERT INTO communications (
        id, deal_id, contact_id, channel, direction, timestamp, 
        summary, raw_content, sentiment, sentiment_score, 
        llm_analyzed, waiting_on, next_action, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);

    insert.run(
      id,
      dealId,
      contactId,
      channel,
      direction,
      timestamp,
      summary,
      rawContent || summary,
      sentiment || 'neutral',
      score,
      waitingOn || 'none',
      nextAction || '',
      timestamp
    );

    const commData = {
      id,
      deal_id: dealId,
      contact_id: contactId,
      channel,
      direction,
      timestamp,
      summary,
      raw_content: rawContent || summary,
      sentiment: sentiment || 'neutral',
      sentiment_score: score,
      waiting_on: waitingOn || 'none',
      next_action: nextAction || ''
    };

    // Trigger state reactor to update heat scores and dismiss alerts!
    reactToCommunication(dealId, contactId, commData);

    const newComm = db.prepare('SELECT * FROM communications WHERE id = ?').get(id);
    res.status(201).json({
      id: newComm.id,
      dealId: newComm.deal_id,
      stakeholderId: newComm.contact_id,
      channel: newComm.channel,
      direction: newComm.direction,
      timestamp: newComm.timestamp,
      summary: newComm.summary,
      rawContent: newComm.raw_content,
      sentiment: newComm.sentiment,
      sentimentScore: newComm.sentiment_score,
      waitingOn: newComm.waiting_on,
      nextAction: newComm.next_action,
      llmAnalyzed: newComm.llm_analyzed === 1
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/comms/:id/analyze - Run sentiment and action extraction using the Sentiment Agent
router.post('/comms/:id/analyze', async (req, res, next) => {
  try {
    const commId = req.params.id;

    // Fetch communication to retrieve deal_id
    const comm = db.prepare('SELECT deal_id FROM communications WHERE id = ?').get(commId);
    if (!comm) {
      return res.status(404).json({ error: { message: 'Communication event not found', status: 404 } });
    }

    const result = await runSentimentAgent(comm.deal_id, commId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
