import express from 'express';
import db from '../db/database.js';
import { runAlertEngineAgent } from '../agents/alert-engine.js';

const router = express.Router();

// GET /api/deals/:dealId/alerts - Get all active (undismissed) alerts for a deal
router.get('/deals/:dealId/alerts', (req, res, next) => {
  try {
    const { dealId } = req.params;

    // Verify deal exists
    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    const alerts = db.prepare(`
      SELECT * FROM alerts 
      WHERE deal_id = ? AND dismissed = 0
      ORDER BY created_at DESC
    `).all(dealId);

    // Format for frontend (parse suggested actions and map stakeholderId)
    const formatted = alerts.map(a => ({
      id: a.id,
      dealId: a.deal_id,
      stakeholderId: a.contact_id, // Map contact_id to stakeholderId
      type: a.type,
      severity: a.severity,
      message: a.message,
      suggestedActions: JSON.parse(a.suggested_actions || '[]'),
      dismissed: a.dismissed === 1,
      timestamp: a.created_at
    }));

    res.json(formatted);
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/alerts/generate - Trigger a full sweep using the Alert Engine agent
router.post('/deals/:dealId/alerts/generate', async (req, res, next) => {
  try {
    const { dealId } = req.params;

    // Verify deal exists
    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    const alerts = await runAlertEngineAgent(dealId);
    res.json({ success: true, alerts });
  } catch (err) {
    next(err);
  }
});

// PUT /api/alerts/:id/dismiss - Dismiss a specific alert
router.put('/alerts/:id/dismiss', (req, res, next) => {
  try {
    const alertId = req.params.id;

    // Verify alert exists
    const alert = db.prepare('SELECT id FROM alerts WHERE id = ?').get(alertId);
    if (!alert) {
      return res.status(404).json({ error: { message: 'Alert not found', status: 404 } });
    }

    db.prepare('UPDATE alerts SET dismissed = 1 WHERE id = ?').run(alertId);
    res.json({ success: true, message: 'Alert dismissed successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;
