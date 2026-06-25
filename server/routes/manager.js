import { Router } from 'express';
import db from '../db/database.js';
import { randomUUID } from 'crypto';
import { resumeAfterManagerFeedback } from '../agents/agent-pipeline.js';
import { ingestPostHitlEvents } from '../lib/hitl-ingest.js';
import { runDealHealthCheck } from '../lib/deal-health-check.js';
import { demoEvents } from '../lib/demo-events.js';
import { runAgentEvalForDeal, runComprehensiveDemoEval } from '../evals/run-service.js';
import { REPORTS_DIR } from '../evals/report.js';
import path from 'path';
import { existsSync } from 'fs';

const router = Router();

// Used for the "All events" audit tab
router.get('/feed', (req, res) => {
  const { as_of, rep, deal, status } = req.query;

  let sql = `
    SELECT af.*, d.name as deal_name, r.name as rep_name
    FROM activity_feed af
    LEFT JOIN deals d ON af.deal_id = d.id
    LEFT JOIN reps r ON af.rep_id = r.id
    WHERE 1=1
  `;
  const params = [];

  if (as_of) {
    sql += ` AND af.ts <= ?`;
    params.push(as_of);
  }
  if (rep) {
    sql += ` AND af.rep_id = ?`;
    params.push(rep);
  }
  if (deal) {
    sql += ` AND af.deal_id = ?`;
    params.push(deal);
  }
  if (status) {
    sql += ` AND af.status = ?`;
    params.push(status);
  }

  sql += ` ORDER BY af.ts DESC LIMIT 100`;

  const items = db.prepare(sql).all(...params);

  const parsed = items.map(item => ({
    ...item,
    payload: item.payload ? JSON.parse(item.payload) : null
  }));

  res.json(parsed);
});

// GET /manager/inbox?as_of=
router.get('/inbox', (req, res) => {
  const { as_of, deal } = req.query;
  
  let sql = `
    SELECT af.*, d.name as deal_name, r.name as rep_name
    FROM activity_feed af
    LEFT JOIN deals d ON af.deal_id = d.id
    LEFT JOIN reps r ON af.rep_id = r.id
    WHERE af.item_type IN ('alert', 'recommendation')
  `;
  
  const params = [];
  
  if (as_of) {
    sql += ` AND af.ts <= ?`;
    params.push(as_of);
  }
  if (deal) {
    sql += ` AND af.deal_id = ?`;
    params.push(deal);
  }
  
  sql += ` ORDER BY af.ts DESC LIMIT 100`;
  
  const items = db.prepare(sql).all(...params);
  
  const parsed = items.map(item => ({
    ...item,
    payload: item.payload ? JSON.parse(item.payload) : null
  }));
  
  res.json(parsed);
});

router.get('/portfolio', (req, res) => {
  const asOf = req.query.as_of && req.query.as_of !== 'null' ? req.query.as_of : null;

  const activeRun = getActiveDemoRun();
  const activeDealIds = activeRun ? Object.keys(activeRun.deals) : null;

  let deals;
  if (activeDealIds?.length) {
    const placeholders = activeDealIds.map(() => '?').join(', ');
    deals = db.prepare(`
      SELECT id as deal_id, name as deal_name, stage, arr
      FROM deals
      WHERE id IN (${placeholders})
      ORDER BY name
    `).all(...activeDealIds);
  } else {
    deals = db.prepare(`
      SELECT id as deal_id, name as deal_name, stage, arr
      FROM deals
      ORDER BY name
    `).all();
  }

  const repMap = {
    'deal-acme-corp': 'Alex M.',
    'deal-cloudsync': 'Maya P.',
    'deal-techflow': 'Sam W.',
  };

  const items = deals.map((d) => {
    let openAlerts = 0;
    let pendingApprovals = 0;
    let lastEventTs = null;
    let stage = d.stage;

    if (asOf) {
      openAlerts = db.prepare(`
        SELECT COUNT(*) as c FROM activity_feed
        WHERE deal_id = ? AND item_type = 'alert'
          AND (status IS NULL OR status = 'awaiting_approval') AND ts <= ?
      `).get(d.deal_id, asOf).c;

      pendingApprovals = db.prepare(`
        SELECT COUNT(*) as c FROM activity_feed
        WHERE deal_id = ? AND item_type = 'recommendation'
          AND status = 'awaiting_approval' AND ts <= ?
      `).get(d.deal_id, asOf).c;

      lastEventTs = db.prepare(`
        SELECT MAX(ts) as ts FROM events
        WHERE deal_id = ? AND ingested_at IS NOT NULL AND ts <= ?
      `).get(d.deal_id, asOf)?.ts;

      const stageEvt = db.prepare(`
        SELECT payload FROM events
        WHERE deal_id = ? AND event_type = 'stage_changed'
          AND ingested_at IS NOT NULL AND ts <= ?
        ORDER BY ts DESC LIMIT 1
      `).get(d.deal_id, asOf);
      if (stageEvt?.payload) {
        try {
          const p = JSON.parse(stageEvt.payload);
          if (p.to_stage) stage = p.to_stage;
        } catch { /* keep baseline stage */ }
      }
    }

    return {
      deal_id: d.deal_id,
      deal_name: d.deal_name,
      stage,
      arr: d.arr,
      rep_name: repMap[d.deal_id] || '-',
      open_alerts: openAlerts,
      pending_approvals: pendingApprovals,
      last_event_ts: lastEventTs,
      replay_started: !!asOf,
    };
  });

  res.json(items);
});

