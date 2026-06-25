import db from '../db/database.js';
import { llmCall } from '../llm/client.js';
import { ALERT_SYSTEM_PROMPT } from '../llm/prompts.js';
import { resolveAgentModel } from '../llm/model-router.js';
import { randomUUID } from 'crypto';

export async function runAlertEngineAgent(dealId) {
  try {
    // 1. Fetch contacts
    const contacts = db.prepare('SELECT * FROM contacts WHERE deal_id = ?').all(dealId);
    const contactsText = contacts.map(c => `
Contact ID: ${c.id}
Name: ${c.name}
Title: ${c.title}
Department: ${c.department}
Seniority: ${c.seniority}
Status: ${c.status}
Heat Score: ${c.heat_score}
Inbound Ratio: ${c.ib_ratio}%
Outbound Ratio: ${c.ob_ratio}%
Last Touchpoint: ${c.last_touchpoint}
Note: ${c.note}
Labels: ${c.labels}
`).join('\n');

    // 2. Fetch recent communications (last 10)
    const comms = db.prepare(`
      SELECT c.*, co.name as contact_name
      FROM communications c
      JOIN contacts co ON c.contact_id = co.id
      WHERE c.deal_id = ?
      ORDER BY c.timestamp DESC
      LIMIT 10
    `).all(dealId);
    
    const commsText = comms.map(c => `
Date: ${c.timestamp}
From/To: ${c.contact_name}
Direction: ${c.direction}
Channel: ${c.channel}
Summary: ${c.summary}
Sentiment: ${c.sentiment} (${c.sentiment_score})
Waiting On: ${c.waiting_on}
`).join('\n');

    // 3. Fetch list of collateral sent
    const sentCollateral = db.prepare(`
      SELECT cl.title, co.name as contact_name, dcs.sent_at
      FROM deal_collateral_sent dcs
      JOIN collateral_library cl ON dcs.collateral_id = cl.id
      JOIN contacts co ON dcs.contact_id = co.id
      WHERE dcs.deal_id = ?
    `).all(dealId);

    const sentText = sentCollateral.map(s => `Sent "${s.title}" to ${s.contact_name} on ${s.sent_at}`).join('\n') || 'No collateral sent yet.';

    // 4. Fetch collateral library to identify gaps
    const library = db.prepare('SELECT id, title, type, published_date FROM collateral_library WHERE is_active = 1').all();
    const libraryText = library.map(l => `[${l.id}] Title: "${l.title}" (${l.type}), Published: ${l.published_date}`).join('\n');

    // Build the user prompt
    const userPrompt = `
Analyze the following Deal CRM Data:
Deal ID: ${dealId}

Stakeholders Mapped:
${contactsText}

Recent Timeline Activity:
${commsText}

Collateral Sent to Date:
${sentText}

Full Collateral Library Available:
${libraryText}
`;

    // System prompt extension to output multiple alerts
    const extendedSystemPrompt = `
${ALERT_SYSTEM_PROMPT}

You are analyzing deal-wide risks. Produce a JSON object containing an array of alerts.
Return ONLY this JSON structure:
{
  "alerts": [
    {
      "type": "decay" | "persona_gap" | "stale" | "imbalance" | "collateral_gap",
      "severity": "critical" | "warning" | "info",
      "contactId": "contact_id_string" | null,
      "message": "Detailed explanation of the risk (e.g. 'Jane D. (CFO) is ghosting (14 days)...')",
      "suggestedActions": [
        "Action recommendation 1",
        "Action recommendation 2"
      ]
    }
  ]
}
Note: Ensure "contactId" exactly matches one of the Contact IDs listed in the user prompt (e.g. '${dealId}_cfo'), or is null if it is a general deal-wide alert.
For "collateral_gap", identify if there are recently published blogs or collateral pieces (within the last year) matching a stakeholder's department that have NOT been shared yet.
`;

    const rawResponse = await llmCall({
      systemPrompt: extendedSystemPrompt,
      userPrompt,
      responseFormat: 'json',
      temperature: 0.2,
      dealId,
      agentType: 'alert_engine',
      model: resolveAgentModel('alert_engine'),
    });

    const parsed = JSON.parse(rawResponse);
    console.log(`Alert Engine: Generated ${parsed.alerts?.length || 0} alerts for deal ${dealId}`);

    // Update database alerts inside a transaction
    const transaction = db.transaction(() => {
      // 1. Delete old undismissed alerts for this deal
      db.prepare('DELETE FROM alerts WHERE deal_id = ? AND dismissed = 0').run(dealId);

      // 2. Insert new alerts
      const insert = db.prepare(`
        INSERT INTO alerts (id, deal_id, contact_id, type, severity, message, suggested_actions, dismissed, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      `);

      const now = new Date().toISOString();
      for (const alert of parsed.alerts || []) {
        const id = `alert-${randomUUID().substring(0, 8)}`;
        
        // Double check contactId exists in the deal
        let contactId = alert.contactId;
        if (contactId) {
          const contactExists = db.prepare('SELECT id FROM contacts WHERE id = ? AND deal_id = ?').get(contactId, dealId);
          if (!contactExists) {
            contactId = null; // fallback to null if LLM returned bad ID
          }
        }

        insert.run(
          id,
          dealId,
          contactId,
          alert.type,
          alert.severity,
          alert.message,
          JSON.stringify(alert.suggestedActions || []),
          now
        );
      }
    });

    transaction();
    console.log(`Alert Engine: Successfully updated alerts in SQLite for deal ${dealId}`);
    return parsed.alerts || [];
  } catch (err) {
    console.error("Failed running Alert Engine Agent:", err);
    throw err;
  }
}
