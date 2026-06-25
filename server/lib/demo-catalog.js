import db from '../db/database.js';
import { getActiveDemoRun } from './demo-run-context.js';
import {
  DEMO_TIMELINE_HOPS,
  mergeRunHopTimestamps,
  resolveTimelineHops,
} from './timeline-hops.js';

/** Events that must NEVER replay from catalog — only agents produce these live. */
export const AGENT_ONLY_EVENT_TYPES = new Set([
  'alert_raised',
  'recommendation_made',
  'loss_rca',
  'pattern_written',
  'manager_feedback',
]);

export function clearCatalogForRun(runId) {
  if (!runId) return;
  db.prepare(`DELETE FROM demo_catalog_events WHERE run_id = ?`).run(runId);
  db.prepare(`DELETE FROM demo_catalog_edges WHERE run_id = ?`).run(runId);
  db.prepare(`DELETE FROM demo_agent_triggers WHERE run_id = ?`).run(runId);
  db.prepare(`DELETE FROM demo_catalog_hops WHERE run_id = ?`).run(runId);
}

export function loadCatalogForRun({ runId, dealId, events, edges, agentTriggers, timelineHops = [] }) {
  db.prepare(`DELETE FROM demo_catalog_events WHERE run_id = ? AND deal_id = ?`).run(runId, dealId);
  db.prepare(`DELETE FROM demo_catalog_edges WHERE run_id = ? AND deal_id = ?`).run(runId, dealId);
  db.prepare(`DELETE FROM demo_agent_triggers WHERE run_id = ? AND deal_id = ?`).run(runId, dealId);
  db.prepare(`DELETE FROM demo_catalog_hops WHERE run_id = ? AND deal_id = ?`).run(runId, dealId);

  const insertEvt = db.prepare(`
    INSERT INTO demo_catalog_events (id, run_id, deal_id, source, event_type, ts, actor, payload, derived)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const evt of events) {
    insertEvt.run(
      evt.id,
      runId,
      dealId,
      evt.source,
      evt.event_type,
      evt.ts,
      evt.actor,
      JSON.stringify(evt.payload || {}),
      evt.derived ? JSON.stringify(evt.derived) : null
    );
  }

  const insertEdge = db.prepare(`
    INSERT INTO demo_catalog_edges (id, run_id, deal_id, source_stakeholder_id, target_stakeholder_id, type, strength, is_dashed, color)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const edge of edges) {
    insertEdge.run(
      edge.id || `${runId}_${dealId}_${edge.source}_${edge.target}`,
      runId,
      dealId,
      edge.source,
      edge.target,
      edge.type,
      edge.strength,
      edge.dashed ? 1 : 0,
      edge.color || 'var(--color-border-primary)'
    );
  }

  const insertTrigger = db.prepare(`
    INSERT INTO demo_agent_triggers (id, run_id, deal_id, trigger_ts, reason, fired_at)
    VALUES (?, ?, ?, ?, ?, NULL)
  `);

  for (const trigger of agentTriggers) {
    insertTrigger.run(trigger.id, runId, dealId, trigger.trigger_ts, trigger.reason);
  }

  if (timelineHops?.length) {
    persistTimelineHops(runId, dealId, timelineHops);
  }
}

const INGESTIBLE_EVENT_TYPES_SQL = `'alert_raised','recommendation_made','loss_rca','pattern_written','manager_feedback'`;

export { DEMO_TIMELINE_HOPS } from './timeline-hops.js';

