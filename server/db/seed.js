import db from './database.js';
import { initDatabase } from './schema.js';
import { seedManagerConsole } from './manager-seed.js';
import { 
  initialStakeholders, initialRelationships, initialComms, 
  cloudsyncStakeholders, cloudsyncRelationships, cloudsyncComms,
  techflowStakeholders, techflowRelationships, techflowComms,
  initialCollateral 
} from '../../src/data/seed-data.js';

// Setup helper for UUIDs since we don't want to add external deps if crypto is native
import { randomUUID } from 'crypto';

export function runSeed() {
  console.log('Starting database seeding...');
  
  // 1. Initialize schema
  initDatabase();

  // Disable constraints temporarily for clearing data
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('DELETE FROM deals');
  db.exec('DELETE FROM contacts');
  db.exec('DELETE FROM relationship_edges');
  db.exec('DELETE FROM communications');
  db.exec('DELETE FROM collateral_library');
  db.exec('DELETE FROM deal_collateral_sent');
  db.exec('DELETE FROM alerts');
  db.exec('DELETE FROM llm_audit_log');
  db.exec('DELETE FROM pattern_library');
  db.exec('PRAGMA foreign_keys = ON');

  const now = new Date().toISOString();

  // 2. Seed deals
  const dealsData = [
    {
      id: 'deal-acme-corp',
      name: 'Acme Corp',
      arr: 1250000,
      stage: 'Technical Eval',
      close_date: '2026-10-30',
      lead_source: 'Inbound - Demo Request',
      competitors: 'Threads competitors',
      notes: 'Expanding platform-wide deployment across Engineering and Operations divisions. InfoSec has triggered their review cycle, causing a bottleneck. CFO has recently become less responsive, likely due to budget updates or internal shifts.'
    },
    {
      id: 'deal-cloudsync',
      name: 'CloudSync',
      arr: 850000,
      stage: 'Procurement',
      close_date: '2026-11-15',
      lead_source: 'Outbound - Cold Email',
      competitors: 'Legacy Vendor',
      notes: 'Technical evaluation passed. We are currently stuck in Procurement. The CFO is waiting for final sign-off from Legal, but Legal has not been engaged recently.'
    },
    {
      id: 'deal-techflow',
      name: 'TechFlow Inc.',
      arr: 2100000,
      stage: 'Discovery',
      close_date: '2027-01-12',
      lead_source: 'Partner Referral',
      competitors: 'None',
      notes: 'Massive expansion opportunity. We have a strong technical champion, but the Executive Sponsor is completely ghosting us. Need to map the political landscape.'
    }
  ];

  const insertDeal = db.prepare(`
    INSERT INTO deals (id, name, arr, stage, close_date, lead_source, competitors, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const deal of dealsData) {
    insertDeal.run(deal.id, deal.name, deal.arr, deal.stage, deal.close_date, deal.lead_source, deal.competitors, deal.notes, now, now);
  }
  console.log(`Seeded ${dealsData.length} deals.`);

  // 3. Seed collateral library (with custom published_dates to support the 1 year freshness check)
  // Current time is May 31, 2026.
  const collateralData = [
    {
      id: 'col-1',
      title: "Financial Services ROI & Cost Optimization Case Study",
      type: "case_study",
      personas: JSON.stringify(["Finance", "Procurement"]),
      dealStages: JSON.stringify(["Evaluating", "Negotiating"]),
      tags: JSON.stringify(["ROI", "Savings", "Finance"]),
      summary: "Examines how a Fortune 500 company saved $1.8M annually and consolidated 4 redundant tools within 6 months.",
      content_url: "/collateral/col-1",
      published_date: "2025-06-15" // Fresh (< 1 year old)
    },
    {
      id: 'col-2',
      title: "SOC 2 Type II Compliance & Security Framework Guide",
      type: "security_brief",
      personas: JSON.stringify(["InfoSec", "Legal", "Engineering"]),
      dealStages: JSON.stringify(["Exploring", "Evaluating"]),
      tags: JSON.stringify(["Security", "SOC2", "InfoSec", "Compliance"]),
      summary: "Comprehensive breakdown of our security posture, data encryption standards, and compliance checklist.",
      content_url: "/collateral/col-2",
      published_date: "2024-03-01" // Old (> 1 year old)
    },
    {
      id: 'col-3',
      title: "Enterprise Multi-Region Deployment Architectural Reference",
      type: "whitepaper",
      personas: JSON.stringify(["Engineering"]),
      dealStages: JSON.stringify(["Exploring", "Evaluating"]),
      tags: JSON.stringify(["Architecture", "Engineering", "Technical"]),
      summary: "Detailing high-availability clustering, failover speeds, and Kubernetes deployment guides for our platform.",
      content_url: "/collateral/col-3",
      published_date: "2026-02-10" // Fresh (< 1 year old)
    },
    {
      id: 'col-4',
      title: "Standard Enterprise Master Service Agreement (MSA) Template",
      type: "compliance_doc",
      personas: JSON.stringify(["Legal", "Procurement"]),
      dealStages: JSON.stringify(["Negotiating"]),
      tags: JSON.stringify(["Legal", "MSA", "Contract"]),
      summary: "Our pre-approved standard legal terms, SLA specifications, and liability framework for fast-tracked review.",
      content_url: "/collateral/col-4",
      published_date: "2024-08-20" // Old (> 1 year old)
    },
    {
      id: 'col-5',
      title: "Total Cost of Ownership (TCO) Calculator & Savings Matrix",
      type: "roi_deck",
      personas: JSON.stringify(["Finance", "C-suite"]),
      dealStages: JSON.stringify(["Evaluating", "Negotiating"]),
      tags: JSON.stringify(["ROI", "Pricing", "Finance"]),
      summary: "Interactive slide deck presenting the comparison between vendor tooling costs and our unified license system.",
      content_url: "/collateral/col-5",
      published_date: "2025-11-01" // Fresh (< 1 year old)
    },
    // New Blogs as requested for freshness classification
    {
      id: 'col-6',
      title: "Blog: Scaling CRM Integrations with Acme Corp in 2026",
      type: "blog_post",
      personas: JSON.stringify(["Engineering", "Product"]),
      dealStages: JSON.stringify(["Exploring", "Evaluating"]),
      tags: JSON.stringify(["Integrations", "Engineering"]),
      summary: "A practical guide to scaling CRM integrations, avoiding common latency bottlenecks, and managing schema synchronization.",
      content_url: "/collateral/col-6",
      published_date: "2026-05-15" // Fresh (< 1 year old, 2 weeks old!)
    },
    {
      id: 'col-7',
      title: "Blog: Securing Enterprise SaaS in the Era of AI",
      type: "blog_post",
      personas: JSON.stringify(["InfoSec", "Legal"]),
      dealStages: JSON.stringify(["Evaluating"]),
      tags: JSON.stringify(["Security", "Compliance"]),
      summary: "How modern security teams evaluate AI vendors, security models, data retention, and privacy guarantees.",
      content_url: "/collateral/col-7",
      published_date: "2026-04-10" // Fresh (< 1 year old, 1.5 months old)
    },
    {
      id: 'col-8',
      title: "Blog: ROI Calculation Secrets for CTOs",
      type: "blog_post",
      personas: JSON.stringify(["Finance", "C-suite"]),
      dealStages: JSON.stringify(["Exploring"]),
      tags: JSON.stringify(["ROI", "Finance"]),
      summary: "A breakdown of metrics CTOs use to justify vendor tools to CFOs during economic budget reviews.",
      content_url: "/collateral/col-8",
      published_date: "2023-01-15" // Old (> 1 year old)
    },
    {
      id: 'col-9',
      title: "AI-Powered Sales Forecasting Guide",
      type: "whitepaper",
      personas: JSON.stringify(["Sales", "VP Sales", "AE", "C-suite"]),
      dealStages: JSON.stringify(["Exploring", "Evaluating"]),
      tags: JSON.stringify(["Sales", "AI", "Forecasting"]),
      summary: "A comprehensive guide showing how our AI models increase sales forecast accuracy by up to 25% for enterprise teams.",
      content_url: "/collateral/col-9",
      published_date: "2026-05-20" // Fresh
    },
    {
      id: 'col-10',
      title: "Reducing Cloud Infra Spend by 40%",
      type: "case_study",
      personas: JSON.stringify(["Engineering", "CTO", "VP Eng"]),
      dealStages: JSON.stringify(["Evaluating", "Negotiating"]),
      tags: JSON.stringify(["Infrastructure", "Cost Savings", "Case Study"]),
      summary: "Read how StartupX optimized their AWS bill and consolidated microservices using our platform.",
      content_url: "/collateral/col-10",
      published_date: "2026-01-10" // Fresh
    },
    {
      id: 'col-11',
      title: "Data Privacy and GDPR Addendum",
      type: "compliance_doc",
      personas: JSON.stringify(["Legal", "InfoSec", "Compliance"]),
      dealStages: JSON.stringify(["Negotiating", "Procurement"]),
      tags: JSON.stringify(["GDPR", "Privacy", "Legal"]),
      summary: "Full breakdown of data residency, GDPR, and CCPA compliance rules mapped to our software architecture.",
      content_url: "/collateral/col-11",
      published_date: "2025-08-05" // Fresh
    }
  ];

  const insertCollateral = db.prepare(`
    INSERT INTO collateral_library (id, title, type, personas, deal_stages, tags, summary, content_url, published_date, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);

  for (const col of collateralData) {
    insertCollateral.run(col.id, col.title, col.type, col.personas, col.dealStages, col.tags, col.summary, col.content_url, col.published_date, now, now);
  }
  console.log(`Seeded ${collateralData.length} collateral files.`);

  // 4. Helper to seed contacts, relationships, comms per deal
  const seedDealSpecificData = (dealId, stakeholders, relationships, comms) => {
    const insertContact = db.prepare(`
      INSERT INTO contacts (id, deal_id, name, title, email, department, seniority, status, heat_score, ib_ratio, ob_ratio, last_touchpoint, note, labels, graph_x, graph_y, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const s of stakeholders) {
      const contactId = `${dealId}_${s.id}`;
      // In seed data email is not defined, generate one
      const email = `${s.name.replace(/\s+/g, '.').toLowerCase()}@${dealId.replace('deal-', '')}.com`;
      const labels = JSON.stringify(s.labels || []);
      insertContact.run(
        contactId,
        dealId,
        s.name,
        s.title,
        email,
        s.department,
        s.seniority,
        s.status,
        s.heatScore,
        s.ib,
        s.ob,
        s.lastTouchpoint,
        s.note,
        labels,
        s.x,
        s.y,
        now,
        now
      );
    }

    const insertEdge = db.prepare(`
      INSERT INTO relationship_edges (id, deal_id, source_contact_id, target_contact_id, type, strength, is_dashed, color, llm_generated, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    for (const r of relationships) {
      const sourceId = `${dealId}_${r.source}`;
      const targetId = `${dealId}_${r.target}`;
      const edgeId = `${dealId}_${r.source}_${r.target}`;
      const isDashed = r.dashed ? 1 : 0;
      insertEdge.run(
        edgeId,
        dealId,
        sourceId,
        targetId,
        r.type,
        r.strength,
        isDashed,
        r.color || 'var(--color-border-primary)',
        now,
        now
      );
    }

    const insertComm = db.prepare(`
      INSERT INTO communications (id, deal_id, contact_id, channel, direction, timestamp, summary, raw_content, sentiment, sentiment_score, llm_analyzed, waiting_on, next_action, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);

    for (const c of comms) {
      const contactId = `${dealId}_${c.stakeholderId}`;
      const commId = `${dealId}_${c.id}`;
      
      // Determine sentiment score
      let sentimentScore = 0.0;
      if (c.sentiment === 'very_positive') sentimentScore = 1.0;
      else if (c.sentiment === 'positive') sentimentScore = 0.5;
      else if (c.sentiment === 'neutral') sentimentScore = 0.0;
      else if (c.sentiment === 'negative') sentimentScore = -0.5;
      else if (c.sentiment === 'very_negative') sentimentScore = -1.0;

      // Mock raw content from summary
      const rawContent = `Dear Team,\n\nHere is a summary of the activity:\n${c.summary}\n\nBest regards,\nCRM Sync`;
      
      // Seed some waiting_on and next_action values
      let waitingOn = 'none';
      let nextAction = '';
      if (c.direction === 'outbound' && c.sentiment === 'neutral') {
        waitingOn = 'them';
        nextAction = 'Wait for reply or follow up in 3 days.';
      } else if (c.direction === 'inbound' && c.sentiment.includes('positive')) {
        waitingOn = 'us';
        nextAction = 'Analyze requirements and share relevant collateral.';
      }

      insertComm.run(
        commId,
        dealId,
        contactId,
        c.channel,
        c.direction,
        c.timestamp,
        c.summary,
        rawContent,
        c.sentiment,
        sentimentScore,
        waitingOn,
        nextAction,
        now
      );
    }
  };

  // Seed Acme Corp
  seedDealSpecificData('deal-acme-corp', initialStakeholders, initialRelationships, initialComms);
  // Seed CloudSync
  seedDealSpecificData('deal-cloudsync', cloudsyncStakeholders, cloudsyncRelationships, cloudsyncComms);
  // Seed TechFlow
  seedDealSpecificData('deal-techflow', techflowStakeholders, techflowRelationships, techflowComms);

  console.log('Seeded deal-specific contacts, edges, and communications.');

  // 5. Seed deal collateral sent tracking
  // For Acme Corp: sent SOC2 Compliance (col-2) to security lead Priya (sec) via email matching c-6 comm date
  // For Acme Corp: sent Architectural Reference (col-3) to engineering lead Chen L. (vpe)
  // For CloudSync: sent MSA Template (col-4) to legal Lisa M. (legal)
  const sentCollateralData = [
    {
      id: 'sent-dt-1',
      deal_id: 'deal-acme-corp',
      collateral_id: 'col-2',
      contact_id: 'deal-acme-corp_sec',
      sent_at: '2026-05-19T09:00:00Z',
      channel: 'email',
      response_status: 'no_response'
    },
    {
      id: 'sent-dt-2',
      deal_id: 'deal-acme-corp',
      collateral_id: 'col-3',
      contact_id: 'deal-acme-corp_vpe',
      sent_at: '2026-05-24T10:00:00Z',
      channel: 'email',
      response_status: 'positive_response'
    },
    {
      id: 'sent-cs-1',
      deal_id: 'deal-cloudsync',
      collateral_id: 'col-4',
      contact_id: 'deal-cloudsync_legal',
      sent_at: '2026-05-16T10:00:00Z',
      channel: 'email',
      response_status: 'no_response'
    }
  ];

  const insertSent = db.prepare(`
    INSERT INTO deal_collateral_sent (id, deal_id, collateral_id, contact_id, sent_at, channel, response_status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const s of sentCollateralData) {
    insertSent.run(s.id, s.deal_id, s.collateral_id, s.contact_id, s.sent_at, s.channel, s.response_status);
  }
  console.log(`Seeded collateral sent records.`);

  // 6. Seed alerts
  // Acme Corp Alerts
  const acmeCorpAlerts = [
    {
      id: 'alert-dt-1',
      deal_id: 'deal-acme-corp',
      contact_id: 'deal-acme-corp_sec',
      type: 'decay',
      severity: 'critical',
      message: 'Priya R. (InfoSec) dropped 9→1 intensity in 12 days. 2 emails unreplied. InfoSec review is a critical bottleneck.',
      suggested_actions: JSON.stringify([
        "Ask CTO Raj M. to nudge Priya R. for access to the security portal.",
        "Draft a warm email emphasizing SOC2 compliance availability."
      ])
    },
    {
      id: 'alert-dt-2',
      deal_id: 'deal-acme-corp',
      contact_id: null,
      type: 'persona_gap',
      severity: 'warning',
      message: '0 Finance personas mapped on the decision path. Opportunities of this scale ($1.2M) require at least 2 active finance representatives.',
      suggested_actions: JSON.stringify([
        "Request intro from Raj M. to finance management.",
        "Identify and map CFO Sarah K's direct reports."
      ])
    },
    {
      id: 'alert-dt-3',
      deal_id: 'deal-acme-corp',
      contact_id: 'deal-acme-corp_legal',
      type: 'stale',
      severity: 'warning',
      message: 'Legal (Ana T.) has been completely unengaged since the initial discovery phase (18 days ago).',
      suggested_actions: JSON.stringify([
        "Share the standard MSA pre-approved template with Ana T.",
        "Set a direct sync call to discuss contract redlines."
      ])
    },
    {
      id: 'alert-dt-4',
      deal_id: 'deal-acme-corp',
      contact_id: 'deal-acme-corp_cfo',
      type: 'imbalance',
      severity: 'info',
      message: 'Inbound/Outbound communication ratio is highly skewed (12:88) with CFO Sarah K. High risk of artificial engagement.',
      suggested_actions: JSON.stringify([
        "Review outbound email frequency to Sarah K.",
        "Focus on value-based prompts rather than constant status pings."
      ])
    }
  ];

  // CloudSync Alerts
  const cloudsyncAlerts = [
    {
      id: 'alert-cs-1',
      deal_id: 'deal-cloudsync',
      contact_id: 'deal-cloudsync_legal',
      type: 'decay',
      severity: 'critical',
      message: 'Lisa M. (Legal Counsel) is ghosting (15 days unengaged). Stalling CloudSync\'s $850k contract sign-off.',
      suggested_actions: JSON.stringify([
        "Share the standard MSA pre-approved template again.",
        "Ask CFO Sarah J. to nudge Lisa internally."
      ])
    },
    {
      id: 'alert-cs-2',
      deal_id: 'deal-cloudsync',
      contact_id: 'deal-cloudsync_cfo',
      type: 'stale',
      severity: 'warning',
      message: 'No active inbound touchpoints with CFO Sarah J. in the last 3 days.',
      suggested_actions: JSON.stringify([
        "Draft a short check-in offering to align with legal directly."
      ])
    }
  ];

  // TechFlow Alerts
  const techflowAlerts = [
    {
      id: 'alert-tf-1',
      deal_id: 'deal-techflow',
      contact_id: 'deal-techflow_vp_eng',
      type: 'decay',
      severity: 'critical',
      message: 'Susan B. (VP Eng) is ghosting (12 days unengaged) and no-showed key kickoff meetings.',
      suggested_actions: JSON.stringify([
        "Request Lead Engineer Mike D. to nudge Susan B. internally.",
        "Draft re-engagement email to Susan highlighting Mike's productivity evaluation."
      ])
    },
    {
      id: 'alert-tf-2',
      deal_id: 'deal-techflow',
      contact_id: 'deal-techflow_cfo',
      type: 'persona_gap',
      severity: 'warning',
      message: 'CFO Evelyn W. is completely unengaged. High risk for a $2.1M deal without active economic buyer mapping.',
      suggested_actions: JSON.stringify([
        "Request Robert K. for an introduction to Evelyn's team.",
        "Send a targeted ROI business case deck to Evelyn."
      ])
    }
  ];

  const insertAlert = db.prepare(`
    INSERT INTO alerts (id, deal_id, contact_id, type, severity, message, suggested_actions, dismissed, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  const allAlerts = [...acmeCorpAlerts, ...cloudsyncAlerts, ...techflowAlerts];
  for (const a of allAlerts) {
    insertAlert.run(a.id, a.deal_id, a.contact_id, a.type, a.severity, a.message, a.suggested_actions, now);
  }
  console.log(`Seeded ${allAlerts.length} alerts.`);
  
  // Seed pattern library
  const patterns = [
    {
      id: "pat-001",
      scope: "team",
      deal_id: null,
      kind: "pattern",
      title: "InfoSec stall pattern",
      summary: "InfoSec ghosting 9→1 in 12d predicts stall — watch in Eval stage",
      evidence: JSON.stringify(["Seen in 3 recent deals", "Stalls happen specifically during technical eval transition"]),
      source_deal_ids: JSON.stringify(["deal-acme-corp"]),
      created_ts: "2026-05-30T10:00:00Z"
    },
    {
      id: "pat-002",
      scope: "deal",
      deal_id: "deal-acme-corp",
      kind: "loss_rca",
      title: "Root cause: InfoSec stall",
      summary: "Deal lost due to InfoSec stall; cited emails May 19–25",
      evidence: JSON.stringify(["Priya R. unresponsive after May 19", "Competitor bypassed security review faster"]),
      source_deal_ids: JSON.stringify(["deal-acme-corp"]),
      created_ts: "2026-06-01T10:00:00Z"
    }
  ];
  
  const insertPattern = db.prepare(`
    INSERT INTO pattern_library (id, scope, deal_id, kind, title, summary, evidence, source_deal_ids, created_ts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of patterns) {
    insertPattern.run(p.id, p.scope, p.deal_id, p.kind, p.title, p.summary, p.evidence, p.source_deal_ids, p.created_ts);
  }
  
  console.log('Database seeding completed successfully.');

  seedManagerConsole();
}

// Support running directly via Node
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1].endsWith('seed.js')) {
  runSeed();
}
