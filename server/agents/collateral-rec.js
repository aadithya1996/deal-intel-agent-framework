import db from '../db/database.js';
import { llmCall } from '../llm/client.js';
import { COLLATERAL_SYSTEM_PROMPT } from '../llm/prompts.js';
import { resolveAgentModel } from '../llm/model-router.js';

/**
 * Recommends collateral for a stakeholder by cross-referencing their profile,
 * the full collateral library, and what has already been sent to them.
 * 
 * @param {string} dealId 
 * @param {string} contactId 
 */
export async function runCollateralAgent(dealId, contactId) {
  try {
    // 1. Fetch contact details
    const contact = db.prepare('SELECT * FROM contacts WHERE id = ? AND deal_id = ?').get(contactId, dealId);
    if (!contact) {
      throw new Error(`Contact ${contactId} not found in deal ${dealId}`);
    }

    // 2. Fetch the deal stage
    const deal = db.prepare('SELECT stage FROM deals WHERE id = ?').get(dealId);
    const dealStage = deal ? deal.stage : 'Exploring';

    // 3. Fetch already sent collateral for this contact
    const sent = db.prepare(`
      SELECT collateral_id FROM deal_collateral_sent
      WHERE deal_id = ? AND contact_id = ?
    `).all(dealId, contactId);
    const sentIds = sent.map(s => s.collateral_id);

    // 4. Fetch the active collateral library
    const library = db.prepare('SELECT * FROM collateral_library WHERE is_active = 1').all();
    
    // Split library into already-sent and unsent
    const unsentCollaterals = library.filter(c => !sentIds.includes(c.id));
    const sentCollaterals = library.filter(c => sentIds.includes(c.id));

    const unsentText = unsentCollaterals.map(c => `
ID: ${c.id}
Title: "${c.title}"
Type: ${c.type}
Published Date: ${c.published_date}
Target Personas: ${c.personas}
Stages: ${c.deal_stages}
Tags: ${c.tags}
Summary: ${c.summary}
`).join('\n');

    const sentText = sentCollaterals.map(c => `Title: "${c.title}"`).join(', ') || 'None';

    const userPrompt = `
Stakeholder Profile:
Name: ${contact.name}
Title: ${contact.title}
Department: ${contact.department}
Seniority: ${contact.seniority}
Note: ${contact.note}
Deal Stage: ${dealStage}

Collateral ALREADY sent (DO NOT recommend these, or rank them very low with score < 20):
${sentText}

Available UNSENT Collateral Library:
${unsentText}
`;

    const rawResponse = await llmCall({
      systemPrompt: COLLATERAL_SYSTEM_PROMPT,
      userPrompt,
      responseFormat: 'json',
      temperature: 0.2,
      dealId,
      agentType: 'collateral_recommender',
      model: resolveAgentModel('collateral_recommender'),
    });

    const parsed = JSON.parse(rawResponse);
    
    // The LLM sometimes returns { collateral: [...] } or { matchedCollateral: [...] } or just [...]
    let items = [];
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (parsed && typeof parsed === 'object') {
      items = parsed.collateral || parsed.matchedCollateral || parsed.items || parsed.data || [];
    }
    
    console.log(`Collateral Agent: Suggested ${items.length} items for contact ${contact.name}`);

    // Map responses to match full collateral records
    const mapped = items.map(rec => {
      const original = library.find(item => item.id === rec.id);
      if (!original) return null;
      return {
        ...original,
        personas: JSON.parse(original.personas || '[]'),
        deal_stages: JSON.parse(original.deal_stages || '[]'),
        tags: JSON.parse(original.tags || '[]'),
        relevanceScore: rec.relevanceScore,
        introBlurb: rec.introBlurb
      };
    }).filter(Boolean);

    return mapped;
  } catch (err) {
    console.error("Failed running Collateral Recommender Agent:", err);
    throw err;
  }
}
