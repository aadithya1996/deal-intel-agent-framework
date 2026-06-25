import { runGraphBuilderAgent } from './graph-builder.js';
import { runSentimentAgent } from './sentiment.js';
import { reactToCommunication } from './state-reactor.js';
import { runEmailDrafterAgent } from './email-drafter.js';
import { runAlertEngineAgent } from './alert-engine.js';
import { runLabelAgent } from './label-agent.js';
import { runCollateralAgent } from './collateral-rec.js';
import { runCommPlannerAgent } from './comm-planner.js';
import { llmCall, isOpenAiKeySet } from '../llm/client.js';

import { runDemoDataBuilderAgent } from './demo-data-builder.js';
import { getHitlFlowDoc, resumeAfterManagerFeedback } from './agent-pipeline.js';

export {
  runGraphBuilderAgent,
  runSentimentAgent,
  reactToCommunication,
  runEmailDrafterAgent,
  runAlertEngineAgent,
  runLabelAgent,
  runCollateralAgent,
  runCommPlannerAgent,
  runDemoDataBuilderAgent,
  getHitlFlowDoc,
  resumeAfterManagerFeedback,
  llmCall,
  isOpenAiKeySet
};

console.log('AI Orchestrator loaded successfully with 9 agents (+ demo builder & HITL pipeline).');
