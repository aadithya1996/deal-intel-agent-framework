import { llmCall } from '../llm/client.js';
import { resolveModelForTier } from '../llm/model-router.js';
import { getLangGraphPrompt } from '../llm/langgraph-prompts.js';

const PROMPT_HINTS = {
  slippage_detector: 'server/llm/langgraph-prompts.js → SLIPPAGE_DETECTOR / referee slippage section',
  rep_action_auditor: 'server/llm/langgraph-prompts.js → REP_ACTION_AUDITOR / referee rep_audit',
  calibration_critic: 'server/llm/langgraph-prompts.js → CALIBRATION_CRITIC',
  feedback_composer: 'server/llm/langgraph-prompts.js → FEEDBACK_COMPOSER',
  grounding: 'server/lib/stakeholder-grounding.js → preparePrimaryDraft',
  pipeline: 'server/evals/pipeline-eval.js + server/agents/langgraph/runner.js',
  gather: 'server/agents/context-gatherer.js',
};

function compactPayloadForJudge(payload) {
  const failedAssertions = [];
  for (const scenario of payload.scenarios || []) {
    for (const a of scenario.assertions || []) {
      if (!a.pass) {
        failedAssertions.push({
          scenario_id: scenario.scenario_id,
          id: a.id,
          agent: a.agent || a.scope,
          message: a.message,
        });
      }
    }
  }

  const failedPipeline = (payload.pipeline?.checks || [])
    .filter((c) => !c.pass)
    .map((c) => ({
      id: c.id,
      dimension: c.dimension,
      message: c.message,
    }));

  return {
    mode: payload.mode,
    deal_id: payload.deal_id,
    total_agent_runs: payload.total_agent_runs,
    agent_run_history: payload.agent_run_history,
    run: payload.run
      ? {
          id: payload.run.id,
          lane: payload.run.lane,
          trigger_reason: payload.run.trigger_reason,
          status: payload.run.status,
        }
      : null,
    summary: payload.summary,
    overall_score: payload.overall_score,
    pipeline: payload.pipeline
      ? {
          overall_score: payload.pipeline.overall_score,
          pass: payload.pipeline.pass,
          dimensions: Object.fromEntries(
            Object.entries(payload.pipeline.dimensions || {}).map(([k, v]) => [
              k,
              { score: v.score, passed: v.passed, total: v.total },
            ]),
          ),
        }
      : null,
    golden_scenarios: (payload.scenarios || []).map((s) => ({
      scenario_id: s.scenario_id,
      description: s.description,
      pass: s.summary?.pass,
      score: `${s.summary?.passed}/${s.summary?.total}`,
      prepared_draft_to: s.prepared_draft?.to || null,
    })),
    failed_assertions: failedAssertions,
    failed_pipeline_checks: failedPipeline,
  };
}

