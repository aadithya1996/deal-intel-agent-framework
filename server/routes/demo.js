import { Router } from 'express';
import db from '../db/database.js';
import { runDemoDataBuilderAgent, listDemoNarratives } from '../agents/demo-data-builder.js';
import { getHitlFlowDoc } from '../agents/agent-pipeline.js';
import { runLiveLaneGraph, runLiveLaneGraphStream } from '../agents/live-lane-runner.js';
import { config } from '../config.js';
import { processEvent } from '../lib/hitl-ingest.js';
import { demoEvents } from '../lib/demo-events.js';
import { getDemoDeals, listDemoScenarios, startDemoSession, dealToRunInfo } from '../lib/demo-session.js';
import { listRandomPool } from '../lib/demo-scenario-picker.js';
import { getActiveDemoRun } from '../lib/demo-run-context.js';
import {
  getCatalogEventsInWindow,
  getCatalogTimelineBounds,
  getCatalogMarkers,
  getCatalogIngestTimestamps,
  getCatalogHopPlan,
  getAgentTriggersInWindow,
  partitionCatalogEvents,
  catalogRowToEvent,
  materializeAndIngestCatalogEvent,
  resolveAdvanceToTs,
} from '../lib/demo-catalog.js';
import {
  deriveIngestTriggers,
} from '../lib/timeline-risk-triggers.js';
import {
  isTimelineAgentSyncEnabled,
  runTimelineSyncedAgents,
  buildDealTriggerContext,
} from '../lib/timeline-agent-sync.js';
import { runRetroLaneForClosedDeals } from '../agents/retro-lane-runner.js';
import { runComprehensiveDemoEval } from '../evals/run-service.js';

export { demoEvents };

const router = Router();

function getSimNow() {
  const state = db.prepare(`SELECT sim_now FROM sim_state WHERE id = 'global'`).get();
  return state?.sim_now || null;
}

function setSimNow(ts) {
  db.prepare(`UPDATE sim_state SET sim_now = ? WHERE id = 'global'`).run(ts);
}

router.post('/reset', async (req, res) => {
  const result = await startDemoSession(['techflow_exec_ghost']);
  demoEvents.emit('demo_reset', { sim_now: null });
  res.json({ status: 'ok', sim_now: null, ...result });
});

