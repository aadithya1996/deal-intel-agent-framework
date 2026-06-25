import { readFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import {
  initialStakeholders, initialRelationships, initialComms,
  cloudsyncStakeholders, cloudsyncRelationships, cloudsyncComms,
  techflowStakeholders, techflowRelationships, techflowComms,
} from '../../src/data/seed-data.js';
import { setActiveDemoRun, getActiveDemoRun } from './demo-run-context.js';
import { shiftEventTimeline, buildTimelineHopsFromEvents } from './timeline-hops.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '../../packages/fixtures/deals');
const LLM_FIXTURES_DIR = path.resolve(__dirname, '../../packages/fixtures/llm');

const COMPANIES = [
  'Helix Analytics', 'Meridian Systems', 'Cascade Networks', 'Apex Dynamics',
  'Northwind Digital', 'Summit Logic', 'BluePeak Software', 'Vector Labs',
  'Ironclad Security', 'Lumen Data', 'Pinnacle Ops', 'Sterling Cloud',
];

const FIRST_NAMES = ['Jordan', 'Alex', 'Maya', 'Sam', 'Riley', 'Casey', 'Morgan', 'Quinn', 'Avery', 'Blake'];
const LAST_INITIALS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P', 'R', 'S', 'T', 'W'];

const STAKEHOLDER_FIRST = [
  'Priya', 'Lisa', 'Susan', 'Sarah', 'Raj', 'David', 'Robert', 'Mike', 'Evelyn', 'Chen',
  'Omar', 'Jim', 'Nina', 'Tom', 'Elena', 'Marcus', 'Diana', 'Kevin', 'Anya', 'Leo',
];

const DEAL_TEMPLATES = [
  {
    id: 'deal-acme-corp',
    fixture: 'acme.json',
    narrative: 'rfp_submission_failure',
    arr: 1250000,
    stage: 'Technical Eval',
    close_date: '2026-10-30',
    lead_source: 'Inbound - Demo Request',
    competitors: 'LegacyTool Inc',
    notes: 'Security RFP appendix incomplete — competitor submitted on time.',
    stakeholders: initialStakeholders,
    relationships: initialRelationships,
    comms: initialComms,
    canonical: {
      company: 'Acme Corp',
      rep: 'Alex M.',
      rep_id: 'rep-alex',
      blocker: 'Priya R.',
      blocker_title: 'Dir InfoSec',
      blocker_id: 'sec',
      cto: 'Raj M.',
    },
    llmFixtures: {
      rfp_submission: 'live-lane-acme-priya.json',
      executive_disengagement: 'live-lane-acme-cfo.json',
    },
    day0Overrides: {
      sec: { heatScore: 9.2, status: 'active', ib: 45, ob: 55, lastTouchpoint: '3 days ago' },
    },
  },
  {
    id: 'deal-cloudsync',
    fixture: 'cloudsync.json',
    narrative: 'quote_submission_failure',
    arr: 850000,
    stage: 'Procurement',
    close_date: '2026-11-15',
    lead_source: 'Outbound - Cold Email',
    competitors: 'Legacy Vendor',
    notes: 'Procurement ready; quote rejected by portal — discount lacks CFO approval.',
    stakeholders: cloudsyncStakeholders,
    relationships: cloudsyncRelationships,
    comms: cloudsyncComms,
    canonical: {
      company: 'CloudSync',
      rep: 'Maya P.',
      rep_id: 'rep-maya',
      blocker: 'Lisa M.',
      blocker_title: 'Legal Counsel',
      blocker_id: 'legal',
      champion: 'David L.',
    },
    llmFixtures: {
      blocker_ghosting: 'live-lane-cloudsync-legal-stall.json',
      quote_submission: 'live-lane-cloudsync-legal.json',
    },
    day0Overrides: {
      legal: { heatScore: 6.5, status: 'active', ib: 40, ob: 60, lastTouchpoint: '4 days ago' },
    },
  },
  {
    id: 'deal-techflow',
    fixture: 'techflow.json',
    narrative: 'competitive_pricing_loss',
    arr: 2100000,
    stage: 'Discovery',
    close_date: '2027-01-12',
    lead_source: 'Partner Referral',
    competitors: 'IncumbentCo',
    notes: 'Strong IC champion; lost competitive rebid on price.',
    stakeholders: techflowStakeholders,
    relationships: techflowRelationships,
    comms: techflowComms,
    canonical: {
      company: 'TechFlow Inc.',
      rep: 'Sam W.',
      rep_id: 'rep-sam',
      blocker: 'Susan B.',
      blocker_title: 'VP Eng',
      blocker_id: 'vp_eng',
      champion: 'Mike D.',
      exec: 'Robert K.',
    },
    llmFixtures: {
      executive_disengagement: 'live-lane-techflow-exec.json',
      competitive_pricing: 'live-lane-techflow-sponsor.json',
    },
    day0Overrides: {
      vp_eng: { heatScore: 7.8, status: 'active', ib: 48, ob: 52, lastTouchpoint: '2 days ago' },
    },
  },
];

function pick(arr, used = new Set()) {
  const pool = arr.filter((x) => !used.has(x));
  const list = pool.length ? pool : arr;
  const item = list[Math.floor(Math.random() * list.length)];
  used.add(item);
  return item;
}

function pickPerson(usedNames) {
  const first = pick(STAKEHOLDER_FIRST, usedNames);
  const last = pick(LAST_INITIALS);
  return `${first} ${last}.`;
}

function pickRep(usedReps) {
  const first = pick(FIRST_NAMES, usedReps);
  const last = pick(LAST_INITIALS);
  return `${first} ${last.charAt(0)}.`;
}

function deepReplaceStrings(value, replacements) {
  if (typeof value === 'string') {
    let out = value;
    for (const [from, to] of replacements) {
      if (from && to) out = out.split(from).join(to);
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((v) => deepReplaceStrings(v, replacements));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deepReplaceStrings(v, replacements);
    }
    return out;
  }
  return value;
}

function loadBaseEvents(dealId) {
  const template = DEAL_TEMPLATES.find((d) => d.id === dealId);
  const fixturePath = path.join(FIXTURES_DIR, template.fixture);
  const base = JSON.parse(readFileSync(fixturePath, 'utf-8'));
  return [...base.events].sort((a, b) => new Date(a.ts) - new Date(b.ts));
}

function buildAgentFixtures(template, replacements) {
  const files = template.llmFixtures || (template.llmFixture ? { default: template.llmFixture } : {});
  const out = {};
  for (const [slot, fileName] of Object.entries(files)) {
    const llmPath = path.join(LLM_FIXTURES_DIR, fileName);
    if (!existsSync(llmPath)) continue;
    const raw = JSON.parse(readFileSync(llmPath, 'utf-8'));
    out[slot] = deepReplaceStrings(raw, replacements);
  }
  return Object.keys(out).length ? out : null;
}

function applyDay0Overrides(stakeholders, overrides = {}) {
  return stakeholders.map((s) => {
    const patch = overrides[s.id];
    if (!patch) return { ...s };
    return { ...s, ...patch };
  });
}

function buildReplacementMap(template, names, stakeholders, usedNames) {
  const replacements = [
    [template.canonical.company, names.company],
    [template.canonical.rep, names.rep],
    [template.canonical.blocker, names.blocker],
  ];

  for (const s of stakeholders) {
    if (!replacements.some(([from]) => from === s.name)) {
      replacements.push([s.name, pickPerson(usedNames)]);
    }
  }

  if (template.canonical.cto && !replacements.some(([from]) => from === template.canonical.cto)) {
    replacements.push([template.canonical.cto, pickPerson(usedNames)]);
  }
  if (template.canonical.champion && !replacements.some(([from]) => from === template.canonical.champion)) {
    replacements.push([template.canonical.champion, pickPerson(usedNames)]);
  }
  if (template.canonical.exec && !replacements.some(([from]) => from === template.canonical.exec)) {
    replacements.push([template.canonical.exec, pickPerson(usedNames)]);
  }

  // First names in emails / drafts
  replacements.push(['Alex', names.rep.split(' ')[0]]);
  replacements.push(['Maya', names.rep.split(' ')[0]]);
  replacements.push(['Sam', names.rep.split(' ')[0]]);

  return replacements.sort((a, b) => b[0].length - a[0].length);
}

function remapStakeholders(stakeholders, replacements, overrides = {}) {
  return applyDay0Overrides(
    stakeholders.map((s) => {
      const copy = { ...s, labels: [...(s.labels || [])] };
      copy.name = deepReplaceStrings(copy.name, replacements);
      copy.note = deepReplaceStrings(copy.note || '', replacements);
      return copy;
    }),
    overrides
  );
}

function remapComms(comms, replacements) {
  return comms.map((c) => ({
    ...c,
    summary: deepReplaceStrings(c.summary || '', replacements),
  }));
}

/**
 * Generate a fresh demo run with new company/rep/stakeholder names.
 */
export function generateDemoRun(activeDealIds, scenarios) {
  const runId = randomUUID().slice(0, 8);
  const usedCompanies = new Set();
  const usedReps = new Set();
  const usedNames = new Set();

  const repMap = {};
  const deals = {};
  const agentFixtures = {};
  const seededDeals = [];

  for (const dealId of activeDealIds) {
    const template = DEAL_TEMPLATES.find((d) => d.id === dealId);
    if (!template) continue;

    const scenario = scenarios.find((s) => s.deals.includes(dealId));
    const narrative = scenario?.narrative || template.narrative;

    const company = pick(COMPANIES, usedCompanies);
    const rep = pickRep(usedReps);
    const blocker = pickPerson(usedNames);

    const names = { company, rep, blocker };
    const replacements = buildReplacementMap(template, names, template.stakeholders, usedNames);

    repMap[dealId] = {
      rep_id: template.canonical.rep_id,
      rep_name: rep,
      deal_name: company,
    };

    const shiftDays = 7 + Math.floor(Math.random() * 28);
    let events = deepReplaceStrings(loadBaseEvents(dealId), replacements);
    events = shiftEventTimeline(events, shiftDays);
    const stakeholders = remapStakeholders(template.stakeholders, replacements, template.day0Overrides);
    const timeline_hops = buildTimelineHopsFromEvents(events, {
      narrative,
      dealName: company,
      repName: rep,
      competitors: template.competitors,
      stakeholders,
    });

    deals[dealId] = {
      id: dealId,
      name: company,
      arr: template.arr + Math.floor((Math.random() - 0.5) * 100000),
      stage: template.stage,
      close_date: template.close_date,
      lead_source: template.lead_source,
      competitors: template.competitors,
      notes: deepReplaceStrings(template.notes, replacements),
      stakeholders,
      relationships: template.relationships,
      comms: remapComms(template.comms, replacements),
      events,
      timeline_hops,
      narrative,
      timeline_shift_days: shiftDays,
    };

    agentFixtures[dealId] = buildAgentFixtures(template, replacements);
    seededDeals.push({ deal_id: dealId, event_count: deals[dealId].events.length, narrative, deal_name: company });
  }

  const run = {
    runId,
    createdAt: new Date().toISOString(),
    repMap,
    deals,
    agentFixtures,
    seededDeals,
    portfolioLabel: seededDeals.map((d) => d.deal_name).join(' · '),
  };

  setActiveDemoRun(run);
  return run;
}

export function getDealBaselinesForRun(activeDealIds) {
  const run = getActiveDemoRun();
  if (!run) return [];
  return activeDealIds.map((id) => run.deals[id]).filter(Boolean);
}

export { DEAL_TEMPLATES };
