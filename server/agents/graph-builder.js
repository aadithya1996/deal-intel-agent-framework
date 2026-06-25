import db from '../db/database.js';
import { llmCall } from '../llm/client.js';
import { resolveAgentModel } from '../llm/model-router.js';
import { randomUUID } from 'crypto';

const SYSTEM_PROMPT = `
You are an expert Enterprise Sales Intelligence Agent. Your goal is to analyze raw CRM notes, meeting transcripts, and email logs for a specific account and output a precise Stakeholder Relationship Graph.

You must identify two things:
1. STAKEHOLDERS (Nodes): People involved in the deal.
2. RELATIONSHIPS (Edges): How these people are connected.

Rules for Relationships:
- "reporting": Direct manager/report relationships (e.g., VP of Eng reports to CTO).
- "formal": Contractual or departmental authority (e.g., CFO formally gates Procurement).
- "informal": Cross-departmental influence, advisory roles, or backdoor channels (e.g., VP Eng pings InfoSec directly, or CTO asks an IC Engineer for advice). THESE ARE YOUR DOTTED LINES.

Rules for Stakeholders:
- Categorize 'seniority' strictly as: "C-suite", "VP", "Director", or "IC".
- Categorize 'status' strictly as: "champion", "neutral", "at-risk", "ghosting", or "unengaged".
- Synthesize a short 'note' summarizing their current deal stance based on the logs.

Output your analysis strictly adhering to the provided JSON schema. Ensure x and y coordinates are logically assigned between x(50-500) and y(50-400) where y matches seniority (C-suite=70, VP=190, Director=300, IC=395) and x matches status (unengaged=50 to champion=500).

Expected JSON Structure:
{
  "stakeholders": [
    {
      "id": "unique_lowercase_id",
      "name": "Full Name",
      "title": "Job Title",
      "department": "Department Name",
      "seniority": "C-suite|VP|Director|IC",
      "status": "champion|neutral|at-risk|ghosting|unengaged",
      "note": "Short summary",
      "x": number,
      "y": number
    }
  ],
  "relationships": [
    {
      "source": "id1",
      "target": "id2",
      "type": "reporting|formal|informal",
      "strength": number,
      "dashed": boolean
    }
  ]
}
`;

export async function runGraphBuilderAgent(dealId, rawNotes) {
  try {
    const rawResponse = await llmCall({
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: `Raw CRM Notes and Comms for deal "${dealId}":\n\n${rawNotes}`,
      responseFormat: 'json',
      temperature: 0.1,
      dealId,
      agentType: 'graph_builder',
      model: resolveAgentModel('graph_builder'),
    });

    const parsed = JSON.parse(rawResponse);
    console.log(`Graph Builder Agent: Successfully extracted ${parsed.stakeholders?.length || 0} stakeholders and ${parsed.relationships?.length || 0} relationships.`);

    // Database transaction to apply changes safely
    const transaction = db.transaction(() => {
      const now = new Date().toISOString();
      const contactIdMap = new Map();

      // 1. Process Stakeholders (Upsert)
      for (const s of parsed.stakeholders || []) {
        const generatedId = `${dealId}_${s.id}`;
        contactIdMap.set(s.id, generatedId);

        // Check if contact already exists
        const existing = db.prepare('SELECT id, heat_score, ib_ratio, ob_ratio, email, last_touchpoint FROM contacts WHERE id = ?').get(generatedId);
        
        let heatScore = existing ? existing.heat_score : 5.0;
        if (!existing) {
          // Set heat score based on status
          if (s.status === 'champion') heatScore = 8.5;
          else if (s.status === 'neutral') heatScore = 5.0;
          else if (s.status === 'at-risk') heatScore = 3.0;
          else if (s.status === 'ghosting') heatScore = 1.0;
          else if (s.status === 'unengaged') heatScore = 0.0;
        }

        const email = existing ? existing.email : `${s.name.replace(/\s+/g, '.').toLowerCase()}@nexus-client.com`;
        const lastTouchpoint = existing ? existing.last_touchpoint : 'Never';
        const labels = JSON.stringify(s.labels || [s.status, s.seniority]);

        db.prepare(`
          INSERT INTO contacts (
            id, deal_id, name, title, email, department, seniority, status, 
            heat_score, ib_ratio, ob_ratio, last_touchpoint, note, labels, 
            graph_x, graph_y, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            title = excluded.title,
            department = excluded.department,
            seniority = excluded.seniority,
            status = excluded.status,
            note = excluded.note,
            labels = excluded.labels,
            graph_x = excluded.graph_x,
            graph_y = excluded.graph_y,
            updated_at = excluded.updated_at
        `).run(
          generatedId,
          dealId,
          s.name,
          s.title,
          email,
          s.department,
          s.seniority,
          s.status,
          heatScore,
          existing ? existing.ib_ratio : 0,
          existing ? existing.ob_ratio : 100,
          lastTouchpoint,
          s.note,
          labels,
          s.x,
          s.y,
          now,
          now
        );
      }

      // 2. Process Relationships (Wipe and rebuild edges for this deal)
      db.prepare('DELETE FROM relationship_edges WHERE deal_id = ?').run(dealId);

      const insertEdge = db.prepare(`
        INSERT INTO relationship_edges (id, deal_id, source_contact_id, target_contact_id, type, strength, is_dashed, color, llm_generated, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `);

      for (const r of parsed.relationships || []) {
        const sourceContactId = contactIdMap.get(r.source);
        const targetContactId = contactIdMap.get(r.target);

        if (sourceContactId && targetContactId) {
          const edgeId = `${dealId}_${r.source}_${r.target}`;
          const isDashed = r.dashed ? 1 : 0;
          let color = 'var(--color-border-primary)';
          if (r.type === 'reporting') color = 'var(--color-border-primary)';
          else if (sStatusOf(parsed.stakeholders, r.source) === 'ghosting' || sStatusOf(parsed.stakeholders, r.target) === 'ghosting') {
            color = 'var(--color-border-danger)';
          }

          insertEdge.run(
            edgeId,
            dealId,
            sourceContactId,
            targetContactId,
            r.type,
            r.strength || 2,
            isDashed,
            color,
            now,
            now
          );
        }
      }
    });

    transaction();
    console.log(`Graph Builder Agent: Successfully committed graph modifications to SQLite for deal ${dealId}`);
    return parsed;
  } catch (err) {
    console.error("Failed to build graph in backend:", err);
    throw err;
  }
}

// Helper to find a stakeholder's status
function sStatusOf(stakeholders, id) {
  const found = stakeholders.find(s => s.id === id);
  return found ? found.status : 'neutral';
}