router.get('/learnings', (req, res) => {
  const { as_of, scope, deal } = req.query;
  
  let sql = `SELECT * FROM pattern_library WHERE 1=1`;
  const params = [];
  
  if (as_of) {
    sql += ` AND datetime(created_ts) <= datetime(?)`;
    params.push(as_of);
  }
  
  if (scope) {
    sql += ` AND scope = ?`;
    params.push(scope);
  }
  
  if (deal) {
    sql += ` AND (deal_id = ? OR (scope = 'team' AND source_deal_ids LIKE ?))`;
    params.push(deal, `%"${deal}"%`);
  }
  
  sql += ` ORDER BY created_ts DESC`;
  
  const items = db.prepare(sql).all(...params);
  const parsed = items.map(item => ({
    ...item,
    evidence: item.evidence ? JSON.parse(item.evidence) : null,
    source_deal_ids: item.source_deal_ids ? JSON.parse(item.source_deal_ids) : null
  }));
  
  res.json(parsed);
});

function findPendingRecommendationForAlert(alertId) {
  return db.prepare(`
    SELECT * FROM recommendations
    WHERE alert_id = ? AND status = 'awaiting_approval'
    ORDER BY created_at DESC LIMIT 1
  `).get(alertId);
}

function buildAlertPayload(alertId) {
  const alert = db.prepare(`SELECT * FROM alerts WHERE id = ?`).get(alertId);
  const feedItem = db.prepare(`
    SELECT payload FROM activity_feed
    WHERE ref_id = ? AND item_type = 'alert'
    ORDER BY ts DESC LIMIT 1
  `).get(alertId);

  let payload = feedItem?.payload ? JSON.parse(feedItem.payload) : {};
  if (alert) {
    payload = {
      ...payload,
      alert_id: alertId,
      severity: alert.severity,
      summary: alert.message || payload.summary,
      suggested_actions: JSON.parse(alert.suggested_actions || '[]').length
        ? JSON.parse(alert.suggested_actions || '[]')
        : (payload.suggested_actions || []),
      evidence: payload.evidence || [],
    };
  }
  payload.alert_id = alertId;
  return payload;
}

function formatRecommendationForClient(rec) {
  if (!rec) return null;
  let draft = {};
  try {
    draft = JSON.parse(rec.draft || '{}');
  } catch { /* ignore */ }
  let payload = {};
  try {
    payload = JSON.parse(rec.payload || '{}');
  } catch { /* ignore */ }
  return {
    id: rec.id,
    ref_id: rec.id,
    status: rec.status,
    payload: {
      ...payload,
      draft,
      text: rec.text,
      alert_id: rec.alert_id,
    },
  };
}

