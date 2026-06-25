const CRM_SKIP = new Set([
  'alert_raised',
  'recommendation_made',
  'loss_rca',
  'pattern_written',
  'manager_feedback',
]);

export const DEMO_TIMELINE_HOPS = 4;
/** Minimum calendar gap between consecutive hop boundaries (ensures distinct ingest batches). */
export const MIN_HOP_GAP_DAYS = 10;
const MIN_CRM_EVENTS_PER_LIVE_HOP = 2;

function isCloseEvent(evt) {
  return evt.event_type === 'deal_closed_lost' || evt.event_type === 'deal_closed_won';
}

function isIngestibleCrm(evt) {
  return evt && !CRM_SKIP.has(evt.event_type);
}

function byTs(a, b) {
  return new Date(a.ts) - new Date(b.ts);
}

function lastCrmTsBefore(rows, beforeTs) {
  if (!beforeTs) return null;
  const cutoff = new Date(beforeTs).getTime();
  let last = null;
  for (const row of rows) {
    if (new Date(row.ts).getTime() < cutoff) last = row.ts;
  }
  return last;
}

function maxTimestamp(...candidates) {
  const valid = candidates.filter(Boolean);
  if (!valid.length) return null;
  return valid.reduce((a, b) => (new Date(a) > new Date(b) ? a : b));
}


/**
 * Space hop boundaries so each advance ingests a distinct batch (min gap + non-empty windows).
 * Hop 4 is pinned to deal close; hops 2–3 cross catalog alert triggers for HITL beats.
 * Always returns exactly 4 strictly-increasing timestamps — slider max never collapses.
 */
export function finalizeTimelineHops(hops, events) {
  if (!hops?.length || hops.length !== DEMO_TIMELINE_HOPS) return hops || [];

  const sorted = [...(events || [])].sort(byTs);
  const crmRows = sorted.filter(isIngestibleCrm);
  const alerts = sorted.filter((e) => e.event_type === 'alert_raised');
  const closeEvt = sorted.find(isCloseEvent);
  if (!closeEvt || !crmRows.length) return hops;

  const closeTs = closeEvt.ts;
  const closeMs = new Date(closeTs).getTime();
  const preCloseCrm = crmRows.filter((e) => new Date(e.ts) < closeMs);
  const minGapMs = MIN_HOP_GAP_DAYS * 24 * 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  // Pick initial boundaries at tertiles of pre-close CRM events
  const tertile = (part) => {
    if (!preCloseCrm.length) return null;
    const idx = Math.min(
      preCloseCrm.length - 1,
      Math.max(0, Math.ceil((preCloseCrm.length * part) / 3) - 1),
    );
    return preCloseCrm[idx].ts;
  };

  let b0 = tertile(1);
  let b1 = tertile(2);
  let b2 = lastCrmTsBefore(crmRows, closeTs) || tertile(3);

  // Align with first two alert timestamps for HITL realism
  if (alerts[0]) b1 = maxTimestamp(b1, alerts[0].ts);
  if (alerts[1]) b2 = maxTimestamp(b2, alerts[1].ts);

  // Best-effort min-gap enforcement (may not be achievable on short timelines)
  for (let pass = 0; pass < 3; pass += 1) {
    if (b0 && b1 && new Date(b1).getTime() - new Date(b0).getTime() < minGapMs) {
      b1 = new Date(new Date(b0).getTime() + minGapMs).toISOString();
    }
    if (b1 && b2 && new Date(b2).getTime() - new Date(b1).getTime() < minGapMs) {
      b2 = new Date(new Date(b1).getTime() + minGapMs).toISOString();
    }
  }

  // Guarantee strictly-increasing bounds by working backwards from closeTs.
  // This is the safety net — produces 4 distinct values even on very short timelines.
  if (!b2 || new Date(b2).getTime() >= closeMs) {
    b2 = new Date(closeMs - DAY_MS).toISOString();
  }
  if (!b1 || new Date(b1).getTime() >= new Date(b2).getTime()) {
    b1 = new Date(new Date(b2).getTime() - DAY_MS).toISOString();
  }
  if (!b0 || new Date(b0).getTime() >= new Date(b1).getTime()) {
    b0 = new Date(new Date(b1).getTime() - DAY_MS).toISOString();
  }

  const bounds = [b0, b1, b2, closeTs];

  return hops.map((h, i) => ({
    ...h,
    ingest_through_ts: bounds[i],
    agent_lane: i === 3 ? 'retro' : 'live',
  }));
}

