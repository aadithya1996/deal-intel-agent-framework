import express from 'express';
import db from '../db/database.js';
import { randomUUID } from 'crypto';
import { runLabelAgent } from '../agents/label-agent.js';
import { runCommPlannerAgent } from '../agents/comm-planner.js';

const router = express.Router();

// GET /api/deals/:dealId/contacts - List all contacts for a specific deal
router.get('/deals/:dealId/contacts', (req, res, next) => {
  try {
    const { dealId } = req.params;
    
    // Verify deal exists
    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    const contacts = db.prepare('SELECT * FROM contacts WHERE deal_id = ?').all(dealId);
    
    // Parse labels and coordinates for each contact
    const parsedContacts = contacts.map(c => ({
      ...c,
      labels: JSON.parse(c.labels || '[]'),
      heatScore: c.heat_score,
      ib: c.ib_ratio,
      ob: c.ob_ratio,
      lastTouchpoint: c.last_touchpoint,
      x: c.graph_x,
      y: c.graph_y
    }));

    res.json(parsedContacts);
  } catch (err) {
    next(err);
  }
});

// POST /api/deals/:dealId/contacts - Add contact to a deal
router.post('/deals/:dealId/contacts', (req, res, next) => {
  try {
    const { dealId } = req.params;
    const { name, title, email, department, seniority, status, heatScore, ib, ob, lastTouchpoint, note, labels, x, y } = req.body;

    if (!name) {
      return res.status(400).json({ error: { message: 'Contact name is required', status: 400 } });
    }

    const deal = db.prepare('SELECT id FROM deals WHERE id = ?').get(dealId);
    if (!deal) {
      return res.status(404).json({ error: { message: 'Deal not found', status: 404 } });
    }

    const id = `${dealId}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}_${randomUUID().substring(0, 4)}`;
    const now = new Date().toISOString();

    const insert = db.prepare(`
      INSERT INTO contacts (
        id, deal_id, name, title, email, department, seniority, status, 
        heat_score, ib_ratio, ob_ratio, last_touchpoint, note, labels, 
        graph_x, graph_y, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
      id,
      dealId,
      name,
      title || '',
      email || '',
      department || '',
      seniority || 'IC',
      status || 'unengaged',
      heatScore !== undefined ? heatScore : 0.0,
      ib !== undefined ? ib : 0,
      ob !== undefined ? ob : 0,
      lastTouchpoint || 'Never',
      note || '',
      JSON.stringify(labels || []),
      x !== undefined ? x : Math.floor(Math.random() * 300) + 100,
      y !== undefined ? y : Math.floor(Math.random() * 300) + 100,
      now,
      now
    );

    const newContact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
    res.status(201).json({
      ...newContact,
      labels: JSON.parse(newContact.labels || '[]'),
      heatScore: newContact.heat_score,
      ib: newContact.ib_ratio,
      ob: newContact.ob_ratio,
      lastTouchpoint: newContact.last_touchpoint,
      x: newContact.graph_x,
      y: newContact.graph_y
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/contacts/:id - Update contact attributes
router.put('/contacts/:id', (req, res, next) => {
  try {
    const contactId = req.params.id;
    const { name, title, email, department, seniority, status, heatScore, ib, ob, lastTouchpoint, note, labels, x, y } = req.body;

    const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
    if (!contact) {
      return res.status(404).json({ error: { message: 'Contact not found', status: 404 } });
    }

    const now = new Date().toISOString();
    const update = db.prepare(`
      UPDATE contacts
      SET name = ?, title = ?, email = ?, department = ?, seniority = ?, status = ?, 
          heat_score = ?, ib_ratio = ?, ob_ratio = ?, last_touchpoint = ?, note = ?, 
          labels = ?, graph_x = ?, graph_y = ?, updated_at = ?
      WHERE id = ?
    `);

    update.run(
      name !== undefined ? name : contact.name,
      title !== undefined ? title : contact.title,
      email !== undefined ? email : contact.email,
      department !== undefined ? department : contact.department,
      seniority !== undefined ? seniority : contact.seniority,
      status !== undefined ? status : contact.status,
      heatScore !== undefined ? heatScore : contact.heat_score,
      ib !== undefined ? ib : contact.ib_ratio,
      ob !== undefined ? ob : contact.ob_ratio,
      lastTouchpoint !== undefined ? lastTouchpoint : contact.last_touchpoint,
      note !== undefined ? note : contact.note,
      labels !== undefined ? JSON.stringify(labels) : contact.labels,
      x !== undefined ? x : contact.graph_x,
      y !== undefined ? y : contact.graph_y,
      now,
      contactId
    );

    const updatedContact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
    res.json({
      ...updatedContact,
      labels: JSON.parse(updatedContact.labels || '[]'),
      heatScore: updatedContact.heat_score,
      ib: updatedContact.ib_ratio,
      ob: updatedContact.ob_ratio,
      lastTouchpoint: updatedContact.last_touchpoint,
      x: updatedContact.graph_x,
      y: updatedContact.graph_y
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/contacts/:id - Delete a contact
router.delete('/contacts/:id', (req, res, next) => {
  try {
    const contactId = req.params.id;
    
    const contact = db.prepare('SELECT id FROM contacts WHERE id = ?').get(contactId);
    if (!contact) {
      return res.status(404).json({ error: { message: 'Contact not found', status: 404 } });
    }

    db.prepare('DELETE FROM contacts WHERE id = ?').run(contactId);
    res.json({ message: 'Contact deleted successfully' });
  } catch (err) {
    next(err);
  }
});

// POST /api/contacts/:id/label - Analyze and label a contact using the Label Agent
router.post('/contacts/:id/label', async (req, res, next) => {
  try {
    const contactId = req.params.id;

    // Fetch contact to retrieve deal_id
    const contact = db.prepare('SELECT deal_id FROM contacts WHERE id = ?').get(contactId);
    if (!contact) {
      return res.status(404).json({ error: { message: 'Contact not found', status: 404 } });
    }

    const result = await runLabelAgent(contact.deal_id, contactId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/contacts/:id/sequence - Generate communication sequence using the Comm Planner Agent
router.post('/contacts/:id/sequence', async (req, res, next) => {
  try {
    const contactId = req.params.id;

    // Fetch contact to retrieve deal_id
    const contact = db.prepare('SELECT deal_id FROM contacts WHERE id = ?').get(contactId);
    if (!contact) {
      return res.status(404).json({ error: { message: 'Contact not found', status: 404 } });
    }

    const result = await runCommPlannerAgent(contact.deal_id, contactId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