function ruleBasedJudge(payload) {
  const compact = compactPayloadForJudge(payload);
  const isRetro = compact.run?.lane === 'retro';
  const whatToChange = [];
  const whatNotToChange = [];

  for (const a of compact.failed_assertions) {
    const hint = PROMPT_HINTS[a.agent] || PROMPT_HINTS.grounding;
    whatToChange.push({
      area: a.agent || 'assertion',
      priority: a.id.includes('draft') || a.id.includes('self') ? 'high' : 'medium',
      reason: a.message,
      suggested_action: `Review ${hint}; fix assertion ${a.id} in scenario ${a.scenario_id}`,
    });
  }

  for (const c of compact.failed_pipeline_checks) {
    if (isRetro && ['gather_node_complete', 'composer_kind_matches_critic', 'pipeline_node_order', 'hitl_gate_paused'].includes(c.id)) {
      whatNotToChange.push({
        area: `pipeline check: ${c.id}`,
        reason: 'Retro lane runs loss_rca + learning_synthesizer only — live-lane pipeline checks are not applicable. Do not change live-lane prompts based on these failures.',
      });
      continue;
    }
    whatToChange.push({
      area: c.dimension || 'pipeline',
      priority: c.id.includes('hitl') ? 'high' : 'medium',
      reason: c.message,
      suggested_action: `Inspect ${PROMPT_HINTS.pipeline || 'pipeline-eval.js'} — failed check ${c.id}`,
    });
  }

  if (compact.summary?.golden_pass) {
    whatNotToChange.push({
      area: 'Golden routing invariants',
      reason: 'All matched golden scenarios passed — multithread recipient, critic kind, and citation rules are intact for this run.',
    });
  }

  if (isRetro) {
    whatNotToChange.push({
      area: 'Live-lane referee / critic / composer prompts',
      reason: 'This eval run is from the retro lane (deal close). Pipeline dimension failures here reflect missing live graph trace, not broken HITL drafts.',
    });
  }

  const pipelineScore = compact.pipeline?.overall_score ?? 100;
  const goldenRate = compact.summary?.scenarios
    ? Math.round((compact.summary.scenarios_passed / compact.summary.scenarios) * 100)
    : 100;

  const strengths = [];
  const weaknesses = [];

  if (compact.summary?.golden_pass) {
    strengths.push('Golden routing invariants passed — multithread recipient, critic kind, and citation rules held for matched scenarios.');
  }
  if (compact.summary?.pass) {
    strengths.push('Overall eval passed — goldens and applicable pipeline checks are green for this run.');
  }
  if (isRetro && compact.summary?.golden_pass) {
    strengths.push('Retro lane completed loss RCA and learning synthesis without breaking golden invariants.');
  }
  if (!isRetro && pipelineScore >= 80) {
    strengths.push(`Live-lane pipeline scored ${pipelineScore}% — gather → referee → critic → compose handoffs are healthy.`);
  }

  for (const a of compact.failed_assertions.slice(0, 3)) {
    weaknesses.push(`${a.id}: ${a.message}`);
  }
  for (const c of compact.failed_pipeline_checks.filter((x) => !(isRetro && ['gather_node_complete', 'composer_kind_matches_critic', 'pipeline_node_order', 'hitl_gate_paused'].includes(x.id))).slice(0, 3)) {
    weaknesses.push(`${c.id} (${c.dimension}): ${c.message}`);
  }
  if (isRetro && compact.failed_pipeline_checks.length && compact.summary?.golden_pass) {
    weaknesses.push('Retro run shows expected live-lane pipeline check failures — not actionable for HITL prompts.');
  }

  const noChangesReason = whatToChange.length === 0
    ? (compact.summary?.pass
      ? 'All golden routing invariants passed and no actionable live-lane failures remain. Continue with current prompts and fixtures for the next demo cycle.'
      : isRetro && compact.summary?.golden_pass
        ? 'Goldens passed on retro close; remaining pipeline failures reflect retro-lane scope — no live-lane prompt changes recommended.'
        : null)
    : null;

  return {
    agent: 'eval_judge',
    model: 'rule-based (simulated)',
    overall_assessment: compact.summary?.pass
      ? 'Rule-based review: eval passed. Goldens and pipeline checks are green for this run. No prompt or fixture changes are recommended before the next demo.'
      : isRetro && compact.summary?.golden_pass
        ? 'Rule-based review: goldens passed but pipeline score is low because this is a retro-lane run without live graph trace. Focus changes on retro agents only if needed.'
        : 'Rule-based review: one or more checks failed. See targeted change list below.',
    scores: {
      pipeline_quality: pipelineScore,
      golden_alignment: goldenRate,
      prompt_health: compact.failed_assertions.length === 0 ? 85 : Math.max(20, 85 - compact.failed_assertions.length * 15),
      system_readiness: compact.summary?.pass ? 90 : Math.max(30, Math.round((pipelineScore + goldenRate) / 2)),
    },
    strengths,
    weaknesses,
    what_to_change: whatToChange.slice(0, 8),
    what_not_to_change: whatNotToChange.slice(0, 6),
    no_changes_reason: noChangesReason,
    lane_note: isRetro
      ? 'Retro lane — pipeline handoff checks expect live-lane LangGraph nodes and will fail by design.'
      : 'Live lane — pipeline checks reflect gather → referee → critic → compose → hitl_gate.',
  };
}

export async function runEvalJudge(payload, { dealId = null } = {}) {
  const compact = compactPayloadForJudge(payload);
  const systemPrompt = getLangGraphPrompt('eval_judge');
  const userPrompt = JSON.stringify(compact, null, 2);
  const model = resolveModelForTier('strong');

  try {
    const raw = await llmCall({
      systemPrompt,
      userPrompt,
      responseFormat: 'json',
      temperature: 0.2,
      dealId: dealId || payload.deal_id,
      agentType: 'eval_judge',
      model,
    });
    const parsed = JSON.parse(raw);
    parsed.model = model;
    return parsed;
  } catch (err) {
    console.warn('[EvalJudge] LLM judge failed, using rule-based fallback:', err.message);
    return ruleBasedJudge(payload);
  }
}
