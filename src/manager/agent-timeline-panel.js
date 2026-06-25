const NODE_LABELS = {
  gather: 'Gather',
  deal_referee: 'Referee',
  calibration_critic: 'Critic',
  feedback_composer: 'Compose',
  emit_recommendation: 'Emit',
  hitl_gate: 'HITL',
  loss_rca: 'Loss RCA',
  learning_synthesizer: 'Learnings',
  deal_health_check: 'Health check',
};

const STATUS_LABELS = {
  running: 'Running',
  complete: 'Complete',
  waiting: 'Waiting',
  paused: 'Paused',
  error: 'Error',
};

export class AgentTimelinePanel {
  constructor(rootEl, { onOpenRecommendation } = {}) {
    this.root = rootEl;
    this.onOpenRecommendation = onOpenRecommendation;
    this.dealId = null;
    this.runs = [];
    this.renderShell();
    this.listEl = this.root.querySelector('#mc-agent-timeline-list');
    this.metaEl = this.root.querySelector('#mc-agent-timeline-meta');
  }

  renderShell() {
    this.root.innerHTML = `
      <div class="mc-agent-timeline">
        <div class="mc-agent-timeline-meta ui-muted-box" id="mc-agent-timeline-meta">
          <span><strong>View:</strong> Agent run timeline</span>
          <span><strong>Status:</strong> Select a deal or advance timeline</span>
        </div>
        <div class="mc-agent-timeline-list" id="mc-agent-timeline-list">
          <div class="ui-empty" style="height:auto;padding:2rem 0">
            <p class="ui-empty-desc">Agent runs appear here as the timeline ingests events — one referee pass per deal per advance.</p>
          </div>
        </div>
      </div>
    `;
  }

  bindToDeal(dealId) {
    this.dealId = dealId;
  }

  async load(dealId) {
    if (dealId) this.dealId = dealId;
    if (!this.dealId) return;

    try {
      const data = await fetch(`/api/deals/${encodeURIComponent(this.dealId)}/agent-runs`).then((r) => r.json());
      this.runs = data.runs || [];
      this.render();
    } catch (err) {
      console.error('Failed to load agent runs:', err);
      this.listEl.innerHTML = `<div class="ui-alert ui-alert-destructive"><div class="ui-alert-description">${err.message}</div></div>`;
    }
  }

  handleStreamEvent(data) {
    if (!this.dealId || data.deal_id !== this.dealId) return;
    if (data.type === 'run_started' || data.type === 'run_complete' || data.type === 'retro_complete') {
      this.load(this.dealId);
    }
  }

  render() {
    if (!this.runs.length) {
      this.listEl.innerHTML = `
        <div class="ui-empty" style="height:auto;padding:2rem 0">
          <p class="ui-empty-desc">No agent runs yet — advance the timeline to trigger the referee.</p>
        </div>`;
      this.metaEl.innerHTML = `
        <span><strong>Deal:</strong> ${this.dealId}</span>
        <span><strong>Runs:</strong> 0</span>`;
      return;
    }

    const waiting = this.runs.find((r) => r.status === 'waiting');
    this.metaEl.innerHTML = `
      <span><strong>Deal:</strong> ${this.dealId}</span>
      <span><strong>Runs:</strong> ${this.runs.length}</span>
      ${waiting ? '<span><strong>Waiting:</strong> Manager HITL approval</span>' : ''}`;

    this.listEl.innerHTML = this.runs.map((run) => this.renderRun(run)).join('');
    this.listEl.querySelectorAll('[data-open-rec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const recId = btn.dataset.openRec;
        if (recId) this.openRecommendation(recId);
      });
    });
  }

  renderRun(run) {
    const ts = run.run_ts ? new Date(run.run_ts).toLocaleString() : '—';
    const status = STATUS_LABELS[run.status] || run.status;
    const lane = run.lane === 'retro' ? 'Retro lane' : run.lane === 'health' ? 'Health check' : 'Live lane';
    const trace = run.agent_trace || [];
    const expanded = trace.map((step) => {
      const label = NODE_LABELS[step.node] || step.node?.replace(/_/g, ' ');
      return `
        <div class="mc-agent-timeline-step mc-agent-timeline-step--${step.status || 'complete'}">
          <span class="mc-agent-timeline-step-name">${label}</span>
          <span class="mc-agent-timeline-step-status">${step.status || 'complete'}${step.decision ? ` · ${step.decision}` : ''}${step.verdict ? ` · ${step.verdict}` : ''}</span>
        </div>`;
    }).join('');

    const hitlBtn = run.recommendation_id && run.status === 'waiting'
      ? `<button class="btn btn-outline btn-sm" type="button" data-open-rec="${run.recommendation_id}"><i class="ti ti-mail-forward"></i> Open recommendation</button>`
      : '';

    return `
      <article class="ui-card mc-agent-timeline-run mc-agent-timeline-run--${run.status}">
        <div class="ui-card-header" style="padding:0.75rem">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap">
            <div>
              <div style="font-weight:600;font-size:0.875rem">${lane} · ${ts}</div>
              <div style="font-size:0.75rem;color:hsl(var(--muted-foreground));margin-top:0.25rem">${run.trigger_reason || 'Timeline advance'}</div>
            </div>
            <span class="ui-badge ui-badge-${run.status === 'waiting' ? 'warning' : run.status === 'error' ? 'destructive' : 'secondary'}">${status}</span>
          </div>
          ${run.output_summary ? `<p style="font-size:0.8125rem;margin-top:0.5rem;color:hsl(var(--foreground))">${run.output_summary}</p>` : ''}
        </div>
        ${trace.length ? `<div class="ui-card-content mc-agent-timeline-trace">${expanded}</div>` : ''}
        ${hitlBtn ? `<div class="ui-card-footer">${hitlBtn}</div>` : ''}
      </article>
    `;
  }

  async openRecommendation(recId) {
    const inbox = await fetch('/api/manager/inbox').then((r) => r.json());
    const item = inbox.find((i) => i.ref_id === recId || i.id === recId);
    if (item) {
      this.onOpenRecommendation?.(item);
    }
  }
}
