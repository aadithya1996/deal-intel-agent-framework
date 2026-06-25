// Seed data for the Enterprise Relationship Graph platform

// ---------------------------------------------------------
// 1. DREAMTEAM (DEFAULT) DEAL DATA
// ---------------------------------------------------------
export const initialStakeholders = [
  {
    id: "cfo",
    name: "Sarah K.",
    title: "CFO",
    department: "Finance",
    seniority: "C-suite",
    status: "at-risk",
    heatScore: 4.1,
    ib: 12, // Inbound %
    ob: 88, // Outbound %
    lastTouchpoint: "5 days ago",
    note: "Engaged during discovery, velocity dropping. High outbound, low inbound. Concerned about budget constraints.",
    labels: ["Economic Buyer", "Budget Gatekeeper", "Warming"],
    x: 185,
    y: 65
  },
  {
    id: "cto",
    name: "Raj M.",
    title: "CTO",
    department: "Engineering",
    seniority: "C-suite",
    status: "champion",
    heatScore: 9.2,
    ib: 55,
    ob: 45,
    lastTouchpoint: "1 day ago",
    note: "Primary champion. Weekly cadence maintained. Highly excited about our scalable architecture.",
    labels: ["Executive Sponsor", "Technical Champion", "Active"],
    x: 390,
    y: 65
  },
  {
    id: "vpe",
    name: "Chen L.",
    title: "VP Eng",
    department: "Engineering",
    seniority: "VP",
    status: "champion",
    heatScore: 8.4,
    ib: 50,
    ob: 50,
    lastTouchpoint: "2 days ago",
    note: "Strong technical evaluator. Driving internal assessment. Pinged InfoSec to accelerate review.",
    labels: ["Key Evaluator", "Technical Champion", "Active"],
    x: 430,
    y: 190
  },
  {
    id: "vps",
    name: "Omar S.",
    title: "Dir Finance",
    department: "Finance",
    seniority: "VP",
    status: "neutral",
    heatScore: 3.2,
    ib: 30,
    ob: 70,
    lastTouchpoint: "9 days ago",
    note: "Polite responses only. No pricing details shared. Appears to defer to Sarah K.",
    labels: ["Gatekeeper", "Passive Evaluator", "Cooling"],
    x: 320,
    y: 185
  },
  {
    id: "sec",
    name: "Priya R.",
    title: "Dir InfoSec",
    department: "InfoSec",
    seniority: "Director",
    status: "at-risk",
    heatScore: 2.5,
    ib: 35,
    ob: 65,
    lastTouchpoint: "RFP 58% complete",
    note: "Security RFP appendix incomplete — 12 items open with deadline approaching. LegacyTool submitted complete package.",
    labels: ["Gatekeeper", "Blocker Risk", "RFP Risk"],
    x: 155,
    y: 295
  },
  {
    id: "proc",
    name: "Liu W.",
    title: "Procurement",
    department: "Procurement",
    seniority: "Director",
    status: "unengaged",
    heatScore: 0,
    ib: 0,
    ob: 0,
    lastTouchpoint: "Never",
    note: "Not yet contacted. Procurement sign-off required before contracting.",
    labels: ["Contract Signer", "Unengaged"],
    x: 155,
    y: 185
  },
  {
    id: "ice",
    name: "Dev K.",
    title: "IC Engineer",
    department: "Engineering",
    seniority: "IC",
    status: "champion",
    heatScore: 7.8,
    ib: 60,
    ob: 40,
    lastTouchpoint: "1 day ago",
    note: "Heavy user of sandbox. High positive feedback on Slack integrations.",
    labels: ["End User", "Product Champion", "Active"],
    x: 460,
    y: 390
  },
  {
    id: "legal",
    name: "Ana T.",
    title: "Legal Counsel",
    department: "Legal",
    seniority: "Director",
    status: "unengaged",
    heatScore: 0.5,
    ib: 10,
    ob: 90,
    lastTouchpoint: "18 days ago",
    note: "Sent introductory redlines email. No follow-up response received.",
    labels: ["Legal Reviewer", "Unengaged"],
    x: 90,
    y: 300
  },
  {
    id: "prod",
    name: "Kevin S.",
    title: "VP Product",
    department: "Product",
    seniority: "VP",
    status: "neutral",
    heatScore: 5.5,
    ib: 40,
    ob: 60,
    lastTouchpoint: "3 days ago",
    note: "Requested a product trial extension. Interested in roadmap customization details.",
    labels: ["Feature Evaluator", "Warming"],
    x: 260,
    y: 190
  },
  {
    id: "sec_analyst",
    name: "Marcus K.",
    title: "Sec Analyst",
    department: "InfoSec",
    seniority: "IC",
    status: "at-risk",
    heatScore: 2.5,
    ib: 15,
    ob: 85,
    lastTouchpoint: "8 days ago",
    note: "Handling the bulk of security line-items. Reports back to Priya.",
    labels: ["Technical Gatekeeper", "Cooling"],
    x: 220,
    y: 395
  }
];

