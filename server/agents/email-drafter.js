import db from '../db/database.js';
import { llmCall } from '../llm/client.js';
import { EMAIL_SYSTEM_PROMPT } from '../llm/prompts.js';
import { resolveAgentModel } from '../llm/model-router.js';

/**
 * Drafts an email to a contact using the LLM.
 * 
 * @param {string} dealId 
 * @param {string} contactId 
 * @param {string} goal 
 * @param {string} tone - 'csuite' | 'casual' | 'technical' | 'formal'
 * @param {string} collateralId - (optional) ID of collateral to attach
 */
export async function runEmailDrafterAgent(dealId, contactId, goal, tone = 'casual', collateralId = null) {
  try {
    // 1. Load contact info
    const contact = db.prepare('SELECT * FROM contacts WHERE id = ? AND deal_id = ?').get(contactId, dealId);
    if (!contact) {
      throw new Error(`Contact ${contactId} not found in deal ${dealId}`);
    }

    // 2. Load recent communication history for context
    const recentComms = db.prepare(`
      SELECT direction, timestamp, summary 
      FROM communications 
      WHERE deal_id = ? AND contact_id = ? 
      ORDER BY timestamp DESC 
      LIMIT 3
    `).all(dealId, contactId);

    const commHistoryText = recentComms.length > 0
      ? recentComms.map(c => `[${c.timestamp}] ${c.direction === 'inbound' ? 'THEM' : 'US'}: ${c.summary}`).join('\n')
      : 'No previous communications logged.';

    // 3. Load collateral if provided
    let collateralText = '';
    if (collateralId) {
      const collateral = db.prepare('SELECT * FROM collateral_library WHERE id = ?').get(collateralId);
      if (collateral) {
        collateralText = `Collateral Attachment to mention:
Title: "${collateral.title}"
Type: ${collateral.type}
Summary: ${collateral.summary}
URL Link: ${collateral.content_url}`;
      }
    }

    const userPrompt = `
Compose an email to:
Name: ${contact.name}
Title: ${contact.title}
Department: ${contact.department}
Seniority: ${contact.seniority}
Current Stance: ${contact.note}

Goal of Email: ${goal}
Required Tone: ${tone}

Recent Comm History:
${commHistoryText}

${collateralText}
`;

    const rawResponse = await llmCall({
      systemPrompt: EMAIL_SYSTEM_PROMPT,
      userPrompt,
      responseFormat: 'json',
      temperature: 0.7,
      dealId,
      agentType: 'email_drafter',
      model: resolveAgentModel('email_drafter'),
    });

    const parsed = JSON.parse(rawResponse);
    return parsed;
  } catch (err) {
    console.error("Failed running Email Drafter Agent:", err);
    throw err;
  }
}
