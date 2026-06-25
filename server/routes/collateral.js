import express from 'express';
import db from '../db/database.js';
import { randomUUID } from 'crypto';
import { runCollateralAgent } from '../agents/collateral-rec.js';

const router = express.Router();

// GET /api/collateral - List all available collateral in the library
router.get('/collateral', (req, res, next) => {
  try {
    const library = db.prepare('SELECT * FROM collateral_library WHERE is_active = 1').all();
    
    // Parse JSON arrays for response
    const formatted = library.map(l => ({
      id: l.id,
      title: l.title,
      type: l.type,
      personas: JSON.parse(l.personas || '[]'),
      dealStages: JSON.parse(l.deal_stages || '[]'),
      tags: JSON.parse(l.tags || '[]'),
      summary: l.summary,
      contentUrl: l.content_url,
      publishedDate: l.published_date,
      isActive: l.is_active === 1
    }));
    
    res.json(formatted);
  } catch (err) {
    next(err);
  }
});

// GET /api/deals/:dealId/collateral/sent - List what's been sent for this deal
router.get('/deals/:dealId/collateral/sent', (req, res, next) => {
  try {
    const { dealId } = req.params;

    // Verify deal exists
    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    const sent = db.prepare(`
      SELECT dcs.*, cl.title, cl.type, co.name as contact_name
      FROM deal_collateral_sent dcs
      JOIN collateral_library cl ON dcs.collateral_id = cl.id
      JOIN contacts co ON dcs.contact_id = co.id
      WHERE dcs.deal_id = ?
      ORDER BY dcs.sent_at DESC
    `).all(dealId);

    res.json(sent);
  } catch (err) {
    next(err);
  }
});

// GET /api/deals/:dealId/collateral/unsent-fresh - Get fresh collateral (<1yr) never sent for this deal
router.get('/deals/:dealId/collateral/unsent-fresh', (req, res, next) => {
  try {
    const { dealId } = req.params;

    // Verify deal exists
    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    // Calculate date threshold for 1 year ago (Current date is simulated as 2026-05-31)
    const currentDate = new Date();
    const oneYearAgo = new Date(currentDate.setFullYear(currentDate.getFullYear() - 1));
    const oneYearAgoStr = oneYearAgo.toISOString().split('T')[0]; // Format as YYYY-MM-DD

    console.log(`Collateral Classifier: Filtering for unsent content published since ${oneYearAgoStr}`);

    const freshUnsent = db.prepare(`
      SELECT * FROM collateral_library
      WHERE is_active = 1
        AND published_date >= ?
        AND id NOT IN (
          SELECT collateral_id 
          FROM deal_collateral_sent
          WHERE deal_id = ?
        )
      ORDER BY published_date DESC
    `).all(oneYearAgoStr, dealId);

    const formatted = freshUnsent.map(l => ({
      id: l.id,
      title: l.title,
      type: l.type,
      personas: JSON.parse(l.personas || '[]'),
      dealStages: JSON.parse(l.deal_stages || '[]'),
      tags: JSON.parse(l.tags || '[]'),
      summary: l.summary,
      contentUrl: l.content_url,
      publishedDate: l.published_date,
      isActive: l.is_active === 1
    }));

    res.json(formatted);
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/collateral/recommend - AI recommendations for a contact
router.post('/deals/:dealId/collateral/recommend', async (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { contactId } = req.body;

    if (!contactId) {
      return res.status(400).json({ error: { message: 'contactId is required', status: 400 } });
    }

    const recommendations = await runCollateralAgent(dealId, contactId);
    res.json(recommendations);
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/collateral/send - Log collateral sent
router.post('/deals/:dealId/collateral/send', (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { contactId, collateralId, channel } = req.body;

    if (!contactId || !collateralId) {
      return res.status(400).json({ error: { message: 'contactId and collateralId are required', status: 400 } });
    }

    // Verify contact and collateral exist
    const contact = db.prepare('SELECT id FROM contacts WHERE id = ? AND deal_id = ?').get(contactId, dealId);
    const collateral = db.prepare('SELECT id FROM collateral_library WHERE id = ?').get(collateralId);

    if (!contact || !collateral) {
      return res.status(404).json({ error: { message: 'Contact or collateral not found', status: 404 } });
    }

    const id = `sent-${randomUUID().substring(0, 8)}`;
    const sentAt = new Date().toISOString();

    db.prepare(`
      INSERT OR REPLACE INTO deal_collateral_sent (id, deal_id, collateral_id, contact_id, sent_at, channel, response_status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending')
    `).run(id, dealId, collateralId, contactId, sentAt, channel || 'email');

    res.status(201).json({
      success: true,
      id,
      dealId,
      collateralId,
      contactId,
      sentAt,
      channel: channel || 'email'
    });
  } catch (err) {
    next(err);
  }
});

export default router;
