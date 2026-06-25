import db from '../db/database.js';
import { llmCall } from '../llm/client.js';
import { SENTIMENT_SYSTEM_PROMPT } from '../llm/prompts.js';
import { resolveAgentModel } from '../llm/model-router.js';

export async function runSentimentAgent(dealId, commId) {
  try {
    // Fetch communication details
    const comm = db.prepare('SELECT * FROM communications WHERE id = ?').get(commId);
    if (!comm) {
      throw new Error(`Communication ${commId} not found`);
    }

    // Fetch contact details for context
    const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(comm.contact_id);
    const contactContext = contact 
      ? `Contact: ${contact.name} (${contact.title}, ${contact.department}, status: ${contact.status})`
      : '';

    const userPrompt = `
Account Context: ${contactContext}
Channel: ${comm.channel}
Direction: ${comm.direction}
Timestamp: ${comm.timestamp}

Communication Content:
"""
${comm.raw_content || comm.summary}
"""
`;

    const rawResponse = await llmCall({
      systemPrompt: SENTIMENT_SYSTEM_PROMPT,
      userPrompt,
      responseFormat: 'json',
      temperature: 0.1,
      dealId,
      agentType: 'sentiment',
      model: resolveAgentModel('sentiment'),
    });

    const parsed = JSON.parse(rawResponse);
    console.log(`Sentiment Agent: Analyzed comm ${commId}. Sentiment: ${parsed.sentiment} (${parsed.sentimentScore}), Waiting On: ${parsed.waitingOn}`);

    // Update communications table
    const update = db.prepare(`
      UPDATE communications
      SET sentiment = ?, sentiment_score = ?, waiting_on = ?, next_action = ?, llm_analyzed = 1
      WHERE id = ?
    `);
    
    update.run(
      parsed.sentiment,
      parsed.sentimentScore || 0.0,
      parsed.waitingOn || 'none',
      parsed.nextAction || '',
      commId
    );

    return parsed;
  } catch (err) {
    console.error("Failed running Sentiment Analyzer Agent:", err);
    throw err;
  }
}