/** True when stored hop boundaries meet spacing rules (re-finalize legacy runs when false). */
export function hasMinHopSpacing(timestamps, minDays = MIN_HOP_GAP_DAYS) {
  const sorted = [...(timestamps || [])].filter(Boolean).sort((a, b) => new Date(a) - new Date(b));
  if (sorted.length < DEMO_TIMELINE_HOPS) return false;
  const minGapMs = minDays * 24 * 60 * 60 * 1000;
  for (let i = 1; i < 3; i += 1) {
    if (new Date(sorted[i]).getTime() - new Date(sorted[i - 1]).getTime() < minGapMs) return false;
  }
  return new Date(sorted[3]).getTime() > new Date(sorted[2]).getTime();
}

/** Shift all event timestamps — each demo run gets a fresh calendar window. */
export function shiftEventTimeline(events, shiftDays) {
  if (!shiftDays || !events?.length) return events || [];
  const ms = shiftDays * 24 * 60 * 60 * 1000;
  return events.map((evt) => ({
    ...evt,
    ts: new Date(new Date(evt.ts).getTime() + ms).toISOString(),
  }));
}

function pickStakeholderName(stakeholders, ids) {
  for (const id of ids) {
    const match = stakeholders?.find((s) => s.id === id);
    if (match?.name) return match.name.split(' ')[0];
  }
  return null;
}

function buildHopBlueprint(narrative, ctx) {
  const co = ctx.dealName || 'Account';
  const rep = ctx.repName?.split(' ')[0] || 'Rep';
  const exec = ctx.execName || 'Executive sponsor';
  const champion = ctx.championName || 'Champion';
  const blocker = ctx.blockerName || 'Blocker';
  const competitor = ctx.competitor || 'Incumbent';

  const blueprints = {
    competitive_pricing_loss: [
      {
        label: `${champion} wins trial — exec path unclear`,
        summary: `${rep} builds IC momentum while ${exec} goes cold; graph populates, no HITL yet.`,
        alert_kind: null,
      },
      {
        label: `${exec} ghosting before bake-off`,
        summary: `Sponsor no-shows and economic buyer disengages — first live-lane alert.`,
        alert_kind: 'executive_disengagement',
      },
      {
        label: `${competitor} rebid — no pricing counter`,
        summary: `Competitive quote lands; procurement pushes rebid without VP-approved counter.`,
        alert_kind: 'competitive_pricing_gap',
      },
      {
        label: `${co} lost on price — retro learnings`,
        summary: `Deal closes lost; retro lane writes deal RCA + team pricing pattern.`,
        alert_kind: null,
      },
    ],
    rfp_submission_failure: [
      {
        label: `Discovery — ${blocker} engaged early`,
        summary: `${rep} opens the cycle; security and stakeholders land on the graph.`,
        alert_kind: null,
      },
      {
        label: `${blocker} review stalling`,
        summary: `Required blocker aging past threshold — first alert on compliance gap.`,
        alert_kind: 'security_compliance_gap',
      },
      {
        label: `RFP deadline miss vs ${competitor}`,
        summary: `Incomplete appendix at deadline while competitor submitted on time.`,
        alert_kind: 'rfp_submission_failure',
      },
      {
        label: `${co} closed lost — RFP RCA`,
        summary: `Close triggers loss RCA and transferable submission pattern.`,
        alert_kind: null,
      },
    ],
    quote_submission_failure: [
      {
        label: `${champion} + ${blocker} in motion`,
        summary: `Procurement path opens; legal and champion active on the graph.`,
        alert_kind: null,
      },
      {
        label: `${blocker} MSA ghosting`,
        summary: `Legal counsel silent past decay window — first HITL beat.`,
        alert_kind: 'legal_stall',
      },
      {
        label: `CPQ rejects ${rep}'s discount`,
        summary: `Portal rejection — discount lacks CFO approval before close.`,
        alert_kind: 'quote_submission_failure',
      },
      {
        label: `${co} closed lost — quote RCA`,
        summary: `Retro synthesizes quote-approval gap pattern for the team library.`,
        alert_kind: null,
      },
    ],
    full_portfolio: null,
  };

  const list = blueprints[narrative] || blueprints.competitive_pricing_loss;
  return list.map((hop) => ({ ...hop }));
}

/**
 * Build 4 hop boundaries + narrative labels for preset/template catalogs.
 * Timing comes from this run's (possibly shifted) events — labels from narrative + names.
 */
export function buildTimelineHopsFromEvents(events, {
  narrative = 'competitive_pricing_loss',
  dealName = 'Account',
  repName = 'Rep',
  competitors = 'Incumbent',
  stakeholders = [],
} = {}) {
  const sorted = [...(events || [])].sort(byTs);
  const crmRows = sorted.filter(isIngestibleCrm);
  const alerts = sorted.filter((e) => e.event_type === 'alert_raised');
  const closeEvt = sorted.find(isCloseEvent);

  const ctx = {
    dealName,
    repName,
    competitor: competitors?.split(/[\s,]+/)[0] || 'Incumbent',
    execName: pickStakeholderName(stakeholders, ['vp_eng', 'cfo', 'exec']),
    championName: pickStakeholderName(stakeholders, ['lead_eng', 'champion', 'cto']),
    blockerName: pickStakeholderName(stakeholders, ['sec', 'legal', 'blocker']),
  };

  const blueprint = buildHopBlueprint(narrative, ctx);
  const rawHops = blueprint.slice(0, DEMO_TIMELINE_HOPS).map((bp, idx) => ({
    hop: idx + 1,
    ingest_through_ts: sorted[sorted.length - 1]?.ts,
    label: bp.label,
    summary: bp.summary,
    alert_kind: bp.alert_kind,
    agent_lane: idx === 3 ? 'retro' : 'live',
  }));

  return finalizeTimelineHops(rawHops, sorted);
}