function persistTimelineHops(runId, dealId, timelineHops) {
  const insertHop = db.prepare(`
    INSERT OR REPLACE INTO demo_catalog_hops (id, run_id, deal_id, hop_index, ingest_through_ts, label, summary, alert_kind)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const hop of timelineHops) {
    insertHop.run(
      `${runId}_${dealId}_hop${hop.hop}`,
      runId,
      dealId,
      hop.hop,
      hop.ingest_through_ts,
      hop.label,
      hop.summary || null,
      hop.alert_kind || null,
    );
  }
}

/**
 * Backfill exactly 4 hops for runs created before demo_catalog_hops existed.
 */
export function ensureCatalogHopsForRun(runId) {
  if (!runId) return;

  const existingRows = db.prepare(`
    SELECT hop_index, ingest_through_ts FROM demo_catalog_hops
    WHERE run_id = ? ORDER BY hop_index ASC, ingest_through_ts DESC
  `).all(runId);
  const existingTs = mergeRunHopTimestamps(existingRows);

  // Re-backfill only when fewer than 4 hops exist or they are not strictly increasing.
  // We no longer require the full min-gap spacing here — finalizeTimelineHops enforces
  // quality internally; we just need 4 distinct timestamps so the slider has max=4.
  const uniqueTs = new Set(existingTs.filter(Boolean));
  if (existingTs.length === DEMO_TIMELINE_HOPS && uniqueTs.size === DEMO_TIMELINE_HOPS) return;

  const run = getActiveDemoRun();
  const dealIds = db.prepare(`
    SELECT DISTINCT deal_id FROM demo_catalog_events WHERE run_id = ?
  `).all(runId).map((r) => r.deal_id);

  if (!dealIds.length) return;

  db.prepare(`DELETE FROM demo_catalog_hops WHERE run_id = ?`).run(runId);

  for (const dealId of dealIds) {
    const rows = db.prepare(`
      SELECT * FROM demo_catalog_events WHERE run_id = ? AND deal_id = ? ORDER BY ts ASC
    `).all(runId, dealId);
    const events = rows.map(catalogRowToEvent);
    const deal = run?.deals?.[dealId];
    const timelineHops = resolveTimelineHops({
      events,
      timelineHops: deal?.timeline_hops,
      narrative: deal?.narrative,
      dealName: deal?.name,
      repName: run?.repMap?.[dealId]?.rep_name,
      competitors: deal?.competitors,
      stakeholders: deal?.stakeholders,
    });
    persistTimelineHops(runId, dealId, timelineHops);
  }

  console.log(`[DemoCatalog] Backfilled ${DEMO_TIMELINE_HOPS} timeline hops for run ${runId}`);
}

/** Slider hop boundaries — exactly 4 per run from demo_catalog_hops. */
export function getCatalogIngestTimestamps(runId) {
  ensureCatalogHopsForRun(runId);

  const rows = db.prepare(`
    SELECT hop_index, ingest_through_ts FROM demo_catalog_hops
    WHERE run_id = ?
    ORDER BY hop_index ASC
  `).all(runId);

  if (rows.length) {
    const merged = mergeRunHopTimestamps(rows);
    return merged.slice(0, DEMO_TIMELINE_HOPS);
  }

  return [];
}

/** Hop metadata for slider labels / markers (merged across deals in a run). */
export function getCatalogHopPlan(runId) {
  ensureCatalogHopsForRun(runId);
  const rows = db.prepare(`
    SELECT hop_index, ingest_through_ts, label, summary, alert_kind, deal_id
    FROM demo_catalog_hops
    WHERE run_id = ?
    ORDER BY hop_index ASC, ingest_through_ts DESC
  `).all(runId);

  const byHop = new Map();
  for (const row of rows) {
    if (byHop.has(row.hop_index)) continue;
    byHop.set(row.hop_index, {
      hop: row.hop_index,
      ingest_through_ts: row.ingest_through_ts,
      label: row.label,
      summary: row.summary,
      alert_kind: row.alert_kind,
    });
  }
  return [1, 2, 3, 4].map((i) => byHop.get(i)).filter(Boolean);
}

export function getCatalogEventsInWindow(runId, fromTs, toTs) {
  return db.prepare(`
    SELECT * FROM demo_catalog_events
    WHERE run_id = ?
      AND ts <= ?
      AND (? IS NULL OR ts > ?)
    ORDER BY ts ASC
  `).all(runId, toTs, fromTs, fromTs);
}

/** Next slider hop boundary strictly after fromTs (null = from Day 0). */
export function getNextCatalogIngestTimestamp(runId, fromTs) {
  const hops = getCatalogIngestTimestamps(runId);
  if (!hops.length) return null;

  if (!fromTs) return hops[0];

  for (const hopTs of hops) {
    if (new Date(hopTs) > new Date(fromTs)) return hopTs;
  }
  return null;
}

export function getCatalogTimelineBounds(runId) {
  return db.prepare(`
    SELECT MIN(ts) as min_ts, MAX(ts) as max_ts, COUNT(*) as total_events
    FROM demo_catalog_events
    WHERE run_id = ?
  `).get(runId);
}

export function getCatalogMarkers(runId) {
  return db.prepare(`
    SELECT ts, event_type, deal_id, actor
    FROM demo_catalog_events
    WHERE run_id = ?
      AND event_type IN ('stage_changed', 'call_transcribed', 'quote_sent', 'deal_closed_won', 'deal_closed_lost')
    ORDER BY ts ASC
  `).all(runId);
}

export function getAgentTriggersInWindow(runId, fromTs, toTs) {
  return db.prepare(`
    SELECT * FROM demo_agent_triggers
    WHERE run_id = ?
      AND trigger_ts <= ?
      AND (? IS NULL OR trigger_ts > ?)
      AND fired_at IS NULL
    ORDER BY trigger_ts ASC
  `).all(runId, toTs, fromTs, fromTs);
}

export function markAgentTriggerFired(triggerId) {
  db.prepare(`UPDATE demo_agent_triggers SET fired_at = ? WHERE id = ?`).run(new Date().toISOString(), triggerId);
}

export function materializeCatalogEdges(dealId) {
  const run = getActiveDemoRun();
  if (!run?.runId) return;

  const edges = db.prepare(`
    SELECT * FROM demo_catalog_edges WHERE run_id = ? AND deal_id = ?
  `).all(run.runId, dealId);

  const insert = db.prepare(`
    INSERT OR IGNORE INTO relationship_edges (
      id, deal_id, source_contact_id, target_contact_id, type, strength,
      is_dashed, color, llm_generated, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);

  const now = new Date().toISOString();

  for (const edge of edges) {
    const sourceId = `${dealId}_${edge.source_stakeholder_id}`;
    const targetId = `${dealId}_${edge.target_stakeholder_id}`;
    const source = db.prepare(`SELECT id FROM contacts WHERE id = ?`).get(sourceId);
    const target = db.prepare(`SELECT id FROM contacts WHERE id = ?`).get(targetId);
    if (!source || !target) continue;

    insert.run(
      `${dealId}_${edge.source_stakeholder_id}_${edge.target_stakeholder_id}`,
      dealId,
      sourceId,
      targetId,
      edge.type,
      edge.strength,
      edge.is_dashed,
      edge.color,
      now,
      now
    );
  }
}

/** Retro learnings replay from catalog once a deal closes — not live agent output. */
export const RETRO_CATALOG_EVENT_TYPES = new Set(['loss_rca', 'pattern_written']);

export function partitionCatalogEvents(events) {
  const liveEvents = [];
  for (const evt of events) {
    if (AGENT_ONLY_EVENT_TYPES.has(evt.event_type)) continue;
    liveEvents.push(evt);
  }
  return liveEvents;
}

/** Snap forward so a forward timeline hop ingests at least one CRM event when possible. */
export function resolveAdvanceToTs(runId, fromTs, requestedToTs) {
  if (!runId || !requestedToTs) return requestedToTs;

  const rows = getCatalogEventsInWindow(runId, fromTs, requestedToTs);
  const liveCount = partitionCatalogEvents(rows.map(catalogRowToEvent)).length;
  if (liveCount > 0) return requestedToTs;

  const movingForward = !fromTs || new Date(requestedToTs) > new Date(fromTs);
  if (!movingForward) return requestedToTs;

  return getNextCatalogIngestTimestamp(runId, fromTs) || requestedToTs;
}

export function getRetroEventsInWindow(runId, fromTs, toTs) {
  const rows = db.prepare(`
    SELECT * FROM demo_catalog_events
    WHERE run_id = ?
      AND event_type IN ('loss_rca', 'pattern_written')
      AND ts <= ?
      AND (? IS NULL OR ts > ?)
    ORDER BY ts ASC
  `).all(runId, toTs, fromTs, fromTs);

  const closedDeals = new Set(
    db.prepare(`
      SELECT DISTINCT deal_id FROM demo_catalog_events
      WHERE run_id = ?
        AND event_type = 'deal_closed_lost'
        AND ts <= ?
        AND (? IS NULL OR ts > ?)
    `).all(runId, toTs, fromTs, fromTs).map((r) => r.deal_id),
  );

  return rows
    .filter((row) => closedDeals.has(row.deal_id))
    .map(catalogRowToEvent);
}

export function extractAgentTriggers(events, dealId, runId) {
  const triggers = [];
  for (const evt of events) {
    if (evt.event_type !== 'alert_raised') continue;
    const payload = evt.payload || {};
    triggers.push({
      id: `trigger-${evt.id}`,
      trigger_ts: evt.ts,
      reason: payload.summary || 'Agent evaluation beat',
      beat_kind: payload.kind || null,
    });
  }
  return triggers;
}

export function enrichStakeholderCatalogEvents(events, stakeholders) {
  const stkMap = Object.fromEntries(stakeholders.map((s) => [s.id, s]));
  return events.map((evt) => {
    if (evt.event_type !== 'stakeholder_added') return evt;
    const stkId = evt.payload?.stakeholder_id;
    const tmpl = stkMap[stkId];
    if (!tmpl) return evt;
    return {
      ...evt,
      payload: {
        ...evt.payload,
        name: evt.payload.name || tmpl.name,
        title: evt.payload.title || tmpl.title,
        department: evt.payload.department || tmpl.department,
        seniority: tmpl.seniority,
        heat_score: tmpl.heatScore,
        status: tmpl.status,
        ib_ratio: tmpl.ib,
        ob_ratio: tmpl.ob,
        last_touchpoint: tmpl.lastTouchpoint,
        note: tmpl.note,
        labels: tmpl.labels,
        graph_x: tmpl.x,
        graph_y: tmpl.y,
      },
    };
  });
}

export function catalogRowToEvent(row) {
  return {
    id: row.id,
    deal_id: row.deal_id,
    source: row.source,
    event_type: row.event_type,
    ts: row.ts,
    actor: row.actor,
    payload: row.payload,
    derived: row.derived,
  };
}

export function materializeAndIngestCatalogEvent(catalogEvt) {
  const payload = typeof catalogEvt.payload === 'string'
    ? catalogEvt.payload
    : JSON.stringify(catalogEvt.payload || {});
  const derived = catalogEvt.derived
    ? (typeof catalogEvt.derived === 'string' ? catalogEvt.derived : JSON.stringify(catalogEvt.derived))
    : null;

  db.prepare(`
    INSERT OR IGNORE INTO events (id, deal_id, source, event_type, ts, actor, payload, derived, ingested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    catalogEvt.id,
    catalogEvt.deal_id,
    catalogEvt.source,
    catalogEvt.event_type,
    catalogEvt.ts,
    catalogEvt.actor,
    payload,
    derived
  );

  const now = new Date().toISOString();
  db.prepare(`UPDATE events SET ingested_at = ? WHERE id = ? AND ingested_at IS NULL`).run(now, catalogEvt.id);
  return db.prepare(`SELECT * FROM events WHERE id = ?`).get(catalogEvt.id);
}
