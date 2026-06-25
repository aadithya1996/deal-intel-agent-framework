import { config } from '../config.js';
import { AGENT_MODEL_TIER } from './langgraph-prompts.js';

/** Per-million-token pricing (USD) for ROI audit logging. */
export const MODEL_PRICING_PER_M = {
  'gpt-4o-mini': { input: 0.15, output: 0.60 },
  'gpt-4o': { input: 2.50, output: 10.00 },
  'gpt-5': { input: 2.50, output: 10.00 },
  'gpt-4.1': { input: 2.00, output: 8.00 },
  'gpt-4.1-mini': { input: 0.40, output: 1.60 },
  'gpt-4.1-nano': { input: 0.10, output: 0.40 },
};

export function resolveModelForTier(tier) {
  const normalized = tier === 'rule' ? 'cheap' : tier;
  const models = config.llm.models;
  if (normalized === 'strong') return models.strong;
  if (normalized === 'standard') return models.standard;
  return models.cheap;
}

export function resolveAgentModel(agentName) {
  const override = config.llm.agentModels?.[agentName];
  if (override) return override;
  const tier = AGENT_MODEL_TIER[agentName] ?? 'cheap';
  if (tier === 'rule') return 'rule-based (no LLM)';
  return resolveModelForTier(tier);
}

export function estimateTokenCostUsd(model, inputTokens, outputTokens) {
  const pricing = MODEL_PRICING_PER_M[model] || MODEL_PRICING_PER_M['gpt-4o-mini'];
  return (inputTokens * pricing.input + outputTokens * pricing.output) / 1_000_000;
}

export function getAgentModelMap() {
  const tiers = ['cheap', 'standard', 'strong', 'rule'];
  const models = config.llm.models;
  return {
    tiers: {
      cheap: models.cheap,
      standard: models.standard,
      strong: models.strong,
      rule: 'rule-based (no LLM)',
    },
    agents: Object.fromEntries(
      Object.keys(AGENT_MODEL_TIER).map((name) => [
        name,
        { tier: AGENT_MODEL_TIER[name], model: resolveAgentModel(name) },
      ]),
    ),
  };
}