async function performRecommendationHitl({
  recommendationId,
  action,
  resolutionNotes,
  draftBody = null,
  dismissReason = null,
}) {
  const rec = db.prepare(`SELECT * FROM recommendations WHERE id = ?`).get(recommendationId);
  const afItem = db.prepare(`
    SELECT * FROM activity_feed WHERE ref_id = ? AND item_type = 'recommendation' LIMIT 1
  `).get(recommendationId);

  if (!rec && !afItem) {
    throw new Error('Recommendation not found');
  }

  const now = new Date().toISOString();
  const simState = db.prepare(`SELECT sim_now FROM sim_state WHERE id = 'global'`).get();
  const simNow = simState?.sim_now || now;

  const pipelineResult = await resumeAfterManagerFeedback({
    recommendationId,
    action,
    editedDraft: draftBody,
    dismissReason,
    resolutionNotes,
    simNow,
  });

  if (draftBody && action === 'approve' && rec) {
    db.prepare(`UPDATE recommendations SET draft = ? WHERE id = ?`).run(
      JSON.stringify({ ...JSON.parse(rec.draft || '{}'), body: draftBody }),
      recommendationId,
    );
  }

  db.prepare(`UPDATE activity_feed SET status = ? WHERE ref_id = ? AND item_type = 'recommendation'`).run(
    action === 'approve' ? 'approved' : action === 'dismiss' ? 'dismissed' : 'routed',
    recommendationId,
  );
  db.prepare(`UPDATE recommendations SET status = ? WHERE id = ?`).run(
    action === 'approve' ? 'approved' : action === 'dismiss' ? 'dismissed' : 'routed',
    recommendationId,
  );

  if (rec?.alert_id) {
    db.prepare(`UPDATE activity_feed SET status = ? WHERE ref_id = ? AND item_type = 'alert'`).run(
      action === 'dismiss' ? 'dismissed' : 'resolved',
      rec.alert_id,
    );
    db.prepare(`UPDATE alerts SET dismissed = ? WHERE id = ?`).run(
      action === 'dismiss' ? 1 : 0,
      rec.alert_id,
    );
  }

  const postEvents = ingestPostHitlEvents(pipelineResult.post_events);

  const healthResult = await runDealHealthCheck({
    dealId: rec?.deal_id || afItem?.deal_id,
    simNow,
    action,
    resolutionNotes,
    recommendationId,
  });

  demoEvents.emit('hitl_resumed', {
    sim_now: simNow,
    action,
    recommendation_id: recommendationId,
    resume_events: pipelineResult.resume_events || [],
    nodes_completed: pipelineResult.nodes_completed || [],
    engine: pipelineResult.engine,
  });

  return {
    success: true,
    action,
    pipeline: pipelineResult,
    health_check: healthResult,
    post_events: postEvents.map((e) => ({ id: e.id, event_type: e.event_type, ts: e.ts })),
  };
}

router.get('/alerts/:alertId/hitl-context', (req, res) => {
  const { alertId } = req.params;
  const alertPayload = buildAlertPayload(alertId);
  const rec = findPendingRecommendationForAlert(alertId);

  if (!alertPayload.summary && !rec) {
    return res.status(404).json({ error: 'Alert not found' });
  }

  res.json({
    alert: alertPayload,
    recommendation: formatRecommendationForClient(rec),
  });
});

/**
 * Unified alert action — resolves pending recommendation by alert_id when present.
 */