/**
 * Validate agent-authored timeline_hops; normalize ingest_through_ts from events when needed.
 */
export function validateAndNormalizeTimelineHops(timelineHops, events) {
  if (!Array.isArray(timelineHops) || timelineHops.length !== DEMO_TIMELINE_HOPS) {
    throw new Error(`timeline_hops must contain exactly ${DEMO_TIMELINE_HOPS} entries`);
  }

  const sorted = [...(events || [])].sort(byTs);
  const normalized = timelineHops
    .map((raw, idx) => {
      const hop = Number(raw.hop ?? idx + 1);
      if (hop < 1 || hop > DEMO_TIMELINE_HOPS) {
        throw new Error(`timeline_hops[${idx}].hop must be 1–${DEMO_TIMELINE_HOPS}`);
      }
      if (!raw.label || !String(raw.label).trim()) {
        throw new Error(`timeline_hops[${idx}].label is required`);
      }
      if (!raw.summary || !String(raw.summary).trim()) {
        throw new Error(`timeline_hops[${idx}].summary is required`);
      }
      return {
        hop,
        ingest_through_ts: raw.ingest_through_ts,
        label: String(raw.label).trim(),
        summary: String(raw.summary).trim(),
        alert_kind: raw.alert_kind || null,
      };
    })
    .sort((a, b) => a.hop - b.hop);

  for (let i = 0; i < DEMO_TIMELINE_HOPS; i += 1) {
    if (normalized[i].hop !== i + 1) {
      throw new Error('timeline_hops must be numbered 1, 2, 3, 4');
    }
  }

  // If events carry hop tags, use them to set boundaries
  const tagged = sorted.filter((e) => e.hop != null && isIngestibleCrm(e));
  if (tagged.length) {
    for (const hopDef of normalized) {
      const inHop = sorted.filter((e) => Number(e.hop) === hopDef.hop && (isIngestibleCrm(e) || isCloseEvent(e)));
      if (inHop.length) {
        hopDef.ingest_through_ts = inHop.reduce(
          (max, e) => (new Date(e.ts) > new Date(max) ? e.ts : max),
          inHop[0].ts,
        );
      }
    }
  }

  for (const hopDef of normalized) {
    if (!hopDef.ingest_through_ts) {
      throw new Error(`timeline_hops[${hopDef.hop - 1}].ingest_through_ts is required`);
    }
  }

  for (let i = 1; i < normalized.length; i += 1) {
    if (new Date(normalized[i].ingest_through_ts) <= new Date(normalized[i - 1].ingest_through_ts)) {
      throw new Error('timeline_hops ingest_through_ts must be strictly increasing');
    }
  }

  const hop4 = normalized[3];
  const hasClose = sorted.some(
    (e) => isCloseEvent(e) && new Date(e.ts) <= new Date(hop4.ingest_through_ts),
  );
  if (!hasClose) {
    throw new Error('Hop 4 must include a deal_closed_lost or deal_closed_won event at or before ingest_through_ts');
  }

  const alertRows = sorted.filter((e) => e.event_type === 'alert_raised');
  if (alertRows.length < 1 || alertRows.length > 2) {
    throw new Error('Catalog must include 1–2 alert_raised template triggers for standard 4-hop demos');
  }

  return finalizeTimelineHops(normalized, sorted);
}

export function resolveTimelineHops({ events, timelineHops, narrative, dealName, repName, competitors, stakeholders }) {
  if (timelineHops?.length === DEMO_TIMELINE_HOPS) {
    return validateAndNormalizeTimelineHops(timelineHops, events);
  }
  return buildTimelineHopsFromEvents(events, { narrative, dealName, repName, competitors, stakeholders });
}

export function mergeRunHopTimestamps(hopRows) {
  const byHop = new Map();
  for (const row of hopRows) {
    const prev = byHop.get(row.hop_index);
    if (!prev || new Date(row.ingest_through_ts) > new Date(prev.ingest_through_ts)) {
      byHop.set(row.hop_index, row.ingest_through_ts);
    }
  }
  return [1, 2, 3, 4]
    .map((i) => byHop.get(i))
    .filter(Boolean);
}
