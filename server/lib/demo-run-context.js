/** In-memory context for the active demo run (fresh names, rep map, agent fixtures). */
let activeRun = null;

export function setActiveDemoRun(run) {
  activeRun = run;
}

export function getActiveDemoRun() {
  return activeRun;
}

export function getRepMap() {
  return activeRun?.repMap || {};
}

const BEAT_TO_FIXTURE_SLOT = {
  executive_disengagement: 'executive_disengagement',
  economic_buyer_disengagement: 'executive_disengagement',
  competitive_pricing_gap: 'competitive_pricing',
  rfp_submission_failure: 'rfp_submission',
  security_compliance_gap: 'rfp_submission',
  quote_submission_failure: 'quote_submission',
  blocker_ghosting: 'blocker_ghosting',
  legal_stall: 'blocker_ghosting',
};

function resolveFixtureSlot(beatKind, triggerReason) {
  if (beatKind && BEAT_TO_FIXTURE_SLOT[beatKind]) {
    return BEAT_TO_FIXTURE_SLOT[beatKind];
  }
  const reason = String(triggerReason || '').toLowerCase();
  if (/disengag|ghost|economic buyer|no-showed|no mandate|sponsor/.test(reason)) {
    return 'executive_disengagement';
  }
  if (/competitive|undercut|pricing gap|counter-pric|rebid/.test(reason)) {
    return 'competitive_pricing';
  }
  if (/rfp|security appendix|compliance/.test(reason)) {
    return 'rfp_submission';
  }
  if (/quote rejected|portal|discount.*approval|cpq/.test(reason)) {
    return 'quote_submission';
  }
  if (/legal|msa|redline/.test(reason)) {
    return 'blocker_ghosting';
  }
  return 'default';
}

export function getAgentFixture(dealId, options = {}) {
  const fixtures = activeRun?.agentFixtures?.[dealId];
  if (!fixtures) return null;
  if (fixtures.slippage_detector || fixtures.referee) return fixtures;

  const slot = resolveFixtureSlot(options.beatKind, options.triggerReason);
  const resolved = fixtures[slot] || fixtures.default || null;
  if (resolved) return resolved;

  // No matching beat — return healthy path for incremental referee runs
  if (slot === 'default') return null;
  return fixtures[Object.keys(fixtures)[0]] || null;
}

export function getDealDisplayName(dealId) {
  return activeRun?.deals?.[dealId]?.name || dealId;
}