router.post('/start', async (req, res) => {
  const {
    scenarios = ['techflow_exec_ghost'],
    mode = 'preset',
    custom_prompt: customPrompt = null,
  } = req.body;
  try {
    const result = await startDemoSession(scenarios, { mode, customPrompt });
    demoEvents.emit('demo_reset', { sim_now: null, scenarios: result.scenarios, mode });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/scenario-options', (req, res) => {
  const scenarios = listDemoScenarios();
  res.json({
    presets: scenarios,
    random_pool: listRandomPool(scenarios),
    modes: ['preset', 'random', 'custom'],
  });
});

router.get('/scenarios', (req, res) => {
  res.json(listDemoScenarios());
});

router.get('/deals', (req, res) => {
  res.json(getDemoDeals());
});

router.get('/run-info', (req, res) => {
  const run = getActiveDemoRun();
  if (!run) {
    return res.json({ active: false });
  }
  res.json({
    active: true,
    run_id: run.runId,
    portfolio_label: run.portfolioLabel,
    deals: Object.values(run.deals).map(dealToRunInfo),
  });
});

router.get('/state', (req, res) => {
  const simNow = getSimNow();
  const run = getActiveDemoRun();
  const catalogBounds = run?.runId
    ? getCatalogTimelineBounds(run.runId)
    : { total_events: 0, min_ts: null, max_ts: null };

  const ingested = db.prepare(`
    SELECT COUNT(*) as c FROM events WHERE ingested_at IS NOT NULL
  `).get().c;

  res.json({
    sim_now: simNow,
    total_events: catalogBounds?.total_events || 0,
    ingested_events: ingested,
    deal_count: db.prepare(`SELECT COUNT(*) as c FROM deals`).get().c,
    catalog_mode: true,
    live_seeded: ingested > 0,
  });
});

router.post('/advance', async (req, res, next) => {
  try {
    const { to_ts } = req.body;
    if (!to_ts) {
      return res.status(400).json({ error: 'to_ts is required' });
    }

    const run = getActiveDemoRun();
    if (!run?.runId) {
      return res.status(400).json({ error: 'No active demo run — start demo first' });
    }

    const currentSimNow = getSimNow();
    const effectiveToTs = resolveAdvanceToTs(run.runId, currentSimNow, to_ts);

    const catalogRows = getCatalogEventsInWindow(run.runId, currentSimNow, effectiveToTs);
    const liveCatalogEvents = partitionCatalogEvents(catalogRows.map(catalogRowToEvent));

    const newFeedItems = [];
    const newlyFiredAlerts = [];
    let eventsIngested = 0;
    const ingestedLiveEvents = [];

    for (const catalogEvt of liveCatalogEvents) {
      const evt = materializeAndIngestCatalogEvent(catalogEvt);
      processEvent(evt);
      eventsIngested += 1;
      ingestedLiveEvents.push(catalogRowToEvent(catalogEvt));

      newFeedItems.push({
        event_id: evt.id,
        event_type: evt.event_type,
        deal_id: evt.deal_id,
        ts: evt.ts,
      });
    }

    const closedDeals = ingestedLiveEvents
      .filter((e) => e.event_type === 'deal_closed_lost' || e.event_type === 'deal_closed_won')
      .map((e) => ({ deal_id: e.deal_id, event_type: e.event_type }));

    setSimNow(effectiveToTs);

    const dealTriggers = deriveIngestTriggers(
      ingestedLiveEvents,
      run.runId,
      currentSimNow,
      effectiveToTs,
      (dealId, events, runId, fromTs, toTs) => buildDealTriggerContext(dealId, events, runId, fromTs, toTs),
    );

    const agentRuns = await runTimelineSyncedAgents(dealTriggers, effectiveToTs);

    const retroRuns = closedDeals.length
      ? await runRetroLaneForClosedDeals(closedDeals, effectiveToTs)
      : [];

    for (const runResult of agentRuns) {
      if (runResult.status === 'awaiting_approval' && runResult.alert_id) {
        newlyFiredAlerts.push({
          alert_id: runResult.alert_id,
          deal_id: runResult.deal_id,
          severity: runResult.critic?.severity || 'warning',
          summary: runResult.critic?.merged_summary || runResult.referee?.summary || runResult.slippage?.summary || 'Agent alert',
          source: 'langgraph',
        });
      }
    }

    for (const retro of retroRuns) {
      for (const evt of retro.events || []) {
        eventsIngested += 1;
        newFeedItems.push({
          event_id: evt.id,
          event_type: evt.event_type,
          deal_id: evt.deal_id,
          ts: evt.ts,
        });
      }
    }

    const syncNote = isTimelineAgentSyncEnabled()
      ? `, ${agentRuns.length} agent run(s)`
      : '';

    console.log(
      `[Demo] Advanced to ${effectiveToTs}: ingested ${eventsIngested} catalog events${syncNote}, ${newlyFiredAlerts.length} alerts fired`
    );

    demoEvents.emit('advanced', { newFeedItems, newlyFiredAlerts, sim_now: effectiveToTs, agent_runs: agentRuns, retro_runs: retroRuns });

    let finalEval = null;
    if (closedDeals.length) {
      try {
        finalEval = await runComprehensiveDemoEval(closedDeals[0].deal_id);
      } catch (err) {
        console.error('[Demo] Final eval failed:', err.message);
      }
    }

    res.json({
      status: 'ok',
      sim_now: effectiveToTs,
      requested_to_ts: to_ts,
      events_ingested: eventsIngested,
      agent_triggers: dealTriggers.length,
      agent_runs: agentRuns,
      retro_runs: retroRuns,
      agents_synced: isTimelineAgentSyncEnabled(),
      new_feed_items: newFeedItems,
      newly_fired_alerts: newlyFiredAlerts,
      deal_closed: closedDeals.length > 0,
      closed_deals: closedDeals,
      final_eval: finalEval,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/timeline', (req, res) => {
  const run = getActiveDemoRun();
  if (!run?.runId) {
    return res.json({ min_ts: null, max_ts: null, total_events: 0, markers: [] });
  }

  const bounds = getCatalogTimelineBounds(run.runId);
  const markers = getCatalogMarkers(run.runId);
  const ingest_timestamps = getCatalogIngestTimestamps(run.runId);
  const hop_plan = getCatalogHopPlan(run.runId);

  const agentMarkers = db.prepare(`
    SELECT trigger_ts as ts, deal_id, reason
    FROM demo_agent_triggers
    WHERE run_id = ?
    ORDER BY trigger_ts ASC
  `).all(run.runId);

  const allMarkers = [
    ...markers.map((m) => ({
      ts: m.ts,
      label: `${m.event_type} (${m.actor || 'system'})`,
      deal_id: m.deal_id,
    })),
    ...agentMarkers.map((m) => ({
      ts: m.ts,
      label: `agent eval: ${m.reason}`,
      deal_id: m.deal_id,
    })),
  ].sort((a, b) => new Date(a.ts) - new Date(b.ts));

  res.json({
    min_ts: bounds.min_ts,
    max_ts: bounds.max_ts,
    total_events: bounds.total_events,
    ingest_timestamps,
    timeline_hops: ingest_timestamps.length,
    hop_plan,
    markers: allMarkers,
  });
});

router.get('/snapshot', (req, res) => {
  const { as_of } = req.query;
  const simNow = as_of || getSimNow();

  if (!simNow) {
    return res.json({ deals: [], stakeholders: [], edges: [], alerts: [], sim_now: null });
  }

  const deals = db.prepare(`SELECT * FROM deals`).all();

  const ingestedEvents = db.prepare(`
    SELECT * FROM events WHERE ingested_at IS NOT NULL AND ts <= ?
    ORDER BY ts ASC
  `).all(simNow);

  const alerts = db.prepare(`
    SELECT a.*, d.name as deal_name
    FROM alerts a
    LEFT JOIN deals d ON a.deal_id = d.id
    WHERE a.dismissed = 0
  `).all();

  res.json({
    sim_now: simNow,
    deals,
    events_ingested: ingestedEvents.length,
    alerts,
  });
});

/** Build or reload demo timeline fixtures (Demo Data Builder agent) */
router.post('/build', async (req, res, next) => {
  try {
    const {
      deal_id = 'deal-acme-corp',
      narrative = 'rfp_submission_failure',
      use_llm = false,
      write_fixture = false,
      reload_db = true,
    } = req.body;

    const fixture = await runDemoDataBuilderAgent({
      dealId: deal_id,
      narrative,
      useLlm: use_llm,
      writeFixture: write_fixture,
      reloadDb: reload_db,
    });

    res.json({
      status: 'ok',
      deal_id: fixture.deal_id,
      narrative: fixture.narrative,
      demo_beats: fixture.demo_beats,
      event_count: fixture.events.length,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/narratives', (req, res) => {
  res.json(listDemoNarratives());
});

router.get('/hitl-flow', (req, res) => {
  res.json(getHitlFlowDoc());
});

/** Stream LangGraph live lane with per-node progress (SSE) for Live Lane UI tab */
router.get('/run-live-lane/stream', async (req, res, next) => {
  try {
    if (!config.demo.liveLaneEnabled) {
      return res.status(403).json({ error: 'Live lane disabled (LIVE_LANE_ENABLED=false)' });
    }

    const dealId = req.query.deal_id || 'deal-acme-corp';
    const simState = db.prepare(`SELECT sim_now FROM sim_state WHERE id = 'global'`).get();
    const simNow = simState?.sim_now || new Date().toISOString();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ type: 'connected', deal_id: dealId })}\n\n`);

    let finalResult = null;

    for await (const event of runLiveLaneGraphStream(dealId, simNow)) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
      demoEvents.emit('live_lane_progress', event);

      if (event.type === 'run_complete') {
        finalResult = event;
      }
    }

    if (finalResult?.status === 'awaiting_approval') {
      demoEvents.emit('advanced', {
        newlyFiredAlerts: [{ alert_id: finalResult.alert_id, deal_id: dealId }],
        sim_now: simNow,
        source: 'live_lane',
      });
    }

    res.end();
  } catch (err) {
    if (!res.headersSent) {
      next(err);
    } else {
      res.write(`data: ${JSON.stringify({ type: 'error', message: err.message })}\n\n`);
      res.end();
    }
  }
});

/** Run live lane agent graph on demand (simulated fixtures or real OpenAI when LLM_MODE=live) */
router.post('/run-live-lane', async (req, res, next) => {
  try {
    if (!config.demo.liveLaneEnabled) {
      return res.status(403).json({ error: 'Live lane disabled (LIVE_LANE_ENABLED=false)' });
    }

    const { deal_id = 'deal-acme-corp' } = req.body;
    const simState = db.prepare(`SELECT sim_now FROM sim_state WHERE id = 'global'`).get();
    const simNow = simState?.sim_now || new Date().toISOString();

    const result = await runLiveLaneGraph(deal_id, simNow);

    if (result.status === 'awaiting_approval') {
      demoEvents.emit('advanced', {
        newFeedItems: result.events?.map((e) => ({
          event_id: e.id,
          event_type: e.event_type,
          deal_id: e.deal_id,
          ts: e.ts,
        })) || [],
        newlyFiredAlerts: [{ alert_id: result.alert_id, deal_id }],
        sim_now: simNow,
      });
    }

    res.json({ ok: true, sim_now: simNow, ...result });
  } catch (err) {
    next(err);
  }
});

export { processEvent };
export default router;
