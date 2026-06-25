import db from '../db/database.js';
import { llmCall } from '../llm/client.js';
import { COMM_PLAN_SYSTEM_PROMPT } from '../llm/prompts.js';
import { resolveAgentModel } from '../llm/model-router.js';

export async function runCommPlannerAgent(dealId, contactId) {
  try {
    const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
    if (!contact) throw new Error(`Contact ${contactId} not found`);

    const userPrompt = `
STAKEHOLDER PROFILE:
Name: ${contact.name} (${contact.title})
Department: ${contact.department}
Engagement Status: ${contact.status}
Heat Score: ${contact.heat_score}/10
Last Touchpoint: ${contact.last_touchpoint}
Notes: ${contact.note}

Please outline a 3-4 step multi-channel communication sequence (over 10-14 days) specifically designed to address this contact's status and re-engage them or move them forward.
`;

    const rawResult = await llmCall({
      systemPrompt: COMM_PLAN_SYSTEM_PROMPT,
      userPrompt,
      responseFormat: 'json',
      temperature: 0.4,
      dealId,
      agentType: 'comm_planner',
      model: resolveAgentModel('comm_planner'),
    });

    const parsed = JSON.parse(rawResult);
    return parsed;
  } catch (error) {
    console.error("Communication Planner Agent failed, using default sequence:", error);
    return {
      steps: [
        {
          day: "Day 1",
          action: "Direct Email Outreach",
          channel: "email",
          description: "Send a personalized check-in regarding the evaluation roadmap."
        },
        {
          day: "Day 4",
          action: "LinkedIn Connection / Message",
          channel: "linkedin",
          description: "Connect on LinkedIn and send a short message highlighting a recent case study."
        },
        {
          day: "Day 8",
          action: "Internal Champion Touchpoint",
          channel: "slack",
          description: "Ask CTO Raj M. or VP Chen L. to ping them on internal Slack to bump the thread."
        }
      ]
    };
  }
}
