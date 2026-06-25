import db from '../db/database.js';
import crypto from 'crypto';
import { randomUUID } from 'crypto';
import { estimateTokenCostUsd } from './model-router.js';

export async function llmCall({ 
  systemPrompt, 
  userPrompt, 
  responseFormat = 'text', 
  temperature = 0.7,
  dealId = null,
  agentType = 'unknown',
  model = null,
}) {
  const apiKey = process.env.VITE_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  const isSimulated = !apiKey || apiKey === 'your_openai_api_key_here' || apiKey.length < 30;
  const realCall = !isSimulated;

  // Create prompt hash for caching
  const promptHash = crypto.createHash('sha256').update(systemPrompt + "||" + userPrompt).digest('hex');

  // Check SQLite cache (llm_audit_log)
  const cachedRow = db.prepare(`
    SELECT response_text, model, input_tokens, output_tokens, cost_usd 
    FROM llm_audit_log 
    WHERE prompt_hash = ? AND response_text IS NOT NULL 
    ORDER BY created_at DESC LIMIT 1
  `).get(promptHash);

  const now = new Date().toISOString();

  if (cachedRow) {
    console.log(`LLM Cache Hit for agent: ${agentType} (hash: ${promptHash.substring(0, 8)})`);
    
    // Log the hit to audit log
    const hitId = `audit-${randomUUID().substring(0, 8)}`;
    db.prepare(`
      INSERT INTO llm_audit_log (id, deal_id, agent_type, prompt_hash, model, input_tokens, output_tokens, cached, cost_usd, response_text, created_at)
      VALUES (?, ?, ?, ?, ?, 0, 0, 1, 0.0, ?, ?)
    `).run(hitId, dealId, agentType, promptHash, cachedRow.model, cachedRow.response_text, now);

    return cachedRow.response_text;
  }

  console.log(`LLM Cache Miss. Invoking LLM (Real API Call: ${realCall}) for agent: ${agentType}`);

  let responseText = '';
  let modelName = model || 'gpt-4o-mini';
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0.0;

  if (!realCall) {
    // Wait to simulate network latency
    await new Promise(resolve => setTimeout(resolve, 800));
    responseText = getMockLlmResponse(userPrompt, systemPrompt);
    
    // Estimate tokens
    inputTokens = Math.round((systemPrompt.length + userPrompt.length) / 4);
    outputTokens = Math.round(responseText.length / 4);
    costUsd = 0.00; // Free mock
  } else {
    try {
      const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      };

      const body = {
        model: modelName,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: temperature
      };

      if (responseFormat === 'json') {
        body.response_format = { type: 'json_object' };
      }

      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`OpenAI API returned status ${response.status}: ${errText}`);
      }

      const data = await response.json();
      responseText = data.choices[0].message.content;
      modelName = data.model || 'gpt-4o-mini';
      inputTokens = data.usage?.prompt_tokens || Math.round((systemPrompt.length + userPrompt.length) / 4);
      outputTokens = data.usage?.completion_tokens || Math.round(responseText.length / 4);
      
      costUsd = estimateTokenCostUsd(modelName, inputTokens, outputTokens);
    } catch (error) {
      console.error("OpenAI API call failed, falling back to mock simulator:", error);
      // Graceful fallback to mock response
      responseText = getMockLlmResponse(userPrompt, systemPrompt);
      inputTokens = Math.round((systemPrompt.length + userPrompt.length) / 4);
      outputTokens = Math.round(responseText.length / 4);
      costUsd = 0.00;
    }
  }

  // Save response to cache/audit log
  const auditId = `audit-${randomUUID().substring(0, 8)}`;
  db.prepare(`
    INSERT INTO llm_audit_log (id, deal_id, agent_type, prompt_hash, model, input_tokens, output_tokens, cached, cost_usd, response_text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(auditId, dealId, agentType, promptHash, modelName, inputTokens, outputTokens, costUsd, responseText, now);

  return responseText;
}

export function isOpenAiKeySet() {
  const apiKey = process.env.VITE_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  return !!apiKey && apiKey !== 'your_openai_api_key_here' && apiKey.length > 20;
}

// Sophisticated local mock engine
function getMockLlmResponse(userPrompt, systemPrompt) {
  const lowerPrompt = userPrompt.toLowerCase();
  const lowerSystem = systemPrompt.toLowerCase();
  
  // 1. Email Composition Simulation
  if (lowerSystem.includes("email") || lowerPrompt.includes("email") || lowerPrompt.includes("composer")) {
    return generateMockEmail(userPrompt);
  }

  // 2. Alert Generation / Analysis Simulation
  if (lowerSystem.includes("alert") || lowerPrompt.includes("alert") || lowerPrompt.includes("risk")) {
    return generateMockAnalysis(userPrompt);
  }

  // 3. Dynamic Labelling / Classification Simulation
  if (lowerSystem.includes("label") || lowerPrompt.includes("classify") || lowerPrompt.includes("tag")) {
    return generateMockLabels(userPrompt);
  }

  // 4. Outreach Timeline Planner Simulation
  if (lowerSystem.includes("sequence") || lowerPrompt.includes("timeline") || lowerPrompt.includes("schedule")) {
    return generateMockTimeline(userPrompt);
  }

  // 5. Collateral Recommendation Simulation
  if (lowerSystem.includes("collateral") || lowerPrompt.includes("collateral") || lowerPrompt.includes("recommend")) {
    return generateMockCollateral(userPrompt);
  }

  // 6. Dynamic Graph Construction Simulation
  if (lowerSystem.includes("stakeholders") || lowerSystem.includes("graph") || lowerPrompt.includes("notes") || lowerPrompt.includes("meeting notes")) {
    return generateMockGraph(userPrompt);
  }

  // 7. Sentiment & Action Item Analyzer (NEW)
  if (lowerSystem.includes("sentiment") || lowerPrompt.includes("sentiment") || lowerPrompt.includes("transcript")) {
    return generateMockSentiment(userPrompt);
  }

  // Fallback default response
  return JSON.stringify({
    status: "success",
    analysis: "Completed analysis of opportunity stakeholders. All communication indicators represent standard baseline parameters.",
    suggestedActions: ["Schedule routine check-in in 14 days."]
  });
}

function generateMockEmail(prompt) {
  const lower = prompt.toLowerCase();
  
  let target = "Sarah K.";
  if (lower.includes("cto") || lower.includes("raj")) target = "Raj M.";
  else if (lower.includes("priya") || lower.includes("sec") || lower.includes("security")) target = "Priya R.";
  else if (lower.includes("ana") || lower.includes("legal")) target = "Ana T.";
  
  let subject = "";
  let body = "";
  
  if (lower.includes("reengage") || lower.includes("re-engage")) {
    if (target === "Sarah K.") {
      subject = "Acme Corp / Nexus Tool Consolidation & Business Case Review";
      body = `Hi Sarah,\n\nI hope you're having a productive week.\n\nI'm writing to follow up on the pricing proposal and Tool Consolidation spreadsheet I shared last week. I wanted to see if you had any preliminary feedback on the projected $180,000 in software savings we outlined.\n\nI understand you are currently in the middle of quarterly budget updates. If helpful, I can hop on a brief 10-minute call to adjust the headcount deployment models to better align with your financial goals for the upcoming half.\n\nWould you have any availability this Thursday or Friday afternoon for a quick touchpoint?\n\nBest regards,\n\nJohn Doe\nEnterprise Account Executive`;
    } else if (target === "Priya R.") {
      subject = "Acme Corp / Nexus Security Questionnaire & Integration Architecture";
      body = `Hi Priya,\n\nI wanted to check in on the pending security evaluation for Nexus. I know security reviews are incredibly detailed, and your team is managing multiple concurrent vendor evaluations.\n\nWe recently compiled a Security Framework Package that addresses common inquiries around our end-to-end data encryption and Docker sandbox isolation models. I've linked it below for your review.\n\nIf you have any open questions regarding our SOC2 Type II compliance reports or the integration architecture, we would be happy to host a quick Q&A session with our lead security engineer.\n\nLet me know if that would be helpful as you work through the evaluation.\n\nWarmly,\n\nJohn Doe\nEnterprise Account Executive`;
    } else {
      subject = "Nexus / Acme Corp Partnership Discussion";
      body = `Hi ${target},\n\nI hope you're well.\n\nFollowing up on our initial introduction last month, I wanted to see how your evaluations are progressing. We've seen significant traction in other business units and would love to align on next steps for your team.\n\nDo you have 10 minutes to sync sometime next week?\n\nBest,\n\nJohn Doe`;
    }
  } else if (lower.includes("intro") || lower.includes("introduction")) {
    subject = "Introduction: Connecting Finance and Technical Eval Teams";
    body = `Hi Raj,\n\nThanks for your feedback on yesterday's roadmap call. It's great to see your engineers getting so much value out of the Nexus sandboxes.\n\nAs we prepare the final technical evaluation documentation, I want to make sure we align closely with Sarah's team on the budgeting side. \n\nWould you be open to introducing us to Sarah or one of her directors? A warm email introduction from you would go a long way in helping us coordinate the pricing review efficiently.\n\nReally appreciate your support on this deal.\n\nBest,\n\nJohn Doe\nEnterprise Account Executive`;
  } else if (lower.includes("share") || lower.includes("collateral")) {
    if (target === "Sarah K.") {
      subject = "Case Study: Tool Consolidation & TCO Matrix for Acme Corp";
      body = `Hi Sarah,\n\nI thought you might find this case study relevant to our discussion regarding tool consolidation. \n\nIt outlines how a global operations firm consolidated 4 separate telemetry tools into our unified platform, reducing direct license costs by 42% while improving developer delivery velocity.\n\nI've also attached an interactive TCO calculator configured with Acme Corp's projected user metrics so you can model your own cost savings.\n\nLet me know if you would like to run through the calculation models together.\n\nBest,\n\nJohn Doe\nEnterprise Account Executive`;
    } else if (target === "Priya R.") {
      subject = "Nexus Security Briefing: SOC2 Compliance & Data Residency";
      body = `Hi Priya,\n\nTo assist with your active security review, I've compiled our latest SOC 2 Type II compliance report along with our Data Residency policy framework.\n\nThese documents outline our policy parameters, network isolation, and encryption standard guidelines.\n\nI hope this helps speed up the InfoSec review phase. Let me know if there's anything else you require.\n\nRegards,\n\nJohn Doe\nEnterprise Account Executive`;
    } else {
      subject = "Relevant Case Study / Nexus Platform";
      body = `Hi ${target},\n\nSharing a quick reference document that might be helpful as you evaluate Nexus. It highlights similar deployment success models in your industry.\n\nLet me know if you find it relevant.\n\nBest,\n\nJohn Doe`;
    }
  } else {
    // general follow-up
    subject = "Nexus / Acme Corp: Follow-up & Next Steps";
    body = `Hi ${target},\n\nThank you for taking the time to connect. I wanted to summarize the key action items we aligned on:\n\n1. Nexus to share SOC2 compliance report.\n2. Acme Corp to distribute MSA review among legal team.\n\nWe look forward to syncing again next week to keep the evaluation on track.\n\nBest,\n\nJohn Doe\nEnterprise Account Executive`;
  }

  return JSON.stringify({ subject, body });
}

