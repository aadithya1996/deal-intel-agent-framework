import express from 'express';
import db from '../db/database.js';
import { randomUUID } from 'crypto';
import { runGraphBuilderAgent } from '../agents/graph-builder.js';

const router = express.Router();

// GET /api/deals/:dealId/graph - Get full graph payload (nodes and links)
router.get('/deals/:dealId/graph', (req, res, next) => {
  try {
    const { dealId } = req.params;

    // Verify deal exists
    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    // 1. Fetch contacts (nodes)
    const contacts = db.prepare('SELECT * FROM contacts WHERE deal_id = ?').all(dealId);
    const nodes = contacts.map(c => ({
      id: c.id,
      dealId: c.deal_id,
      name: c.name,
      title: c.title,
      email: c.email,
      department: c.department,
      seniority: c.seniority,
      status: c.status,
      heatScore: c.heat_score,
      ib: c.ib_ratio,
      ob: c.ob_ratio,
      lastTouchpoint: c.last_touchpoint,
      note: c.note,
      labels: JSON.parse(c.labels || '[]'),
      x: c.graph_x,
      y: c.graph_y,
      created_at: c.created_at,
      updated_at: c.updated_at
    }));

    // 2. Fetch edges (links)
    const edges = db.prepare('SELECT * FROM relationship_edges WHERE deal_id = ?').all(dealId);
    const links = edges.map(e => ({
      id: e.id,
      dealId: e.deal_id,
      source: e.source_contact_id,
      target: e.target_contact_id,
      type: e.type,
      strength: e.strength,
      dashed: e.is_dashed === 1,
      color: e.color,
      llm_generated: e.llm_generated === 1,
      created_at: e.created_at,
      updated_at: e.updated_at
    }));

    res.json({ nodes, links });
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/edges - Manually add a relationship edge
router.post('/deals/:dealId/edges', (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { source, target, type, strength, dashed, color } = req.body;

    if (!source || !target) {
      return res.status(400).json({ error: { message: 'source and target contact IDs are required', status: 400 } });
    }

    // Verify contacts exist and belong to the deal
    const verifySource = db.prepare('SELECT id FROM contacts WHERE id = ? AND deal_id = ?').get(source, dealId);
    const verifyTarget = db.prepare('SELECT id FROM contacts WHERE id = ? AND deal_id = ?').get(target, dealId);

    if (!verifySource || !verifyTarget) {
      return res.status(400).json({ error: { message: 'Source or target contact not found in this deal', status: 400 } });
    }

    const id = `${dealId}_${source.split('_').pop()}_${target.split('_').pop()}`;
    const now = new Date().toISOString();
    const isDashed = dashed ? 1 : 0;
    const edgeColor = color || 'var(--color-border-primary)';

    const insert = db.prepare(`
      INSERT OR REPLACE INTO relationship_edges (id, deal_id, source_contact_id, target_contact_id, type, strength, is_dashed, color, llm_generated, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);

    insert.run(id, dealId, source, target, type || 'formal', strength || 2, isDashed, edgeColor, now, now);

    const newEdge = db.prepare('SELECT * FROM relationship_edges WHERE id = ?').get(id);
    res.status(201).json({
      id: newEdge.id,
      dealId: newEdge.deal_id,
      source: newEdge.source_contact_id,
      target: newEdge.target_contact_id,
      type: newEdge.type,
      strength: newEdge.strength,
      dashed: newEdge.is_dashed === 1,
      color: newEdge.color,
      llm_generated: newEdge.llm_generated === 1
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/edges/:id - Update an edge
router.put('/edges/:id', (req, res, next) => {
  try {
    const edgeId = req.params.id;
    const { type, strength, dashed, color } = req.body;

    const edge = db.prepare('SELECT * FROM relationship_edges WHERE id = ?').get(edgeId);
    if (!edge) {
      return res.status(404).json({ error: { message: 'Edge not found', status: 404 } });
    }

    const now = new Date().toISOString();
    const isDashed = dashed !== undefined ? (dashed ? 1 : 0) : edge.is_dashed;

    const update = db.prepare(`
      UPDATE relationship_edges
      SET type = ?, strength = ?, is_dashed = ?, color = ?, updated_at = ?
      WHERE id = ?
    `);

    update.run(
      type !== undefined ? type : edge.type,
      strength !== undefined ? strength : edge.strength,
      isDashed,
      color !== undefined ? color : edge.color,
      now,
      edgeId
    );

    const updatedEdge = db.prepare('SELECT * FROM relationship_edges WHERE id = ?').get(edgeId);
    res.json({
      id: updatedEdge.id,
      dealId: updatedEdge.deal_id,
      source: updatedEdge.source_contact_id,
      target: updatedEdge.target_contact_id,
      type: updatedEdge.type,
      strength: updatedEdge.strength,
      dashed: updatedEdge.is_dashed === 1,
      color: updatedEdge.color,
      llm_generated: updatedEdge.llm_generated === 1
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/graph/generate - Parse raw notes/transcripts and update graph nodes/edges
router.post('/deals/:dealId/graph/generate', async (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { rawNotes } = req.body;

    if (!rawNotes) {
      return res.status(400).json({ error: { message: 'rawNotes are required in the body', status: 400 } });
    }

    const result = await runGraphBuilderAgent(dealId, rawNotes);
    res.json({ success: true, graph: result });
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/ingest - Ingest raw notes/emails for background processing
router.post('/deals/:dealId/ingest', (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { rawNotes, contactId, channel, direction } = req.body;

    if (!rawNotes) {
      return res.status(400).json({ error: { message: 'rawNotes are required in the body', status: 400 } });
    }

    // Default contact if none provided
    let cid = contactId;
    if (!cid) {
      // Find a default contact for the deal (e.g. the first one) to satisfy foreign key constraints
      const defaultContact = db.prepare('SELECT id FROM contacts WHERE deal_id = ? LIMIT 1').get(dealId);
      if (!defaultContact) {
        return res.status(400).json({ error: { message: 'No contacts found for this deal to assign communication to.', status: 400 } });
      }
      cid = defaultContact.id;
    }

    const id = `comm-${randomUUID()}`;
    const now = new Date().toISOString();

    const insert = db.prepare(`
      INSERT INTO communications (id, deal_id, contact_id, channel, direction, timestamp, summary, raw_content, llm_analyzed, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `);

    insert.run(
      id, 
      dealId, 
      cid, 
      channel || 'email', 
      direction || 'inbound', 
      now, 
      null, 
      rawNotes, 
      now
    );

    // Return 202 Accepted immediately so client is not blocked
    res.status(202).json({ success: true, message: 'Data accepted for background processing.', id });
  } catch (err) {
    next(err);
  }
});

import { runSeed } from '../db/seed.js';

// POST /api/reset - Reset the database to initial demo state
router.post('/reset', (req, res, next) => {
  try {
    runSeed();
    res.json({ success: true, message: 'Database reset successfully.' });
  } catch (err) {
    next(err);
  }
});

export default router;
