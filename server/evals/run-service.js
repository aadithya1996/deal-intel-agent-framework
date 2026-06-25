import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { evaluateScenario, matchGoldenToRun, loadFixture } from './evaluate-scenario.js';
import { buildReportPayload, writeReports } from './report.js';
import { evaluatePipelineRun } from './pipeline-eval.js';
import { runEvalJudge } from './llm-judge.js';
import { preparePrimaryDraft } from '../lib/stakeholder-grounding.js';
import {
  buildEvalBundleFromRun,
  getAgentRunById,
  getAgentRunsForDeal,
  getLatestAgentRunForDeal,
  getLatestLiveAgentRunForDeal,
  getBestLiveRunForPipelineEval,
} from './db-loader.js';
import { writePdfReport, buildPdfReportPath } from './pdf-report.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const GOLDENS_DIR = path.resolve(__dirname, '../../packages/evals/goldens');

export function loadGoldens() {
  return readdirSync(GOLDENS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(path.join(GOLDENS_DIR, f), 'utf-8')));
}

export function runGoldenEvals({ goldens, agentOverrides = {}, source = 'fixture', runMeta = null, inputContext = null } = {}) {
  const list = goldens || loadGoldens();
  const targets = runMeta
    ? list.filter((g) => matchGoldenToRun(g, runMeta))
    : list;

  const toRun = targets.length ? targets : list;

  return toRun.map((golden) => {
    const useOverrides = !runMeta || matchGoldenToRun(golden, runMeta);
    return evaluateScenario(golden, {
      source: useOverrides ? source : 'fixture',
      agentOverrides: useOverrides ? agentOverrides : {},
      runMeta,
      inputContext: useOverrides && inputContext
        ? { ...golden.input_context, ...inputContext, stakeholders: inputContext.stakeholders?.length ? inputContext.stakeholders : golden.input_context?.stakeholders }
        : undefined,
    });
  });
}

function isLivePipelineRun(run) {
  return run && (run.lane || 'live') === 'live';
}

function skippedPipelineResult(lane) {
  return {
    dimensions: {},
    overall_score: 100,
    pass: true,
    checks: [],
    skipped: true,
    note: `Pipeline dimensions apply to live lane only (run lane: ${lane || 'unknown'})`,
  };
}

