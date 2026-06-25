import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { preparePrimaryDraft } from '../lib/stakeholder-grounding.js';
import { runAllAssertions } from './assertions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '../../packages/fixtures/llm');

export function loadFixture(fileName) {
  const filePath = path.join(FIXTURES_DIR, fileName);
  return JSON.parse(readFileSync(filePath, 'utf-8'));
}

export function buildAgentOutputs(fixture, overrides = {}) {
  return {
    slippage_detector: overrides.slippage_detector || fixture.slippage_detector,
    rep_action_auditor: overrides.rep_action_auditor || fixture.rep_action_auditor,
    calibration_critic: overrides.calibration_critic || fixture.calibration_critic,
    feedback_composer: overrides.feedback_composer || fixture.feedback_composer,
  };
}

export function evaluateScenario(golden, options = {}) {
  const fixture = options.fixture || loadFixture(golden.fixture_file);
  const agents = buildAgentOutputs(fixture, options.agentOverrides || {});
  const critic = agents.calibration_critic;
  const composer = agents.feedback_composer;
  const slippage = agents.slippage_detector;
  const repAudit = agents.rep_action_auditor;
  const context = options.inputContext || golden.input_context;
  const dealId = golden.deal_id || context.deal_id;

  const preparedDraft = preparePrimaryDraft(
    dealId,
    composer?.primary_draft,
    context,
    { critic, composer, slippage },
  );

  const assertionResults = runAllAssertions(golden.assertions, {
    agents,
    context,
    critic,
    composer,
    slippage,
    repAudit,
    preparedDraft,
  });

  const passed = assertionResults.filter((r) => r.pass).length;
  const failed = assertionResults.filter((r) => !r.pass).length;

  return {
    scenario_id: golden.scenario_id,
    description: golden.description,
    fixture_file: golden.fixture_file,
    source: options.source || 'fixture',
    agents: {
      slippage_detector: { present: !!slippage },
      rep_action_auditor: { present: !!repAudit },
      calibration_critic: { present: !!critic },
      feedback_composer: { present: !!composer },
    },
    prepared_draft: preparedDraft,
    assertions: assertionResults,
    summary: {
      total: assertionResults.length,
      passed,
      failed,
      pass: failed === 0,
    },
  };
}

export function matchGoldenToRun(golden, runMeta) {
  if (golden.match?.deal_id && runMeta.deal_id !== golden.match.deal_id) {
    return false;
  }
  const patterns = golden.match?.trigger_patterns || [];
  if (!patterns.length) return true;
  const haystack = `${runMeta.trigger_reason || ''} ${runMeta.beat_kind || ''}`.toLowerCase();
  return patterns.some((p) => haystack.includes(String(p).toLowerCase()));
}
