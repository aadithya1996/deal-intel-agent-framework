import express from 'express';
import db from '../db/database.js';
import { randomUUID } from 'crypto';
import { getDealEvidence } from '../lib/deal-evidence.js';
import { listAgentRuns } from '../lib/deal-agent-state.js';

const router = express.Router();

// GET /api/deals - List all deals
router.get('/', (req, res, next) => {
  try {
    const deals = db.prepare('SELECT * FROM deals ORDER BY arr DESC').all();
    res.json(deals);
  } catch (err) {
    next(err);
  }
});

// GET /api/deals/:id - Get specific deal with stats (contact count, edge count, active alerts count)
router.get('/:id', (req, res, next) => {
  try {
    const dealId = req.params.id;
    const deal = db.prepare('SELECT * FROM deals WHERE id = ?').get(dealId);
    
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    // Get stats
    const contactsCount = db.prepare('SELECT COUNT(*) as count FROM contacts WHERE deal_id = ?').get(dealId).count;
    const edgesCount = db.prepare('SELECT COUNT(*) as count FROM relationship_edges WHERE deal_id = ?').get(dealId).count;
    const alertsCount = db.prepare('SELECT COUNT(*) as count FROM alerts WHERE deal_id = ? AND dismissed = 0').get(dealId).count;

    res.json({
      ...deal,
      stats: {
        contacts: contactsCount,
        edges: edgesCount,
        alerts: alertsCount
      }
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/deals/:id/agent-runs — Agent run timeline for deal view
router.get('/:id/agent-runs', (req, res, next) => {
  try {
    const dealId = req.params.id;
    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    const runs = listAgentRuns(dealId, 40);

    const checkpoints = db.prepare(`
      SELECT recommendation_id, alert_id, status, paused_at_node, created_ts, graph_lane
      FROM agent_checkpoints
      WHERE deal_id = ?
      ORDER BY created_ts DESC LIMIT 20
    `).all(dealId);

    res.json({ deal_id: dealId, runs, checkpoints });
  } catch (err) {
    next(err);
  }
});

// GET /api/deals/:id/events - Get events for a specific deal
router.get('/:id/events', (req, res, next) => {
  try {
    const dealId = req.params.id;
    const { as_of } = req.query;
    
    let sql = 'SELECT * FROM events WHERE deal_id = ? AND ingested_at IS NOT NULL';
    const params = [dealId];
    
    if (as_of) {
      sql += ' AND ts <= ?';
      params.push(as_of);
    }
    
    sql += ' ORDER BY ts DESC LIMIT 100';
    
    const events = db.prepare(sql).all(...params);
    res.json(events);
  } catch (err) {
    next(err);
  }
});

// GET /api/deals/:id/evidence - Rich deal artifacts (emails, calls, quotes) for deal workspace
router.get('/:id/evidence', (req, res, next) => {
  try {
    const dealId = req.params.id;
    const { as_of } = req.query;
    const evidence = getDealEvidence(dealId, as_of || null);
    if (!evidence) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }
    res.json(evidence);
  } catch (err) {
    next(err);
  }
});

// POST /api/deals - Create a new deal
router.post('/', (req, res, next) => {
  try {
    const { name, arr, stage, close_date, lead_source, competitors, notes } = req.body;
    
    if (!name) {
      return res.status(400).json({ error: { message: 'Deal name is required', status: 400 } });
    }

    const id = `deal-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const now = new Date().toISOString();

    const insert = db.prepare(`
      INSERT INTO deals (id, name, arr, stage, close_date, lead_source, competitors, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(id, name, arr || 0, stage || 'Discovery', close_date || '', lead_source || '', competitors || '', notes || '', now, now);
    
    const newDeal = db.prepare('SELECT * FROM deals WHERE id = ?').get(id);
    res.status(201).json(newDeal);
  } catch (err) {
    if (err.message && err.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: { message: 'Deal with this name already exists', status: 409 } });
    }
    next(err);
  }
});

// PUT /api/deals/:id - Update an existing deal
router.put('/:id', (req, res, next) => {
  try {
    const dealId = req.params.id;
    const { name, arr, stage, close_date, lead_source, competitors, notes } = req.body;

    const deal = db.prepare('SELECT * FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    const now = new Date().toISOString();
    const update = db.prepare(`
      UPDATE deals
      SET name = ?, arr = ?, stage = ?, close_date = ?, lead_source = ?, competitors = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `);

    update.run(
      name !== undefined ? name : deal.name,
      arr !== undefined ? arr : deal.arr,
      stage !== undefined ? stage : deal.stage,
      close_date !== undefined ? close_date : deal.close_date,
      lead_source !== undefined ? lead_source : deal.lead_source,
      competitors !== undefined ? competitors : deal.competitors,
      notes !== undefined ? notes : deal.notes,
      now,
      dealId
    );

    const updatedDeal = db.prepare('SELECT * FROM deals WHERE id = ?').get(dealId);
    res.json(updatedDeal);
  } catch (err) {
    next(err);
  }
});

export default router;
