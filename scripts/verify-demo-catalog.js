#!/usr/bin/env node
/**
 * Verify demo catalog fixtures + architecture expectations.
 * Usage: node scripts/verify-demo-catalog.js
 */
import { readFileSync, readdirSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '../packages/fixtures/deals');
const ROOT = path.resolve(__dirname, '..');

const AGENT_ONLY = new Set([
  'alert_raised',
  'recommendation_made',
  'loss_rca',
  'pattern_written',
  'manager_feedback',
]);

function loadDealFixtures() {
  return readdirSync(FIXTURES_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const raw = JSON.parse(readFileSync(path.join(FIXTURES_DIR, f), 'utf-8'));
      return { file: f, ...raw };
    });
}

function countByType(events) {
  const counts = {};
  for (const e of events) {
    counts[e.event_type] = (counts[e.event_type] || 0) + 1;
  }
  return counts;
}

function checkArchitectureFiles() {
  const required = [
    'server/lib/deal-agent-state.js',
    'server/lib/deal-health-check.js',
    'server/agents/retro-lane-runner.js',
    'src/manager/agent-timeline-panel.js',
  ];
  const missing = required.filter((f) => !existsSync(path.join(ROOT, f)));
  if (missing.length) {
    return [`Missing architecture files: ${missing.join(', ')}`];
  }
  const prompts = readFileSync(path.join(ROOT, 'server/llm/langgraph-prompts.js'), 'utf-8');
  if (!prompts.includes('DEAL_REFEREE_SYSTEM_PROMPT')) {
    return ['Missing DEAL_REFEREE prompt in langgraph-prompts.js'];
  }
  const graph = readFileSync(path.join(ROOT, 'server/agents/langgraph/live-lane-graph.js'), 'utf-8');
  if (graph.includes("addNode('stakeholder_risk_scan'")) {
    return ['live-lane-graph.js still contains legacy stakeholder_risk_scan node'];
  }
  if (!graph.includes("addNode('deal_referee'")) {
    return ['live-lane-graph.js missing deal_referee node'];
  }
  return [];
}

const deals = loadDealFixtures();
let totalEvents = 0;
let totalAlerts = 0;
let totalClosedLost = 0;
let totalLossRca = 0;
let totalPatternWritten = 0;
const issues = [...checkArchitectureFiles()];

for (const deal of deals) {
  const events = deal.events || [];
  totalEvents += events.length;

  const alerts = events.filter((e) => e.event_type === 'alert_raised');
  const recs = events.filter((e) => e.event_type === 'recommendation_made');
  const closed = events.filter((e) => e.event_type === 'deal_closed_lost');
  const rca = events.filter((e) => e.event_type === 'loss_rca');
  const patterns = events.filter((e) => e.event_type === 'pattern_written');

  totalAlerts += alerts.length;
  totalClosedLost += closed.length;
  totalLossRca += rca.length;
  totalPatternWritten += patterns.length;

  if (alerts.length !== 2) {
    issues.push(`${deal.deal_id}: expected 2 alert_raised beats, got ${alerts.length}`);
  }
  if (recs.length !== 2) {
    issues.push(`${deal.deal_id}: expected 2 recommendation_made beats, got ${recs.length}`);
  }
  if (closed.length !== 1) {
    issues.push(`${deal.deal_id}: expected 1 deal_closed_lost, got ${closed.length}`);
  }
  if (rca.length !== 1 || patterns.length !== 1) {
    issues.push(`${deal.deal_id}: expected 1 loss_rca + 1 pattern_written`);
  }

  const alertTs = alerts.map((a) => a.ts).sort();
  if (alertTs.length === 2 && alertTs[0] >= alertTs[1]) {
    issues.push(`${deal.deal_id}: alert beats must be chronological`);
  }

  console.log(`\n${deal.deal_name || deal.deal_id} (${deal.file})`);
  console.log(`  events: ${events.length}`);
  console.log(`  alert beats: ${alerts.map((a) => a.payload?.kind || a.payload?.summary?.slice(0, 40)).join(' → ')}`);
  console.log(`  types:`, countByType(events));
}

const liveReplayEvents = deals.reduce((sum, d) => {
  return sum + (d.events || []).filter((e) => !AGENT_ONLY.has(e.event_type)).length;
}, 0);

console.log('\n--- Portfolio totals ---');
console.log(`  catalog events (all): ${totalEvents}`);
console.log(`  timeline-replay events (excl agent-only): ${liveReplayEvents}`);
console.log(`  alert_raised (catalog beats): ${totalAlerts}`);
console.log(`  deal_closed_lost: ${totalClosedLost}`);
console.log(`  loss_rca (retro templates): ${totalLossRca}`);
console.log(`  pattern_written (retro templates): ${totalPatternWritten}`);

console.log('\n--- Architecture ---');
console.log('  Live lane: gather → referee → critic → compose → HITL');
console.log('  Triggers: one referee run per deal per timeline advance (ingested batch)');
console.log('  Retro: retro-lane-runner on deal_closed_* (not mid-deal)');

if (totalEvents < 95) {
  issues.push(`Expected ≥95 catalog events, got ${totalEvents}`);
}

if (totalClosedLost !== 3) {
  issues.push(`Expected 3 closed deals, got ${totalClosedLost}`);
}

if (totalAlerts !== 6) {
  issues.push(`Expected 6 alert beats (2 per deal), got ${totalAlerts}`);
}

if (issues.length) {
  console.error('\n❌ Verification failed:');
  issues.forEach((i) => console.error(`  - ${i}`));
  process.exit(1);
}

console.log('\n✅ Demo catalog + architecture verification passed');