function generateMockCollateral(prompt) {
  const lower = prompt.toLowerCase();
  
  if (lower.includes("sarah") || lower.includes("finance")) {
    return JSON.stringify([
      { id: "col-1", title: "Financial Services ROI & Cost Optimization Case Study", relevanceScore: 95, introBlurb: "I thought you might find this ROI case study highly relevant to your ongoing budget evaluation." },
      { id: "col-5", title: "Total Cost of Ownership (TCO) Calculator & Savings Matrix", relevanceScore: 88, introBlurb: "Here is the interactive TCO Calculator so you can plug in your own numbers to project the exact savings." }
    ]);
  } else if (lower.includes("priya") || lower.includes("sec") || lower.includes("infosec")) {
    return JSON.stringify([
      { id: "col-2", title: "SOC 2 Type II Compliance & Security Framework Guide", relevanceScore: 98, introBlurb: "To help unblock the security review, I've attached our SOC2 Type II compliance report." },
      { id: "col-3", title: "Enterprise Multi-Region Deployment Architectural Reference", relevanceScore: 75, introBlurb: "I also included our Enterprise Architecture whitepaper which outlines our network isolation parameters." }
    ]);
  } else if (lower.includes("ana") || lower.includes("lisa") || lower.includes("legal")) {
    return JSON.stringify([
      { id: "col-4", title: "Standard Enterprise Master Service Agreement (MSA) Template", relevanceScore: 100, introBlurb: "To speed up your review queue, here is our standard pre-approved MSA and SLA template." }
    ]);
  } else {
    return JSON.stringify([
      { id: "col-3", title: "Enterprise Multi-Region Deployment Architectural Reference", relevanceScore: 85, introBlurb: "Here is our standard Enterprise architecture guide that might be useful for your evaluation." }
    ]);
  }
}

