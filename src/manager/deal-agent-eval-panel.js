import { api } from './api.js';

const DIMENSION_LABELS = {
  input_handoff: 'Input handoff',
  job_to_be_done: 'Job to be done',
  outcome_alignment: 'Outcome alignment',
  agent_handoff: 'Agent handoff',
};

const DIMENSION_DESC = {
  input_handoff: 'How gather pulls ingested events, deal_agent_state, and prior manager feedback into referee input.',
  job_to_be_done: 'Whether slippage → critic → composer achieves the intended alert and draft playbook.',
  outcome_alignment: 'Draft quality vs evidence citations and alert outcome.',
  agent_handoff: 'LangGraph node order, critic→composer handoff, and HITL pause at hitl_gate.',
};

const JUDGE_SCORE_LABELS = {
  pipeline_quality: 'Pipeline quality',
  golden_alignment: 'Golden alignment',
  prompt_health: 'Prompt health',
  system_readiness: 'System readiness',
};

export class DealAgentEvalPanel {
  constructor(rootEl) {
    this.root = rootEl;
    this.data = null;
    this.renderShell();
    this.summaryEl = this.root.querySelector('#mc-eval-summary');
    this.dimensionsEl = this.root.querySelector('#mc-eval-dimensions');
    this.scenariosEl = this.root.querySelector('#mc-eval-scenarios');
    this.checksEl = this.root.querySelector('#mc-eval-checks');
    this.judgeEl = this.root.querySelector('#mc-eval-judge');
    this.metaEl = this.root.querySelector('#mc-eval-meta');

    this.root.querySelector('#mc-eval-refresh')?.addEventListener('click', () => {
      if (this.dealId) this.load(this.dealId, this.runId);
    });
  }

  renderShell() {
    this.root.innerHTML = `
      <div class="mc-agent-eval-panel">
        <div class="ui-card-header mc-evidence-header">
          <div>
            <h3 class="ui-card-title"><i class="ti ti-chart-dots"></i> Agent eval</h3>
            <p class="ui-card-description">Post-run scores — scroll for pipeline checks and LLM judge verdict at the bottom</p>
          </div>
          <button class="btn btn-outline btn-sm" id="mc-eval-refresh" type="button">
            <i class="ti ti-refresh"></i> Re-run eval
          </button>
        </div>
        <div class="mc-agent-eval-scroll">
          <div id="mc-eval-summary" class="mc-eval-summary"></div>
          <div id="mc-eval-meta" class="mc-eval-meta"></div>
          <div class="mc-eval-section">
            <h4 class="mc-eval-section-title">Dimension scores</h4>
            <div id="mc-eval-dimensions" class="mc-eval-dimensions"></div>
          </div>
          <div class="mc-eval-section">
            <h4 class="mc-eval-section-title">Golden scenarios</h4>
            <div id="mc-eval-scenarios" class="mc-eval-scenarios"></div>
          </div>
          <div class="mc-eval-section">
            <h4 class="mc-eval-section-title">Pipeline checks</h4>
            <div id="mc-eval-checks" class="mc-eval-check-table-wrap"></div>
          </div>
          <div class="mc-eval-section mc-eval-judge-section">
            <h4 class="mc-eval-section-title"><i class="ti ti-gavel"></i> Run verdict (LLM judge)</h4>
            <p class="mc-eval-judge-desc">Strong-model review at end of run — what to change vs protect. Set <code>OPENAI_MODEL_STRONG=gpt-5</code> in <code>.env</code> for live judge.</p>
            <div id="mc-eval-judge" class="mc-eval-judge"></div>
          </div>
        </div>
      </div>
    `;
  }

