const DIMENSION_LABELS = {
  input_handoff: 'Input handoff',
  job_to_be_done: 'Job to be done',
  outcome_alignment: 'Outcome alignment',
  agent_handoff: 'Agent handoff',
};

export class EvalReportModal {
  constructor() {
    this.overlay = null;
    this.data = null;
  }

  show(evalPayload) {
    this.data = evalPayload;
    this.overlay?.remove();

    const pass = evalPayload.summary?.pass;
    const judge = evalPayload.judge || {};
    const changes = judge.what_to_change || [];
    const protect = judge.what_not_to_change || [];
    const pdfFile = evalPayload.report_paths?.pdfFilename;
    const pdfUrl = pdfFile && evalPayload.deal_id
      ? `/api/manager/deals/${evalPayload.deal_id}/eval-report.pdf?file=${encodeURIComponent(pdfFile)}`
      : null;

    this.overlay = document.createElement('div');
    this.overlay.className = 'mc-eval-report-overlay';
    this.overlay.innerHTML = `
      <div class="ui-sheet mc-eval-report-sheet open" role="dialog" aria-labelledby="mc-eval-report-title">
        <div class="ui-sheet-header">
          <h3 class="ui-sheet-title" id="mc-eval-report-title">
            <i class="ti ti-report-analytics"></i> Demo complete — Agent eval report
          </h3>
        </div>
        <div class="ui-sheet-body mc-eval-report-body">
          <div class="mc-eval-report-scorecard ${pass ? 'pass' : 'fail'}">
            <div class="mc-eval-report-score-main">
              <span class="mc-eval-report-score">${evalPayload.overall_score ?? '—'}</span>
              <span class="mc-eval-report-score-label">Overall score</span>
            </div>
            <div class="mc-eval-report-meta">
              <span class="ui-badge ${pass ? 'ui-badge-success' : 'ui-badge-destructive'}">${pass ? 'PASS' : 'FAIL'}</span>
              <span>Goldens ${evalPayload.summary?.scenarios_passed ?? 0}/${evalPayload.summary?.scenarios ?? 0}</span>
              <span>Pipeline ${evalPayload.pipeline?.overall_score ?? 0}%</span>
              <span>${evalPayload.total_agent_runs ?? 1} agent run(s)</span>
            </div>
          </div>

          <div class="mc-eval-report-section">
            <h4>Executive summary</h4>
            <p>${judge.overall_assessment || 'Eval completed.'}</p>
            ${judge.lane_note ? `<p class="mc-eval-report-note">${judge.lane_note}</p>` : ''}
          </div>

          ${judge.scores ? `
          <div class="mc-eval-report-section">
            <h4>Quality scores</h4>
            <div class="mc-eval-report-scores">
              ${Object.entries(judge.scores).map(([k, v]) => `
                <div class="mc-eval-report-score-pill"><strong>${v}</strong><span>${k.replace(/_/g, ' ')}</span></div>
              `).join('')}
            </div>
          </div>` : ''}

          ${evalPayload.pipeline?.dimensions ? `
          <div class="mc-eval-report-section">
            <h4>Pipeline dimensions</h4>
            <ul class="mc-eval-report-list">
              ${Object.entries(evalPayload.pipeline.dimensions).map(([k, d]) => `
                <li><strong>${DIMENSION_LABELS[k] || k}</strong> — ${d.score}% (${d.passed}/${d.total})</li>
              `).join('')}
            </ul>
          </div>` : ''}

          ${judge.strengths?.length ? `
          <div class="mc-eval-report-section">
            <h4>Strengths</h4>
            <ul class="mc-eval-report-list mc-eval-report-list-protect">
              ${judge.strengths.map((s) => `<li>${s}</li>`).join('')}
            </ul>
          </div>` : ''}

          ${judge.weaknesses?.length ? `
          <div class="mc-eval-report-section">
            <h4>Weaknesses &amp; risks</h4>
            <ul class="mc-eval-report-list">
              ${judge.weaknesses.map((w) => `<li>${w}</li>`).join('')}
            </ul>
          </div>` : ''}

          <div class="mc-eval-report-section">
            <h4>Recommendations</h4>
            ${changes.length
              ? `<ul class="mc-eval-report-list mc-eval-report-list-change">
                  ${changes.map((c) => `
                    <li>
                      <span class="ui-badge ui-badge-${c.priority === 'high' ? 'destructive' : 'warning'}">${c.priority || 'medium'}</span>
                      <strong>${c.area}</strong> — ${c.reason}
                      <div class="mc-eval-report-action">${c.suggested_action}</div>
                    </li>
                  `).join('')}
                </ul>`
              : `<p class="mc-eval-report-no-changes"><i class="ti ti-circle-check"></i> No changes recommended. ${judge.no_changes_reason || 'Golden invariants passed — continue with current prompts.'}</p>`
            }
          </div>

          ${protect.length ? `
          <div class="mc-eval-report-section">
            <h4>Do not change</h4>
            <ul class="mc-eval-report-list mc-eval-report-list-protect">
              ${protect.map((p) => `<li><strong>${p.area}</strong> — ${p.reason}</li>`).join('')}
            </ul>
          </div>` : ''}
        </div>
        <div class="ui-sheet-footer mc-eval-report-footer">
          <button class="btn btn-outline" id="mc-eval-report-close" type="button">Close</button>
          ${pdfUrl
            ? `<a class="btn btn-primary" href="${pdfUrl}" download="${pdfFile}"><i class="ti ti-download"></i> Download PDF report</a>`
            : ''}
        </div>
      </div>
    `;

    document.body.appendChild(this.overlay);
    this.overlay.querySelector('#mc-eval-report-close')?.addEventListener('click', () => this.close());
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });
  }

  close() {
    this.overlay?.remove();
    this.overlay = null;
  }
}