export const initialRelationships = [
  { source: "cfo", target: "cto", type: "formal", strength: 2, dashed: true },
  { source: "cfo", target: "vps", type: "reporting", strength: 3, color: "var(--color-border-primary)" },
  { source: "cto", target: "vpe", type: "reporting", strength: 4, color: "var(--color-border-success)" },
  { source: "cto", target: "ice", type: "informal", strength: 2, dashed: true, color: "var(--color-border-success)" },
  { source: "vpe", target: "ice", type: "reporting", strength: 3, color: "var(--color-border-success)" },
  { source: "vps", target: "vpe", type: "informal", strength: 1.5, dashed: true },
  { source: "cfo", target: "proc", type: "formal", strength: 2 },
  { source: "vpe", target: "sec", type: "informal", strength: 1, dashed: true, color: "var(--color-border-danger)" },
  { source: "sec", target: "sec_analyst", type: "reporting", strength: 3, color: "var(--color-border-danger)" },
  { source: "vpe", target: "prod", type: "informal", strength: 2, dashed: true }
];

export const initialComms = [
  {
    id: "c-1",
    stakeholderId: "cfo",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-26T10:00:00Z",
    summary: "Sent updated pricing proposal and business case deck.",
    sentiment: "neutral"
  },
  {
    id: "c-2",
    stakeholderId: "cfo",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-21T14:30:00Z",
    summary: "Follow-up email requesting a 15-minute sync regarding budget thresholds.",
    sentiment: "neutral"
  },
  {
    id: "c-3",
    stakeholderId: "cfo",
    channel: "meeting",
    direction: "inbound",
    timestamp: "2026-05-15T11:00:00Z",
    summary: "Discovery Call. Sarah expressed interest in consolidating tools but highlighted budget review cycles.",
    sentiment: "positive"
  },
  {
    id: "c-4",
    stakeholderId: "cto",
    channel: "meeting",
    direction: "inbound",
    timestamp: "2026-05-30T15:00:00Z",
    summary: "Roadmap sync. Raj gave detailed requirements and validated our security architecture.",
    sentiment: "very_positive"
  },
  {
    id: "c-5",
    stakeholderId: "cto",
    channel: "slack",
    direction: "inbound",
    timestamp: "2026-05-30T09:12:00Z",
    summary: "Raj asked about availability of SOC2 compliance reports for InfoSec review.",
    sentiment: "neutral"
  },
  {
    id: "c-6",
    stakeholderId: "sec",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-19T09:00:00Z",
    summary: "Shared full security portal link, SOC2 report, and architectural whitepaper.",
    sentiment: "neutral"
  },
  {
    id: "c-7",
    stakeholderId: "sec",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-25T11:30:00Z",
    summary: "Follow-up email checking if they had issues accessing our security questionnaire portal.",
    sentiment: "neutral"
  },
  {
    id: "c-8",
    stakeholderId: "legal",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-13T10:00:00Z",
    summary: "Sent MSA draft and SLA addendum for standard review.",
    sentiment: "neutral"
  },
  {
    id: "c-9",
    stakeholderId: "prod",
    channel: "meeting",
    direction: "inbound",
    timestamp: "2026-05-28T14:00:00Z",
    summary: "Product demo walk-through. Kevin wanted to ensure custom integration pipelines support their custom schemas.",
    sentiment: "positive"
  },
  {
    id: "c-10",
    stakeholderId: "sec_analyst",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-23T16:00:00Z",
    summary: "Provided answers to questionnaire section 3 regarding data encryption at rest and in transit.",
    sentiment: "neutral"
  }
];

