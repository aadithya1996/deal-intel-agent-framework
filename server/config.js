/**
 * Central configuration — read from .env at server startup.
 *
 * Required for LIVE agent calls:
 *   OPENAI_API_KEY  — OpenAI API key (gpt-4o-mini used by default)
 *
 * Optional:
 *   LLM_MODE        — simulated | live  (default: simulated)
 *   PORT            — API port (default 4000)
 *   LANGSMITH_API_KEY — tracing only; not required for demo
 *
 * NOT required for this Node demo:
 *   LangGraph API key — LangGraph is a library, not a hosted API.
 *   Production target uses Python LangGraph + langgraph-checkpoint-postgres.
 */

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function loadConfig() {
  const cheap = process.env.OPENAI_MODEL_CHEAP || process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const standard = process.env.OPENAI_MODEL_STANDARD || cheap;
  const strong = process.env.OPENAI_MODEL_STRONG || 'gpt-4o';

  return {
    port: parseInt(process.env.PORT || '4000', 10),
    llm: {
      mode: (process.env.LLM_MODE || 'simulated').toLowerCase(),
      openaiApiKey: process.env.OPENAI_API_KEY || process.env.VITE_OPENAI_API_KEY || '',
      model: process.env.OPENAI_MODEL || cheap,
      models: { cheap, standard, strong },
      /** Per-agent overrides — referee + eval judge default to gpt-4o (strong tier). */
      agentModels: {
        referee: process.env.OPENAI_MODEL_REFEREE || strong,
        eval_judge: process.env.OPENAI_MODEL_EVAL_JUDGE || strong,
      },
    },
    langsmith: {
      apiKey: process.env.LANGSMITH_API_KEY || '',
      project: process.env.LANGSMITH_PROJECT || 'deal-intelligence-demo',
    },
    demo: {
      liveLaneEnabled: process.env.LIVE_LANE_ENABLED !== 'false',
      syncAgentsOnTimeline: process.env.SYNC_AGENTS_ON_TIMELINE !== 'false',
      /** Manager console timeline slider: Day 0 + exactly this many ingest hops */
      timelineHops: parseInt(process.env.DEMO_TIMELINE_HOPS || '4', 10),
    },
  };
}

export const config = loadConfig();

export function isLiveLlmMode() {
  const key = config.llm.openaiApiKey;
  return (
    config.llm.mode === 'live' &&
    !!key &&
    key !== 'your_openai_api_key_here' &&
    key.length > 20
  );
}

export function getConfigStatus() {
  return {
    llm_mode: config.llm.mode,
    live_llm_active: isLiveLlmMode(),
    openai_key_set: !!config.llm.openaiApiKey && config.llm.openaiApiKey.length > 20,
    openai_model: config.llm.model,
    model_tiers: config.llm.models,
    langsmith_tracing: !!config.langsmith.apiKey,
    live_lane_enabled: config.demo.liveLaneEnabled,
    sync_agents_on_timeline: config.demo.syncAgentsOnTimeline,
    hitl_flow: 'live_lane_hitl_gate',
    langgraph_engine: '@langchain/langgraph',
    langgraph_checkpointer: 'SqliteSaver',
    langgraph_note: 'Live lane runs via LangGraph StateGraph with interrupt() at hitl_gate',
  };
}
