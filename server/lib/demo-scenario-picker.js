const PROMPT_HINTS = [
  { id: 'acme_infosec_stall', patterns: ['rfp', 'security', 'infosec', 'soc', 'compliance', 'appendix', 'cfo', 'budget gate'] },
  { id: 'cloudsync_legal', patterns: ['legal', 'msa', 'procurement', 'quote', 'discount', 'portal', 'contract'] },
  { id: 'techflow_exec_ghost', patterns: ['exec', 'sponsor', 'vp', 'ghost', 'competitive', 'pricing', 'incumbent', 'undercut', 'multithread', 'champion'] },
];

export function pickRandomScenario(scenarios) {
  const pool = scenarios.filter((s) => s.id !== 'full_portfolio');
  return pool[Math.floor(Math.random() * pool.length)];
}

export function inferScenarioFromPrompt(customPrompt = '', scenarios = []) {
  const lower = customPrompt.toLowerCase();
  let bestId = null;
  let bestScore = 0;

  for (const hint of PROMPT_HINTS) {
    const score = hint.patterns.filter((p) => lower.includes(p)).length;
    if (score > bestScore) {
      bestScore = score;
      bestId = hint.id;
    }
  }

  if (bestId) {
    const match = scenarios.find((s) => s.id === bestId);
    if (match) return match;
  }

  return pickRandomScenario(scenarios);
}

export function listRandomPool(scenarios) {
  return scenarios
    .filter((s) => s.id !== 'full_portfolio')
    .map(({ id, label, description }) => ({ id, label, description }));
}