function generateMockAnalysis(prompt) {
  const lower = prompt.toLowerCase();
  
  if (lower.includes("cfo") || lower.includes("sarah")) {
    return JSON.stringify({
      analysis: "CFO Sarah K. is in a warming state but presents high risk due to low inbound email responses. Her sentiment indicates strong concern over the software budget. We require a direct alignment call or an internal nudge.",
      suggestedActions: [
        "Ask CTO Raj M. to advocate for the economic benefits of tool consolidation in his next sync with Sarah.",
        "Share the Total Cost of Ownership (TCO) calculator to address pricing anxiety directly."
      ]
    });
  } else if (lower.includes("sec") || lower.includes("priya")) {
    return JSON.stringify({
      analysis: "InfoSec Priya R. is in a critical ghosting state. Standard email follow-ups are being ignored. The security questionnaire has been open for 12 days. This represents a critical blocker risk for the Q3 target.",
      suggestedActions: [
        "Leverage VP of Engineering Chen L. to ping Priya on internal Slack, asking if she needs support with the questionnaire.",
        "Draft a high-priority email offering an engineering-to-engineering security alignment call."
      ]
    });
  } else if (lower.includes("legal") || lower.includes("ana")) {
    return JSON.stringify({
      analysis: "Legal Counsel Ana T. is completely unengaged. No redlines have been returned in 18 days. This is standard for legal queues but needs to be proactively prioritized to avoid quarter-end contract rush.",
      suggestedActions: [
        "Send the pre-approved standard Master Service Agreement (MSA) template to simplify the review cycle.",
        "Request an internal champion to highlight the business urgency to the legal department."
      ]
    });
  }
  
  return JSON.stringify({
    analysis: "Stakeholder shows normal engagement levels. Maintain current weekly contact cadence.",
    suggestedActions: ["Log next interaction in CRM after the weekly sync."]
  });
}

