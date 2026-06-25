import db from '../db/database.js';
import { llmCall } from '../llm/client.js';
import { LABELLING_SYSTEM_PROMPT } from '../llm/prompts.js';
import { resolveAgentModel } from '../llm/model-router.js';

export async function runLabelAgent(dealId, contactId) {
  try {
    const contact = db.prepare('SELECT * FROM contacts WHERE id = ? AND deal_id = ?').get(contactId, dealId);
    if (!contact) {
      throw new Error(`Contact ${contactId} not found in deal ${dealId}`);
    }

    // Load recent comms for the contact
    const comms = db.prepare(`
      SELECT direction, timestamp, summary, sentiment 
      FROM communications 
      WHERE deal_id = ? AND contact_id = ? 
      ORDER BY timestamp DESC 
      LIMIT 5
    `).all(dealId, contactId);

    const commsText = comms.map(c => `[${c.timestamp}] ${c.direction}: ${c.summary} (Sentiment: ${c.sentiment})`).join('\n') || 'No communications logged.';

    const userPrompt = `
Stakeholder Profile:
Name: ${contact.name}
Title: ${contact.title}
Department: ${contact.department}
Seniority: ${contact.seniority}
Current Stance: ${contact.note}
Touchpoint Stats: Heat Score = ${contact.heat_score}/10, Inbound Ratio = ${contact.ib_ratio}%, Outbound Ratio = ${contact.ob_ratio}%, Last Touchpoint = ${contact.last_touchpoint}

Recent Communication History:
${commsText}
`;

    const rawResponse = await llmCall({
      systemPrompt: LABELLING_SYSTEM_PROMPT,
      userPrompt,
      responseFormat: 'json',
      temperature: 0.1,
      dealId,
      agentType: 'label_agent',
      model: resolveAgentModel('label_agent'),
    });

    const parsed = JSON.parse(rawResponse);
    console.log(`Label Agent: Classified ${contact.name} as archetype: ${parsed.archetype}`);

    // Update the contact's labels and status in the DB if LLM output changed them
    // Wait: should we update? Yes! Let's update `labels` in SQLite with the new list
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE contacts
      SET labels = ?, updated_at = ?
      WHERE id = ? AND deal_id = ?
    `).run(JSON.stringify(parsed.labels || []), now, contactId, dealId);

    return parsed;
  } catch (err) {
    console.error("Failed running Label Agent:", err);
    throw err;
  }
}