router.post('/alerts/:alertId/act', async (req, res, next) => {
  const { alertId } = req.params;
  const {
    action,
    feedback_text: feedbackText,
    selected_actions: selectedActions = [],
    draft_body: draftBody = null,
  } = req.body;

  const resolutionNotes = feedbackText || (selectedActions?.length
    ? `Actions taken:\n${selectedActions.map((a) => `- ${a}`).join('\n')}`
    : null);

  try {
    const rec = findPendingRecommendationForAlert(alertId);

    if (rec && ['approve', 'route_to_rep', 'dismiss'].includes(action)) {
      const result = await performRecommendationHitl({
        recommendationId: rec.id,
        action,
        resolutionNotes,
        draftBody,
      });
      return res.json(result);
    }

    const alert = db.prepare(`SELECT * FROM alerts WHERE id = ?`).get(alertId);
    const feedItem = db.prepare(`
      SELECT * FROM activity_feed WHERE ref_id = ? AND item_type = 'alert' LIMIT 1
    `).get(alertId);

    if (!alert && !feedItem) {
      return res.status(404).json({ error: 'Alert not found' });
    }

    const simState = db.prepare(`SELECT sim_now FROM sim_state WHERE id = 'global'`).get();
    const simNow = simState?.sim_now || new Date().toISOString();
    const dealId = alert?.deal_id || feedItem?.deal_id;

    const feedbackEvt = {
      id: `evt-alert-fb-${randomUUID().slice(0, 8)}`,
      deal_id: dealId,
      source: 'system',
      event_type: 'manager_feedback',
      ts: simNow,
      actor: 'Jordan Lee',
      payload: {
        action: action === 'dismiss' ? 'dismiss' : 'acknowledge',
        alert_id: alertId,
        manager: 'Jordan Lee',
        summary: resolutionNotes || 'Manager logged team response on alert',
        resolution_notes: resolutionNotes,
        feedback_text: resolutionNotes,
        selected_actions: selectedActions || [],
      },
    };

    ingestPostHitlEvents([feedbackEvt]);

    if (alertId) {
      db.prepare(`UPDATE alerts SET dismissed = 1 WHERE id = ?`).run(alertId);
      db.prepare(`
        UPDATE activity_feed SET status = ?
        WHERE ref_id = ? AND item_type = 'alert'
      `).run(action === 'dismiss' ? 'dismissed' : 'resolved', alertId);
    }

    const healthResult = dealId
      ? await runDealHealthCheck({
        dealId,
        simNow,
        action: action === 'dismiss' ? 'dismiss' : 'approve',
        resolutionNotes,
      })
      : null;

    demoEvents.emit('hitl_resumed', {
      sim_now: simNow,
      action,
      alert_id: alertId,
      source: 'alert_response',
    });

    res.json({
      success: true,
      action,
      health_check: healthResult,
      feedback_event: feedbackEvt.id,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Respond to an alert with selected team actions + custom feedback (no pending recommendation).
 */
router.post('/alerts/:alertId/respond', async (req, res, next) => {
  const { alertId } = req.params;
  const { action = 'acknowledge', feedback_text: feedbackText, selected_actions: selectedActions = [] } = req.body;
  const now = new Date().toISOString();

  const alert = db.prepare(`SELECT * FROM alerts WHERE id = ?`).get(alertId);
  const feedItem = db.prepare(`
    SELECT * FROM activity_feed WHERE ref_id = ? AND item_type = 'alert' LIMIT 1
  `).get(alertId);

  if (!alert && !feedItem) {
    return res.status(404).json({ error: 'Alert not found' });
  }

  const simState = db.prepare(`SELECT sim_now FROM sim_state WHERE id = 'global'`).get();
  const simNow = simState?.sim_now || now;
  const dealId = alert?.deal_id || feedItem?.deal_id;

  const resolutionNotes = feedbackText || (selectedActions?.length
    ? `Actions: ${selectedActions.join('; ')}`
    : null);

  try {
    const feedbackEvt = {
      id: `evt-alert-fb-${randomUUID().slice(0, 8)}`,
      deal_id: dealId,
      source: 'system',
      event_type: 'manager_feedback',
      ts: simNow,
      actor: 'Jordan Lee',
      payload: {
        action: action === 'dismiss' ? 'dismiss' : 'acknowledge',
        alert_id: alertId,
        manager: 'Jordan Lee',
        summary: resolutionNotes || 'Manager logged team response on alert',
        resolution_notes: resolutionNotes,
        feedback_text: resolutionNotes,
        selected_actions: selectedActions || [],
      },
    };

    ingestPostHitlEvents([feedbackEvt]);

    if (alertId) {
      db.prepare(`UPDATE alerts SET dismissed = ? WHERE id = ?`).run(action === 'dismiss' ? 1 : 1, alertId);
      db.prepare(`
        UPDATE activity_feed SET status = ?
        WHERE ref_id = ? AND item_type = 'alert'
      `).run(action === 'dismiss' ? 'dismissed' : 'resolved', alertId);
    }

    let healthResult = null;
    if (dealId) {
      healthResult = await runDealHealthCheck({
        dealId,
        simNow,
        action: action === 'dismiss' ? 'dismiss' : 'approve',
        resolutionNotes,
      });
    }

    demoEvents.emit('hitl_resumed', {
      sim_now: simNow,
      action,
      alert_id: alertId,
      source: 'alert_response',
    });

    res.json({
      success: true,
      action,
      health_check: healthResult,
      feedback_event: feedbackEvt.id,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * HITL: Manager weighs in → resume agent graph → post-resume events ingested.
 * Supported flow: live_lane compose→interrupt only.
 */
router.post('/inbox/:id/action', async (req, res, next) => {
  const { id } = req.params;
  const { action, edits, reason, feedback_text: feedbackText, resolution_notes: resolutionNotesBody, draft_body: draftBodyTop } = req.body;
  const resolutionNotes = resolutionNotesBody || feedbackText || null;
  const draftBody = draftBodyTop || edits?.body || null;

  try {
    const result = await performRecommendationHitl({
      recommendationId: id,
      action,
      resolutionNotes,
      draftBody,
      dismissReason: reason || null,
    });
    console.log(`[HITL] ${action} on ${id} → resumed pipeline, health=${result.health_check?.deal_health_status}`);
    res.json(result);
  } catch (err) {
    console.error('[HITL] Resume failed:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/summary', (req, res) => {
  const asOf = req.query.as_of && req.query.as_of !== 'null' ? req.query.as_of : null;
  const manager = db.prepare(`SELECT * FROM managers LIMIT 1`).get();
  if (!manager) {
    return res.json({ reps: [], deal_count: 0, open_alerts: 0, pending_approvals: 0 });
  }

  const reps = db.prepare(`
    SELECT r.*, COUNT(DISTINCT d.id) as deal_count
    FROM reps r
    LEFT JOIN deals d ON d.id IN (
      SELECT DISTINCT deal_id FROM events WHERE actor = r.name OR deal_id IN (
        SELECT deal_id FROM events WHERE payload LIKE '%' || r.name || '%'
      )
    )
    WHERE r.manager_id = ?
    GROUP BY r.id
  `).all(manager.id);

  const dealCount = db.prepare(`SELECT COUNT(*) as count FROM deals`).get().count;

  let openAlerts = 0;
  let pendingApprovals = 0;

  if (asOf) {
    openAlerts = db.prepare(`
      SELECT COUNT(*) as count FROM activity_feed
      WHERE item_type = 'alert'
        AND (status IS NULL OR status = 'awaiting_approval') AND ts <= ?
    `).get(asOf).count;

    pendingApprovals = db.prepare(`
      SELECT COUNT(*) as count FROM activity_feed
      WHERE item_type = 'recommendation' AND status = 'awaiting_approval' AND ts <= ?
    `).get(asOf).count;
  }

  res.json({
    manager: { id: manager.id, name: manager.name },
    reps: reps.map(r => ({ id: r.id, name: r.name, email: r.email })),
    deal_count: dealCount,
    open_alerts: openAlerts,
    pending_approvals: pendingApprovals,
    sim_now: asOf,
  });
});

router.get('/deals/:dealId/agent-eval', async (req, res) => {
  const { dealId } = req.params;
  const { run_id: runId } = req.query;
  try {
    const payload = await runAgentEvalForDeal(dealId, {
      runId: runId || null,
      writeReport: true,
      mode: runId ? 'live-run' : 'latest-run',
    });
    res.json(payload);
  } catch (err) {
    console.error('Agent eval failed:', err);
    res.status(500).json({ error: err.message || 'Eval failed' });
  }
});

router.post('/deals/:dealId/final-eval', async (req, res) => {
  const { dealId } = req.params;
  try {
    const payload = await runComprehensiveDemoEval(dealId);
    res.json(payload);
  } catch (err) {
    console.error('Final eval failed:', err);
    res.status(500).json({ error: err.message || 'Final eval failed' });
  }
});

router.get('/deals/:dealId/eval-report.pdf', (req, res) => {
  const { dealId } = req.params;
  const file = req.query.file;
  if (!file || !String(file).endsWith('.pdf')) {
    return res.status(400).json({ error: 'file query param required (pdf filename from final_eval)' });
  }
  const safeName = path.basename(String(file));
  const reportsRoot = path.resolve(REPORTS_DIR);
  const fullPath = path.resolve(reportsRoot, safeName);
  if (!existsSync(fullPath) || !fullPath.startsWith(`${reportsRoot}${path.sep}`)) {
    return res.status(404).json({ error: 'Report not found' });
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.sendFile(fullPath);
});

export default router;