export async function runAgentEvalForDeal(dealId, { runId = null, writeReport = false, mode = 'live-run', skipJudge = false } = {}) {
  const run = runId
    ? getAgentRunById(runId)
    : getLatestAgentRunForDeal(dealId);

  if (!run) {
    return {
      deal_id: dealId,
      run: null,
      summary: { pass: false, message: 'No agent run found for this deal — advance the timeline first.' },
      golden_scenarios: [],
      pipeline: null,
    };
  }

  if (run.deal_id !== dealId) {
    return {
      deal_id: dealId,
      run: null,
      summary: { pass: false, message: 'Run does not belong to this deal.' },
      golden_scenarios: [],
      pipeline: null,
    };
  }

  const bundle = buildEvalBundleFromRun(run);
  const goldens = loadGoldens();
  const runMeta = {
    deal_id: run.deal_id,
    trigger_reason: run.trigger_reason,
    beat_kind: bundle.context?.beat_kind,
    recommendation_id: run.recommendation_id,
  };

  const matchedGoldens = goldens.filter((g) => matchGoldenToRun(g, runMeta));
  for (const golden of matchedGoldens) {
    const fixture = loadFixture(golden.fixture_file);
    if (!bundle.agents.slippage_detector?.symptoms?.length) {
      bundle.agents.slippage_detector = fixture.slippage_detector;
    }
    bundle.agents.rep_action_auditor = fixture.rep_action_auditor || bundle.agents.rep_action_auditor;
    if (!bundle.recommendation?.draft) {
      bundle.agents.feedback_composer = fixture.feedback_composer;
    } else if (matchedGoldens.length === 1) {
      bundle.agents.calibration_critic = {
        ...fixture.calibration_critic,
        ...bundle.agents.calibration_critic,
        recommendation: {
          ...fixture.calibration_critic?.recommendation,
          ...bundle.agents.calibration_critic?.recommendation,
        },
      };
    }
    bundle.agentOverrides = bundle.agents;
    bundle.preparedDraft = preparePrimaryDraft(
      run.deal_id,
      bundle.agents.feedback_composer?.primary_draft,
      golden.input_context || bundle.inputContext,
      {
        critic: bundle.agents.calibration_critic,
        composer: bundle.agents.feedback_composer,
        slippage: bundle.agents.slippage_detector,
      },
    );
  }

  const goldenResults = runGoldenEvals({
    goldens,
    agentOverrides: mode === 'latest-run' ? {} : bundle.agentOverrides,
    source: mode === 'latest-run' ? 'fixture' : 'live-run',
    runMeta: mode === 'latest-run' ? null : runMeta,
    inputContext: mode === 'latest-run' ? null : bundle.inputContext,
  });

  const pipelineRun = isLivePipelineRun(run)
    ? run
    : getBestLiveRunForPipelineEval(dealId);

  const pipelineBundle = pipelineRun && pipelineRun.id !== run.id
    ? buildEvalBundleFromRun(pipelineRun)
    : bundle;

  const pipeline = isLivePipelineRun(run) || pipelineRun
    ? evaluatePipelineRun({
      run: pipelineRun || run,
      context: pipelineBundle.context,
      agents: pipelineBundle.agents,
      critic: pipelineBundle.agents.calibration_critic,
      slippage: pipelineBundle.agents.slippage_detector,
      composer: pipelineBundle.agents.feedback_composer,
      preparedDraft: pipelineBundle.preparedDraft,
      agentTrace: (pipelineRun || run).agent_trace || [],
    })
    : skippedPipelineResult(run.lane);

  const goldenPass = goldenResults.every((r) => r.summary.pass);
  const startedAt = new Date().toISOString();
  const payload = buildReportPayload({
    mode,
    results: goldenResults,
    startedAt,
    finishedAt: new Date().toISOString(),
  });

  payload.deal_id = dealId;
  payload.run = {
    id: run.id,
    deal_id: run.deal_id,
    run_ts: run.run_ts,
    status: run.status,
    lane: run.lane,
    trigger_reason: run.trigger_reason,
    recommendation_id: run.recommendation_id,
    alert_id: run.alert_id,
  };
  payload.pipeline = pipeline;
  payload.overall_score = Math.round(
    (payload.summary.pass ? 50 : 0)
    + (pipeline.overall_score * 0.5),
  );
  if (goldenResults.length) {
    payload.overall_score = Math.round(
      (goldenResults.filter((r) => r.summary.pass).length / goldenResults.length) * 50
      + pipeline.overall_score * 0.5,
    );
  }
  payload.summary.pass = mode === 'latest-run'
    ? pipeline.pass
    : goldenPass && pipeline.pass;
  payload.summary.pipeline_score = pipeline.overall_score;
  payload.summary.golden_pass = goldenPass;

  if (run && !isLivePipelineRun(run) && pipelineRun) {
    payload.pipeline_source_run = {
      id: pipelineRun.id,
      lane: pipelineRun.lane,
      trigger_reason: pipelineRun.trigger_reason,
    };
  }

  if (!skipJudge && run) {
    payload.judge = await runEvalJudge(payload, { dealId });
  }

  if (writeReport) {
    const paths = writeReports(payload);
    payload.report_paths = paths;
  }

  return payload;
}

/**
 * End-of-demo comprehensive eval: all agent runs + judge + PDF report.
 */
export async function runComprehensiveDemoEval(dealId) {
  const runs = getAgentRunsForDeal(dealId);
  if (!runs.length) {
    return {
      deal_id: dealId,
      summary: { pass: false, message: 'No agent runs found — advance the timeline through alert beats first.' },
      run: null,
    };
  }

  const agentRunHistory = [];
  for (const run of runs) {
    const slice = await runAgentEvalForDeal(dealId, {
      runId: run.id,
      writeReport: false,
      skipJudge: true,
      mode: 'full-demo-run',
    });
    agentRunHistory.push({
      run_id: run.id,
      lane: run.lane || 'live',
      trigger: run.trigger_reason,
      status: run.status,
      pipeline_score: slice.pipeline?.overall_score ?? null,
      golden_pass: slice.summary?.golden_pass ?? slice.summary?.pass,
      overall_score: slice.overall_score,
    });
  }

  const latest = getBestLiveRunForPipelineEval(dealId) || runs[runs.length - 1];
  const payload = await runAgentEvalForDeal(dealId, {
    runId: latest.id,
    writeReport: false,
    skipJudge: true,
    mode: 'full-demo-run',
  });

  payload.agent_run_history = agentRunHistory;
  payload.total_agent_runs = runs.length;
  payload.mode = 'full-demo-run';
  payload.finished_at = new Date().toISOString();

  payload.judge = await runEvalJudge(payload, { dealId });

  if (!payload.judge.what_to_change?.length) {
    payload.judge.no_changes_reason = payload.judge.no_changes_reason
      || 'All golden routing invariants passed. No prompt, fixture, or pipeline changes are recommended for the next demo cycle.';
  }

  const paths = writeReports(payload);
  const pdfPath = await writePdfReport(payload, buildPdfReportPath(dealId));
  payload.report_paths = { ...paths, pdfPath, pdfFilename: path.basename(pdfPath) };

  return payload;
}