function generateMockLabels(prompt) {
  return JSON.stringify({
    labels: ["Technical Champion", "Influencer", "Active"],
    archetype: "Champion",
    riskLevel: "Low",
    confidence: 0.92,
    reasoning: "Frequent inbound messages, high engagement velocity, and proactive roadmap alignment support champion status."
  });
}

function generateMockTimeline(prompt) {
  const lower = prompt.toLowerCase();
  let name = "Priya R.";
  if (lower.includes("sarah") || lower.includes("cfo")) name = "Sarah K.";
  else if (lower.includes("ana") || lower.includes("legal")) name = "Ana T.";

  const steps = [
    {
      day: "Day 1",
      action: "Send Personalised Resource Pack",
      channel: "email",
      description: `Outbound email to ${name} attaching the matched security guides / ROI calculators with personalized context.`
    },
    {
      day: "Day 3",
      action: "Internal Champion Nudge",
      channel: "slack",
      description: "Ask CTO Raj M. or VP Chen L. to drop an internal message flagging the pending document."
    },
    {
      day: "Day 6",
      action: "LinkedIn Professional Connection",
      channel: "linkedin",
      description: `Send LinkedIn request to ${name} with a brief note referencing the Acme Corp evaluation project.`
    },
    {
      day: "Day 9",
      action: "Direct Follow-up / Check-in Call",
      channel: "call",
      description: "Short 5-minute phone call to address any quick questions or bottlenecks directly."
    }
  ];

  return JSON.stringify({ steps });
}

