#!/usr/bin/env node
/**
 * Agent eval runner — golden assertions + pipeline dimensions.
 *
 * Usage:
 *   npm run eval:agents              # fixture baseline (CI)
 *   npm run eval:agents:latest       # latest DB run
 */
import { runAgentEvalForDeal, runGoldenEvals } from '../server/evals/run-service.js';
import { buildReportPayload, writeReports } from '../server/evals/report.js';
import { getLatestAgentRun, getBestLiveRunForPipelineEval } from '../server/evals/db-loader.js';

function parseArgs(argv) {
  return {
    latestRun: argv.includes('--latest-run') || argv.includes('--from-db'),
  };
}

function runFixtureBaseline() {
  const startedAt = new Date().toISOString();
  const results = runGoldenEvals({ source: 'fixture-baseline' });
  const payload = buildReportPayload({
    mode: 'fixture-baseline',
    results,
    startedAt,
    finishedAt: new Date().toISOString(),
  });
  payload.pipeline = {
    dimensions: {},
    overall_score: 100,
    pass: true,
    checks: [],
    note: 'Pipeline dimensions apply to live runs only',
  };
  return payload;
}

function printSummary(payload) {
  const { summary } = payload;
  console.log('');
  console.log(`Agent eval: ${summary.pass ? 'PASS' : 'FAIL'}`);
  console.log(`  Scenarios: ${summary.scenarios_passed}/${summary.scenarios}`);
  console.log(`  Assertions: ${summary.assertions_passed}/${summary.assertions}`);
  if (payload.pipeline?.overall_score != null && payload.mode !== 'fixture-baseline') {
    console.log(`  Pipeline score: ${payload.pipeline.overall_score}%`);
  }
  for (const scenario of payload.scenarios || []) {
    const status = scenario.summary.pass ? 'PASS' : 'FAIL';
    console.log(`  [${status}] ${scenario.scenario_id} (${scenario.source}) — ${scenario.summary.passed}/${scenario.summary.total}`);
    if (!scenario.summary.pass) {
      for (const a of scenario.assertions.filter((x) => !x.pass)) {
        console.log(`         ✗ ${a.id}: ${a.message}`);
      }
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  let payload;
  if (args.latestRun) {
    const run = getLatestAgentRun();
    if (!run) {
      console.error('No deal_agent_runs rows found — advance the timeline first.');
      process.exit(1);
    }
    const evalRun = getBestLiveRunForPipelineEval(run.deal_id) || run;
    payload = await runAgentEvalForDeal(run.deal_id, { runId: evalRun.id, writeReport: true, mode: 'latest-run' });
  } else {
    payload = runFixtureBaseline();
    const paths = writeReports(payload);
    payload.report_paths = paths;
  }

  if (args.latestRun && !payload.report_paths) {
    payload.report_paths = writeReports(payload);
  }

  printSummary(payload);
  if (payload.report_paths) {
    console.log('');
    console.log(`Report: ${payload.report_paths.mdPath}`);
    console.log(`JSON:   ${payload.report_paths.latestJsonPath}`);
  }

  if (!payload.summary.pass) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
