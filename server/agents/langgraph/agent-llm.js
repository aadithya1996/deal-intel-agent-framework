import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { llmCall } from '../../llm/client.js';
import { isLiveLlmMode } from '../../config.js';
import { getLangGraphPrompt } from '../../llm/langgraph-prompts.js';
import { resolveAgentModel } from '../../llm/model-router.js';
import { getAgentFixture } from '../../lib/demo-run-context.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_BY_DEAL = {
  'deal-acme-corp': 'live-lane-acme-priya.json',
  'deal-cloudsync': 'live-lane-cloudsync-legal.json',
  'deal-techflow': 'live-lane-techflow-sponsor.json',
};

const fixtureCache = new Map();

function getFixture(dealId) {
  const fileName = FIXTURE_BY_DEAL[dealId] || FIXTURE_BY_DEAL['deal-acme-corp'];
  if (!fixtureCache.has(fileName)) {
    const filePath = path.resolve(__dirname, '../../../packages/fixtures/llm', fileName);
    fixtureCache.set(fileName, JSON.parse(readFileSync(filePath, 'utf-8')));
  }
  return fixtureCache.get(fileName);
}

const AGENT_FIXTURE_KEYS = {
  referee: 'referee',
  slippage_detector: 'slippage_detector',
  rep_action_auditor: 'rep_action_auditor',
  calibration_critic: 'calibration_critic',
  feedback_composer: 'feedback_composer',
  loss_rca: 'loss_rca',
  learning_synthesizer: 'learning_synthesizer',
};

const HEALTHY_REFEREE = {
  agent: 'referee',
  verdict: 'healthy',
  summary: 'No material slippage in this ingest window — monitoring continues',
  stakeholder_profiles: [],
  slippage: {
    agent: 'slippage_detector',
    verdict: 'healthy',
    severity: null,
    confidence: 0.55,
    summary: 'No stage/evidence divergence detected in new events',
    symptoms: [],
  },
  rep_audit: {
    agent: 'rep_action_auditor',
    verdict: 'no_issue',
    skipped: true,
    summary: 'Skipped — slippage healthy',
    flagged_gaps: [],
  },
  issue_tracking: {
    prior_open_issues: [],
    resolved: [],
    still_open: [],
    new_issues: [],
    combined_task: null,
  },
};

function buildRefereeFromLegacyFixture(fixture) {
  if (fixture?.referee) return fixture.referee;
  if (!fixture?.slippage_detector) return HEALTHY_REFEREE;
  return {
    agent: 'referee',
    summary: fixture.slippage_detector.summary,
    stakeholder_profiles: fixture.stakeholder_profiles || [],
    slippage: fixture.slippage_detector,
    rep_audit: fixture.rep_action_auditor || {
      verdict: 'no_issue',
      skipped: fixture.slippage_detector.verdict === 'healthy',
      flagged_gaps: [],
    },
    issue_tracking: fixture.issue_tracking || {
      still_open: [],
      new_issues: fixture.slippage_detector.verdict === 'slipping'
        ? [{ summary: fixture.slippage_detector.summary }]
        : [],
      resolved: [],
      combined_task: null,
    },
  };
}

export async function runLangGraphAgent(agentName, userPrompt, dealId, options = {}) {
  if (!isLiveLlmMode()) {
    const fixture = getAgentFixture(dealId, {
      beatKind: options.beatKind,
      triggerReason: options.triggerReason,
    }) || getFixture(dealId);

    if (agentName === 'referee') {
      return buildRefereeFromLegacyFixture(fixture);
    }

    if (agentName === 'deal_health_analyzer') {
      return {
        agent: 'deal_health_analyzer',
        deal_health_status: 'monitoring',
        summary: 'Health check complete (simulated)',
      };
    }

    if (agentName === 'loss_rca' || agentName === 'learning_synthesizer') {
      const key = AGENT_FIXTURE_KEYS[agentName];
      if (key && fixture?.[key]) return fixture[key];
    }

    const key = AGENT_FIXTURE_KEYS[agentName];
    if (key && fixture?.[key]) return fixture[key];
  }

  const systemPrompt = getLangGraphPrompt(agentName);
  const model = resolveAgentModel(agentName);

  const raw = await llmCall({
    systemPrompt,
    userPrompt,
    responseFormat: 'json',
    temperature: 0.2,
    dealId,
    agentType: agentName,
    model,
  });
  return JSON.parse(raw);
}