  async load(dealId, runId = null) {
    this.dealId = dealId;
    this.runId = runId;
    if (!dealId) return;

    this.summaryEl.innerHTML = `<p class="ui-empty-desc">Running eval + LLM judge…</p>`;
    this.judgeEl.innerHTML = '';

    try {
      this.data = await api.getDealAgentEval(dealId, runId ? { run_id: runId } : {});
      this.render();
    } catch (err) {
      console.error('Agent eval load failed:', err);
      this.summaryEl.innerHTML = `
        <div class="ui-alert ui-alert-destructive">
          <div class="ui-alert-description">${err.message || 'Eval failed'} — advance the timeline to trigger an agent run first.</div>
        </div>`;
    }
  }

  renderJudge(judge) {
    if (!judge) {
      this.judgeEl.innerHTML = `<p class="ui-empty-desc">Judge verdict unavailable for this run.</p>`;
      return;
    }

    const scoresHtml = judge.scores
      ? `<div class="mc-eval-judge-scores">
          ${Object.entries(judge.scores).map(([k, v]) => `
            <div class="mc-eval-judge-score-card">
              <span class="mc-eval-judge-score-value">${v}</span>
              <span class="mc-eval-judge-score-label">${JUDGE_SCORE_LABELS[k] || k}</span>
            </div>
          `).join('')}
        </div>`
      : '';

    const changeHtml = (judge.what_to_change || []).length
      ? `<div class="mc-eval-judge-block">
          <h5 class="mc-eval-judge-block-title mc-eval-judge-change">What to change</h5>
          <ul class="mc-eval-judge-list">
            ${judge.what_to_change.map((item) => `
              <li>
                <span class="ui-badge ui-badge-${item.priority === 'high' ? 'destructive' : item.priority === 'low' ? 'outline' : 'warning'}">${item.priority || 'medium'}</span>
                <strong>${item.area}</strong> — ${item.reason}
                <div class="mc-eval-judge-action">${item.suggested_action}</div>
              </li>
            `).join('')}
          </ul>
        </div>`
      : `<p class="ui-empty-desc">No prompt or pipeline changes recommended.</p>`;

    const protectHtml = (judge.what_not_to_change || []).length
      ? `<div class="mc-eval-judge-block">
          <h5 class="mc-eval-judge-block-title mc-eval-judge-protect">What NOT to change</h5>
          <ul class="mc-eval-judge-list mc-eval-judge-list-protect">
            ${judge.what_not_to_change.map((item) => `
              <li><strong>${item.area}</strong> — ${item.reason}</li>
            `).join('')}
          </ul>
        </div>`
      : '';

    this.judgeEl.innerHTML = `
      <div class="mc-eval-judge-card">
        <div class="mc-eval-judge-header">
          <span class="ui-badge ui-badge-secondary">${judge.model || 'strong tier'}</span>
        </div>
        <p class="mc-eval-judge-assessment">${judge.overall_assessment || ''}</p>
        ${judge.lane_note ? `<p class="mc-eval-judge-lane"><i class="ti ti-info-circle"></i> ${judge.lane_note}</p>` : ''}
        ${scoresHtml}
        ${changeHtml}
        ${protectHtml}
      </div>
    `;
  }