// ---------------------------------------------------------
// 2. CLOUDSYNC DEAL DATA
// ---------------------------------------------------------
export const cloudsyncStakeholders = [
  {
    id: "cfo",
    name: "Sarah J.",
    title: "CFO",
    department: "Finance",
    seniority: "C-suite",
    status: "neutral",
    heatScore: 4.5,
    ib: 40,
    ob: 60,
    lastTouchpoint: "3 days ago",
    note: "Economic buyer. Active sponsor but waiting on legal review to execute contract.",
    labels: ["Economic Buyer", "Warming"],
    x: 250,
    y: 70
  },
  {
    id: "proc",
    name: "Tom R.",
    title: "Dir Procurement",
    department: "Procurement",
    seniority: "Director",
    status: "champion",
    heatScore: 7.5,
    ib: 45,
    ob: 55,
    lastTouchpoint: "2 days ago",
    note: "Excited to get contract signed. Ready, just waiting on Lisa M's legal review.",
    labels: ["Contract Signer", "Active Evaluator"],
    x: 250,
    y: 300
  },
  {
    id: "legal",
    name: "Lisa M.",
    title: "Legal Counsel",
    department: "Legal",
    seniority: "Director",
    status: "active",
    heatScore: 5.5,
    ib: 55,
    ob: 45,
    lastTouchpoint: "4 days ago",
    note: "Reviewing MSA in parallel — procurement blocker is quote portal rejection, not legal silence.",
    labels: ["Legal Reviewer", "Active"],
    x: 120,
    y: 300
  },
  {
    id: "vpe",
    name: "David L.",
    title: "VP Eng",
    department: "Engineering",
    seniority: "VP",
    status: "champion",
    heatScore: 9.0,
    ib: 60,
    ob: 40,
    lastTouchpoint: "1 day ago",
    note: "Strong technical champion. Successfully signed off on the tech pilot and pushed Tom to execute contract.",
    labels: ["Executive Sponsor", "Technical Champion"],
    x: 390,
    y: 195
  },
  {
    id: "sec",
    name: "Nisha K.",
    title: "Sec Analyst",
    department: "InfoSec",
    seniority: "IC",
    status: "neutral",
    heatScore: 5.0,
    ib: 35,
    ob: 65,
    lastTouchpoint: "5 days ago",
    note: "Completed security review with no issues. Reports back to David L. for alignment.",
    labels: ["Technical Gatekeeper", "Active"],
    x: 390,
    y: 395
  }
];

export const cloudsyncRelationships = [
  { source: "cfo", target: "proc", type: "reporting", strength: 3, color: "var(--color-border-primary)" },
  { source: "vpe", target: "proc", type: "informal", strength: 2, dashed: true, color: "var(--color-border-success)" },
  { source: "proc", target: "legal", type: "formal", strength: 3 },
  { source: "legal", target: "cfo", type: "formal", strength: 2, color: "var(--color-border-danger)" },
  { source: "vpe", target: "sec", type: "reporting", strength: 3, color: "var(--color-border-success)" }
];