function generateMockGraph(prompt) {
  const lower = prompt.toLowerCase();

  if (lower.includes('cloudsync')) {
    return JSON.stringify({
      stakeholders: [
        { id: "cfo", name: "Sarah J.", title: "CFO", department: "Finance", seniority: "C-suite", status: "neutral", heatScore: 4.5, note: "Economic buyer. Active sponsor but waiting on legal review to execute contract.", x: 250, y: 70 },
        { id: "proc", name: "Tom R.", title: "Dir Procurement", department: "Procurement", seniority: "Director", status: "champion", heatScore: 7.5, note: "Excited to get contract signed. Ready, just waiting on Lisa M's legal review.", x: 250, y: 300 },
        { id: "legal", name: "Lisa M.", title: "Legal Counsel", department: "Legal", seniority: "Director", status: "ghosting", heatScore: 1.2, note: "Critical blocker. Has not responded to last 3 emails containing standard MSA redlines.", x: 120, y: 300 },
        { id: "vpe", name: "David L.", title: "VP Eng", department: "Engineering", seniority: "VP", status: "champion", heatScore: 9.0, note: "Strong technical champion. Successfully signed off on the tech pilot and pushed Tom to execute contract.", x: 390, y: 195 },
        { id: "sec", name: "Nisha K.", title: "Sec Analyst", department: "InfoSec", seniority: "IC", status: "neutral", heatScore: 5.0, note: "Completed security review with no issues. Reports back to David L. for alignment.", x: 390, y: 395 }
      ],
      relationships: [
        { source: "cfo", target: "proc", type: "reporting", strength: 3, dashed: false },
        { source: "vpe", target: "proc", type: "informal", strength: 2, dashed: true },
        { source: "proc", target: "legal", type: "formal", strength: 3, dashed: false },
        { source: "legal", target: "cfo", type: "formal", strength: 2, dashed: false },
        { source: "vpe", target: "sec", type: "reporting", strength: 3, dashed: false }
      ]
    });
  }

  if (lower.includes('techflow')) {
    return JSON.stringify({
      stakeholders: [
        { id: "lead_eng", name: "Mike D.", title: "Lead Engineer", department: "Engineering", seniority: "IC", status: "champion", heatScore: 8.5, note: "Loves the product. Mentions it saves engineering team 20 hours a week.", x: 390, y: 395 },
        { id: "vp_eng", name: "Susan B.", title: "VP Engineering", department: "Engineering", seniority: "VP", status: "ghosting", heatScore: 0.8, note: "Executive Sponsor. No-showed twice on scheduled discovery calls. Focus is on other internal initiatives.", x: 390, y: 195 },
        { id: "cto", name: "Robert K.", title: "CTO", department: "Engineering", seniority: "C-suite", status: "neutral", heatScore: 3.0, note: "Unengaged C-suite contact. Supports the broad consolidation theme but defers all vetting to Susan B.", x: 290, y: 70 },
        { id: "cfo", name: "Evelyn W.", title: "CFO", department: "Finance", seniority: "C-suite", status: "unengaged", heatScore: 0.0, note: "Completely unmapped. No intro established. Budget holder for SaaS expenditures.", x: 190, y: 70 },
        { id: "sec", name: "Jim H.", title: "Dir InfoSec", department: "InfoSec", seniority: "Director", status: "neutral", heatScore: 4.2, note: "Requests SOC2 compliance and documentation. Will not begin active review until Susan B. authorizes.", x: 190, y: 300 }
      ],
      relationships: [
        { source: "vp_eng", target: "cto", type: "reporting", strength: 3, dashed: false },
        { source: "lead_eng", target: "vp_eng", type: "reporting", strength: 3, dashed: false },
        { source: "lead_eng", target: "cto", type: "informal", strength: 1.5, dashed: true },
        { source: "vp_eng", target: "cfo", type: "formal", strength: 2, dashed: false },
        { source: "sec", target: "cto", type: "reporting", strength: 3, dashed: false }
      ]
    });
  }

  // Default: Acme Corp
  return JSON.stringify({
    stakeholders: [
      { id: "cfo", name: "Sarah K.", title: "CFO", department: "Finance", seniority: "C-suite", status: "at-risk", heatScore: 4.1, note: "Concerned about budget constraint. Economic buyer.", x: 185, y: 65 },
      { id: "cto", name: "Raj M.", title: "CTO", department: "Engineering", seniority: "C-suite", status: "champion", heatScore: 9.2, note: "Primary champion. Excited about scalability.", x: 390, y: 65 },
      { id: "vpe", name: "Chen L.", title: "VP Eng", department: "Engineering", seniority: "VP", status: "champion", heatScore: 8.4, note: "Key evaluator. Pushing review.", x: 430, y: 190 },
      { id: "vps", name: "Omar S.", title: "Dir Finance", department: "Finance", seniority: "VP", status: "neutral", heatScore: 3.2, note: "Deferring to CFO.", x: 320, y: 185 },
      { id: "sec", name: "Priya R.", title: "Dir InfoSec", department: "InfoSec", seniority: "Director", status: "ghosting", heatScore: 1.0, note: "Stalled review blocker.", x: 155, y: 295 },
      { id: "proc", name: "Liu W.", title: "Procurement", department: "Procurement", seniority: "Director", status: "unengaged", heatScore: 0.0, note: "Not yet contacted.", x: 155, y: 185 },
      { id: "ice", name: "Dev K.", title: "IC Engineer", department: "Engineering", seniority: "IC", status: "champion", heatScore: 7.8, note: "Heavy user of sandbox.", x: 460, y: 390 },
      { id: "legal", name: "Ana T.", title: "Legal Counsel", department: "Legal", seniority: "Director", status: "unengaged", heatScore: 0.5, note: "Sent intro MSA. No reply.", x: 90, y: 300 },
      { id: "prod", name: "Kevin S.", title: "VP Product", department: "Product", seniority: "VP", status: "neutral", heatScore: 5.5, note: "Wants customization roadmap.", x: 260, y: 190 },
      { id: "sec_analyst", name: "Marcus K.", title: "Sec Analyst", department: "InfoSec", seniority: "IC", status: "at-risk", heatScore: 2.5, note: "Handling review points.", x: 220, y: 395 }
    ],
    relationships: [
      { source: "cfo", target: "cto", type: "formal", strength: 2, dashed: true },
      { source: "cfo", target: "vps", type: "reporting", strength: 3, dashed: false },
      { source: "cto", target: "vpe", type: "reporting", strength: 4, dashed: false },
      { source: "cto", target: "ice", type: "informal", strength: 2, dashed: true },
      { source: "vpe", target: "ice", type: "reporting", strength: 3, dashed: false },
      { source: "vps", target: "vpe", type: "informal", strength: 1.5, dashed: true },
      { source: "cfo", target: "proc", type: "formal", strength: 2, dashed: false },
      { source: "vpe", target: "sec", type: "informal", strength: 1, dashed: true },
      { source: "sec", target: "sec_analyst", type: "reporting", strength: 3, dashed: false },
      { source: "vpe", target: "prod", type: "informal", strength: 2, dashed: true }
    ]
  });
}

function generateMockSentiment(prompt) {
  const lower = prompt.toLowerCase();
  
  let sentiment = 'neutral';
  let score = 0.0;
  let waitingOn = 'none';
  let nextAction = 'Continue active follow-ups.';

  if (lower.includes('stalled') || lower.includes('ghosting') || lower.includes('no-show') || lower.includes('budget cut')) {
    sentiment = 'negative';
    score = -0.6;
    waitingOn = 'us';
    nextAction = 'Re-engage immediately by addressing their concern directly or proposing a meeting.';
  } else if (lower.includes('love') || lower.includes('champion') || lower.includes('excel') || lower.includes('great feedback')) {
    sentiment = 'very_positive';
    score = 0.9;
    waitingOn = 'us';
    nextAction = 'Provide custom enterprise pricing proposal and proceed to vendor setup.';
  } else if (lower.includes('agree') || lower.includes('sync') || lower.includes('interested')) {
    sentiment = 'positive';
    score = 0.4;
    waitingOn = 'them';
    nextAction = 'Confirm scheduling for the sync and coordinate agenda.';
  }

  return JSON.stringify({
    sentiment,
    sentimentScore: score,
    waitingOn,
    nextAction
  });
}