  render() {
    const d = this.data;
    if (!d?.run) {
      this.summaryEl.innerHTML = `
        <div class="ui-empty" style="padding:1.5rem 0">
          <p class="ui-empty-title">No agent run yet</p>
          <p class="ui-empty-desc">Advance the timeline slider one step to ingest events and run the referee pipeline.</p>
        </div>`;
      this.dimensionsEl.innerHTML = '';
      this.scenariosEl.innerHTML = '';
      this.checksEl.innerHTML = '';
      this.judgeEl.innerHTML = '';
      this.metaEl.innerHTML = '';
      return;
    }

    const pass = d.summary?.pass;
    const score = d.overall_score ?? d.pipeline?.overall_score ?? 0;

    this.summaryEl.innerHTML = `
      <div class="mc-eval-scorecard ${pass ? 'mc-eval-scorecard--pass' : 'mc-eval-scorecard--fail'}">
        <div class="mc-eval-score-main">
          <span class="mc-eval-score-value">${score}</span>
          <span class="mc-eval-score-label">Overall score</span>
        </div>
        <div class="mc-eval-score-meta">
          <span class="ui-badge ${pass ? 'ui-badge-success' : 'ui-badge-destructive'}">${pass ? 'PASS' : 'FAIL'}</span>
          <span>Pipeline ${d.pipeline?.overall_score ?? 0}%</span>
          <span>Goldens ${d.summary?.scenarios_passed ?? 0}/${d.summary?.scenarios ?? 0}</span>
        </div>
      </div>
    `;

    this.metaEl.innerHTML = `
      <div class="ui-muted-box mc-eval-meta-box">
        <div><strong>Run:</strong> ${d.run.id} · ${new Date(d.run.run_ts).toLocaleString()}</div>
        <div><strong>Trigger:</strong> ${d.run.trigger_reason || 'timeline advance'}</div>
        <div><strong>Status:</strong> ${d.run.status} · lane ${d.run.lane || 'live'}</div>
        <div class="mc-eval-report-link"><i class="ti ti-file-text"></i> Report saved to <code>reports/agent-eval-latest.json</code></div>
      </div>
    `;

    this.dimensionsEl.innerHTML = Object.entries(d.pipeline?.dimensions || {}).map(([key, dim]) => `
      <div class="mc-eval-dimension-card">
        <div class="mc-eval-dimension-header">
          <span class="mc-eval-dimension-name">${DIMENSION_LABELS[key] || key}</span>
          <span class="mc-eval-dimension-score ${dim.score >= 80 ? 'ok' : dim.score >= 50 ? 'warn' : 'bad'}">${dim.score}%</span>
        </div>
        <p class="mc-eval-dimension-desc">${DIMENSION_DESC[key] || ''}</p>
        <div class="mc-eval-dimension-bar"><div class="mc-eval-dimension-fill" style="width:${dim.score}%"></div></div>
        <div class="mc-eval-dimension-count">${dim.passed}/${dim.total} checks passed</div>
      </div>
    `).join('');

    this.scenariosEl.innerHTML = (d.scenarios || []).length
      ? `<table class="mc-eval-scenario-table">
          <thead><tr><th>Scenario</th><th>Source</th><th>Score</th><th>Status</th></tr></thead>
          <tbody>
            ${(d.scenarios || []).map((s) => `
              <tr class="${s.summary.pass ? 'pass' : 'fail'}">
                <td><strong>${s.scenario_id}</strong><br><span class="mc-eval-scenario-desc">${s.description?.slice(0, 80)}…</span></td>
                <td>${s.source}</td>
                <td>${s.summary.passed}/${s.summary.total}</td>
                <td><span class="ui-badge ${s.summary.pass ? 'ui-badge-success' : 'ui-badge-destructive'}">${s.summary.pass ? 'PASS' : 'FAIL'}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>`
      : `<p class="ui-empty-desc">No matching golden scenarios for this run — see pipeline checks below.</p>`;

    const checks = d.pipeline?.checks || [];
    this.checksEl.innerHTML = checks.length
      ? `<table class="mc-eval-check-table">
          <thead><tr><th>Check</th><th>Dimension</th><th>Result</th><th>Detail</th></tr></thead>
          <tbody>
            ${checks.map((c) => `
              <tr class="${c.pass ? 'pass' : 'fail'}">
                <td><code>${c.id}</code></td>
                <td>${DIMENSION_LABELS[c.dimension] || c.dimension}</td>
                <td><span class="ui-badge ${c.pass ? 'ui-badge-success' : 'ui-badge-destructive'}">${c.pass ? 'PASS' : 'FAIL'}</span></td>
                <td>${c.message}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>`
      : `<p class="ui-empty-desc">No pipeline checks for this run.</p>`;

    this.renderJudge(d.judge);
  }
}