export const cloudsyncComms = [
  {
    id: "cs-c-1",
    stakeholderId: "legal",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-16T10:00:00Z",
    summary: "Sent standard pre-approved MSA template for redlines review.",
    sentiment: "neutral"
  },
  {
    id: "cs-c-2",
    stakeholderId: "legal",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-21T14:30:00Z",
    summary: "Follow-up email requesting status of MSA redline review.",
    sentiment: "neutral"
  },
  {
    id: "cs-c-3",
    stakeholderId: "legal",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-26T11:00:00Z",
    summary: "Third follow-up email offering direct call with legal team counsel. No response.",
    sentiment: "neutral"
  },
  {
    id: "cs-c-4",
    stakeholderId: "cfo",
    channel: "meeting",
    direction: "inbound",
    timestamp: "2026-05-28T15:00:00Z",
    summary: "Procurement sync. Sarah J. confirms budget is ready, but says Lisa has to clear contract redlines first.",
    sentiment: "positive"
  },
  {
    id: "cs-c-5",
    stakeholderId: "proc",
    channel: "email",
    direction: "inbound",
    timestamp: "2026-05-29T09:12:00Z",
    summary: "Tom R. sent vendor setup portal links and requested details for ACH payment setup.",
    sentiment: "positive"
  },
  {
    id: "cs-c-6",
    stakeholderId: "vpe",
    channel: "slack",
    direction: "inbound",
    timestamp: "2026-05-30T16:00:00Z",
    summary: "David confirmed engineering pilot completed with stellar feedback. He told Tom to prioritize vendor setup.",
    sentiment: "very_positive"
  }
];

// ---------------------------------------------------------
// 3. TECHFLOW INC. DEAL DATA
// ---------------------------------------------------------
export const techflowStakeholders = [
  {
    id: "lead_eng",
    name: "Mike D.",
    title: "Lead Engineer",
    department: "Engineering",
    seniority: "IC",
    status: "champion",
    heatScore: 8.5,
    ib: 70,
    ob: 30,
    lastTouchpoint: "1 day ago",
    note: "Loves the product. Mentions it saves engineering team 20 hours a week.",
    labels: ["Product Champion", "Active Evaluator"],
    x: 390,
    y: 395
  },
  {
    id: "vp_eng",
    name: "Susan B.",
    title: "VP Engineering",
    department: "Engineering",
    seniority: "VP",
    status: "at-risk",
    heatScore: 2.0,
    ib: 30,
    ob: 70,
    lastTouchpoint: "Competitive rebid pending",
    note: "Executive sponsor disengaged on pricing — IncumbentCo undercut 22%; no counter submitted.",
    labels: ["Executive Sponsor", "Pricing Risk"],
    x: 390,
    y: 195
  },
  {
    id: "cto",
    name: "Robert K.",
    title: "CTO",
    department: "Engineering",
    seniority: "C-suite",
    status: "neutral",
    heatScore: 3.0,
    ib: 20,
    ob: 80,
    lastTouchpoint: "8 days ago",
    note: "Unengaged C-suite contact. Supports the broad consolidation theme but defers all vetting to Susan B.",
    labels: ["Economic Buyer", "Passive"],
    x: 290,
    y: 70
  },
  {
    id: "cfo",
    name: "Evelyn W.",
    title: "CFO",
    department: "Finance",
    seniority: "C-suite",
    status: "unengaged",
    heatScore: 0.0,
    ib: 0,
    ob: 0,
    lastTouchpoint: "Never",
    note: "Completely unmapped. No intro established. Budget holder for SaaS expenditures.",
    labels: ["Economic Buyer", "Unengaged"],
    x: 190,
    y: 70
  },
  {
    id: "sec",
    name: "Jim H.",
    title: "Dir InfoSec",
    department: "InfoSec",
    seniority: "Director",
    status: "neutral",
    heatScore: 4.2,
    ib: 30,
    ob: 70,
    lastTouchpoint: "5 days ago",
    note: "Requests SOC2 compliance and documentation. Will not begin active review until Susan B. authorizes.",
    labels: ["Gatekeeper", "Passive"],
    x: 190,
    y: 300
  }
];

