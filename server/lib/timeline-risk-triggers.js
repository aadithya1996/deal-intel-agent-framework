/**
 * Derive LangGraph live-lane triggers from ingested events per deal on timeline advance.
 * Every deal with newly ingested CRM/comm events gets one referee run (max one per advance).
 * deal_closed_* events are skipped here — the retro lane handles close-hop separately.
 */
export function deriveIngestTriggers(ingestedEvents = [], runId, fromTs, toTs, buildContext) {
  const byDeal = new Map();
  const SKIP = new Set([
    'alert_raised',
    'recommendation_made',
    'loss_rca',
    'pattern_written',
    'manager_feedback',
    'deal_closed_lost',
    'deal_closed_won',
  ]);

  for (const evt of ingestedEvents) {
    if (SKIP.has(evt.event_type)) continue;
    if (!byDeal.has(evt.deal_id)) {
      byDeal.set(evt.deal_id, []);
    }
    byDeal.get(evt.deal_id).push(evt);
  }

  const triggers = [];
  for (const [dealId, events] of byDeal) {
    const ctx = buildContext(dealId, events, runId, fromTs, toTs);
    if (ctx) triggers.push(ctx);
  }

  return triggers;
}

/** @deprecated comm-only enrichment — kept for backward compat */
export function deriveCommRiskTriggers(ingestedEvents = []) {
  return deriveIngestTriggers(ingestedEvents, null, null, null, (dealId, events) => {
    if (!events.length) return null;
    const last = events[events.length - 1];
    return {
      id: `trigger-comm-${dealId}-${last.id}`,
      deal_id: dealId,
      trigger_ts: last.ts,
      reason: `Risk scan — ${events.length} comm event(s)`,
      source: 'comm_risk',
      trigger_event_ids: events.map((e) => e.id),
    };
  });
}

/** Pass-through — triggers are now event-driven, not catalog-beat-gated */
export function mergeAgentTriggers(catalogTriggers = [], commTriggers = []) {
  return commTriggers.length ? commTriggers : catalogTriggers;
}
