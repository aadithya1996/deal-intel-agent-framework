import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

import { initDatabase } from './db/schema.js';
import { runSeed } from './db/seed.js';
import dealsRouter from './routes/deals.js';
import contactsRouter from './routes/contacts.js';
import graphRouter from './routes/graph.js';
import commsRouter from './routes/comms.js';
import emailRouter from './routes/email.js';
import collateralRouter from './routes/collateral.js';
import alertsRouter from './routes/alerts.js';
import metricsRouter from './routes/metrics.js';
import managerRouter from './routes/manager.js';
import demoRouter, { demoEvents } from './routes/demo.js';
import { restoreActiveDemoRun, startDemoSession, DEFAULT_DEMO_SCENARIO } from './lib/demo-session.js';
import errorHandler from './middleware/error-handler.js';
import { getConfigStatus } from './config.js';
import { getAgentModelMap } from './llm/model-router.js';
import { getLangGraphStatus } from './agents/langgraph/runner.js';

// Resolve paths
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootEnvPath = path.resolve(__dirname, '../.env');

// Load environment variables
dotenv.config({ path: rootEnvPath });

console.log(`Loaded environment from ${rootEnvPath}`);
console.log(`OpenAI API Key Set: ${!!process.env.OPENAI_API_KEY}`);

// Initialize SQLite schema
initDatabase();

// Seed database with demo data (runs on every startup for demo consistency)
runSeed();

if (!restoreActiveDemoRun()) {
  startDemoSession([DEFAULT_DEMO_SCENARIO]).then(() => {
    console.log('[DemoSession] Auto-started default demo on server boot');
  }).catch((err) => {
    console.error('[DemoSession] Auto-start failed:', err);
  });
}

const app = express();
const PORT = process.env.PORT || 4000;

// Middleware
app.use(cors());
app.use(express.json());

// Request logging middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// Mount Routes
app.use('/api/deals', dealsRouter);
app.use('/api', contactsRouter);
app.use('/api', graphRouter);
app.use('/api', commsRouter);
app.use('/api', collateralRouter);
app.use('/api', alertsRouter);
app.use('/api/metrics', metricsRouter);
app.use('/api/deals/:dealId/email', emailRouter);
app.use('/api/manager', managerRouter);
app.use('/api/demo', demoRouter);

import { startWorker, workerEvents } from './worker.js';

// Start background worker
startWorker();

// Health check endpoint
app.get('/api/health', (req, res) => {
  const cfg = getConfigStatus();
  res.json({
    status: 'OK',
    time: new Date().toISOString(),
    openAiKeySet: cfg.openai_key_set,
    langgraph: getLangGraphStatus(),
    agent_models: getAgentModelMap(),
    ...cfg,
  });
});

// SSE endpoint for realtime graph updates
app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Send initial connected event
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

  // Listen to worker events
  const onGraphUpdated = (data) => {
    res.write(`data: ${JSON.stringify({ type: 'graph_update', ...data })}\n\n`);
  };

  const onDemoAdvanced = (data) => {
    res.write(`data: ${JSON.stringify({ type: 'demo_advanced', ...data })}\n\n`);
  };

  const onHitlResumed = (data) => {
    res.write(`data: ${JSON.stringify({ type: 'hitl_resumed', ...data })}\n\n`);
  };

  const onLiveLaneProgress = (data) => {
    res.write(`data: ${JSON.stringify({ type: 'live_lane_progress', payload: data })}\n\n`);
  };

  const onDemoReset = (data) => {
    res.write(`data: ${JSON.stringify({ type: 'demo_reset', ...data })}\n\n`);
  };

  workerEvents.on('graphUpdated', onGraphUpdated);
  demoEvents.on('advanced', onDemoAdvanced);
  demoEvents.on('hitl_resumed', onHitlResumed);
  demoEvents.on('live_lane_progress', onLiveLaneProgress);
  demoEvents.on('demo_reset', onDemoReset);

  req.on('close', () => {
    workerEvents.off('graphUpdated', onGraphUpdated);
    demoEvents.off('advanced', onDemoAdvanced);
    demoEvents.off('hitl_resumed', onHitlResumed);
    demoEvents.off('live_lane_progress', onLiveLaneProgress);
    demoEvents.off('demo_reset', onDemoReset);
  });
});

// Error handling middleware (must be after all routes)
app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`NEXUS CRM Backend server is running on http://localhost:${PORT}`);
});