export const techflowRelationships = [
  { source: "vp_eng", target: "cto", type: "reporting", strength: 3, color: "var(--color-border-primary)" },
  { source: "lead_eng", target: "vp_eng", type: "reporting", strength: 3, color: "var(--color-border-danger)" },
  { source: "lead_eng", target: "cto", type: "informal", strength: 1.5, dashed: true, color: "var(--color-border-success)" },
  { source: "vp_eng", target: "cfo", type: "formal", strength: 2 },
  { source: "sec", target: "cto", type: "reporting", strength: 3, color: "var(--color-border-primary)" }
];

export const techflowComms = [
  {
    id: "tf-c-1",
    stakeholderId: "lead_eng",
    channel: "meeting",
    direction: "inbound",
    timestamp: "2026-05-30T10:00:00Z",
    summary: "Kickoff sync. Mike D. gave glowing feedback on the product trial and requested enterprise deployment docs.",
    sentiment: "very_positive"
  },
  {
    id: "tf-c-2",
    stakeholderId: "vp_eng",
    channel: "email",
    direction: "outbound",
    timestamp: "2026-05-19T14:30:00Z",
    summary: "Introductory email trying to schedule kickoff sync. No response.",
    sentiment: "neutral"
  },
  {
    id: "tf-c-3",
    stakeholderId: "cto",
    channel: "meeting",
    direction: "inbound",
    timestamp: "2026-05-23T11:00:00Z",
    summary: "Brief partner referral intro call. Robert support high-level vision but delegates all decisions to Susan.",
    sentiment: "neutral"
  },
  {
    id: "tf-c-4",
    stakeholderId: "sec",
    channel: "email",
    direction: "inbound",
    timestamp: "2026-05-26T09:12:00Z",
    summary: "Jim requested SOC2 documentation and shared vendor risk template spreadsheet.",
    sentiment: "neutral"
  }
];

// ---------------------------------------------------------
// 4. COMMON COLLATERAL LIBRARY
// ---------------------------------------------------------
export const initialCollateral = [
  {
    id: "col-1",
    title: "Financial Services ROI & Cost Optimization Case Study",
    type: "case_study",
    personas: ["Finance", "Procurement"],
    dealStages: ["Evaluating", "Negotiating"],
    tags: ["ROI", "Savings", "Finance"],
    summary: "Examines how a Fortune 500 company saved $1.8M annually and consolidated 4 redundant tools within 6 months."
  },
  {
    id: "col-2",
    title: "SOC 2 Type II Compliance & Security Framework Guide",
    type: "security_brief",
    personas: ["InfoSec", "Legal", "Engineering"],
    dealStages: ["Exploring", "Evaluating"],
    tags: ["Security", "SOC2", "InfoSec", "Compliance"],
    summary: "Comprehensive breakdown of our security posture, data encryption standards, and compliance checklist."
  },
  {
    id: "col-3",
    title: "Enterprise Multi-Region Deployment Architectural Reference",
    type: "whitepaper",
    personas: ["Engineering"],
    dealStages: ["Exploring", "Evaluating"],
    tags: ["Architecture", "Engineering", "Technical"],
    summary: "Detailing high-availability clustering, failover speeds, and Kubernetes deployment guides for our platform."
  },
  {
    id: "col-4",
    title: "Standard Enterprise Master Service Agreement (MSA) Template",
    type: "compliance_doc",
    personas: ["Legal", "Procurement"],
    dealStages: ["Negotiating"],
    tags: ["Legal", "MSA", "Contract"],
    summary: "Our pre-approved standard legal terms, SLA specifications, and liability framework for fast-tracked review."
  },
  {
    id: "col-5",
    title: "Total Cost of Ownership (TCO) Calculator & Savings Matrix",
    type: "roi_deck",
    personas: ["Finance", "C-suite"],
    dealStages: ["Evaluating", "Negotiating"],
    tags: ["ROI", "Pricing", "Finance"],
    summary: "Interactive slide deck presenting the comparison between vendor tooling costs and our unified license system."
  }
];
