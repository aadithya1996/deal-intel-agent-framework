const PRE_HITL_STEPS = [
  { id: 'gather', label: 'Gather context', detail: 'SQL snapshot — no LLM' },
  { id: 'deal_referee', label: 'Deal referee', detail: 'Combined stakeholder scan + slippage + rep audit' },
  { id: 'calibration_critic', label: 'Calibration critic', detail: 'Merge signals, suppress false positives' },
  { id: 'feedback_composer', label: 'Feedback composer', detail: 'Draft email for manager/rep' },
  { id: 'emit_recommendation', label: 'Emit recommendation', detail: 'alert_raised + recommendation_made' },
  { id: 'hitl_gate', label: 'HITL gate', detail: 'interrupt() — graph paused' },
];

const POST_HITL_STEPS = [
  { id: 'gated_write', label: 'Gated write', detail: 'Send only after manager approves' },
  { id: 'post_hitl_finalize', label: 'Post-HITL finalize', detail: 'Dismiss or route to rep' },
];

export class LiveLanePanel {
  constructor(rootEl, { onOpenRecommendation, onReload, mode = 'standalone' } = {}) {
    this.root = rootEl;
    this.mode = mode;
    this.onOpenRecommendation = onOpenRecommendation;
    this.onReload = onReload;
    this.running = false;
    this.streamSource = null;
    this.stepState = {};
    this.lastResult = null;
    this.dealId = null;
    this.dealName = null;

    if (mode === 'embedded') {
      this.renderEmbeddedShell();
    } else {
      this.renderShell();
    }

    this.runBtn = this.root.querySelector('#mc-live-lane-run');
    this.dealSelect = this.root.querySelector('#mc-live-lane-deal');
    this.statusEl = this.root.querySelector('#mc-live-lane-status');
    this.pipelineEl = this.root.querySelector('#mc-live-lane-pipeline');
    this.outputEl = this.root.querySelector('#mc-live-lane-output');
    this.openBtn = this.root.querySelector('#mc-live-lane-open-compose');

    this.runBtn?.addEventListener('click', () => this.run());
    this.openBtn?.addEventListener('click', () => this.openRecommendation());
    this.resetPipeline();
  }

  /**
   * Populate deal selector from the active demo run (dynamic company names).
   */
  loadDeals(deals = []) {
    if (this.mode !== 'standalone' || !this.dealSelect) return;

    const prev = this.dealSelect.value;
    if (!deals.length) {
      this.dealSelect.innerHTML = '<option value="">Start a demo run first</option>';
      this.dealSelect.disabled = true;
      if (this.runBtn) this.runBtn.disabled = true;
      return;
    }

    this.dealSelect.disabled = false;
    if (this.runBtn) this.runBtn.disabled = false;
    this.dealSelect.innerHTML = deals.map((d) => {
      const suffix = d.narrative_label ? ` (${d.narrative_label})` : '';
      return `<option value="${d.id}">${d.name}${suffix}</option>`;
    }).join('');

    if (deals.some((d) => d.id === prev)) {
      this.dealSelect.value = prev;
    } else {
      this.dealSelect.value = deals[0].id;
    }
  }

  bindToDeal(dealId, dealName) {
    this.dealId = dealId;
    this.dealName = dealName || dealId;
    if (this.mode === 'embedded') {
      this.resetPipeline();
      this.updateStatus([
        `<strong>Deal:</strong> ${this.dealName}`,
        '<strong>Status:</strong> Idle — advance timeline to trigger agents',
      ]);
    } else if (this.dealSelect) {
      this.dealSelect.value = dealId;
    }
  }

  renderEmbeddedShell() {
    this.root.innerHTML = `
      <div class="mc-live-lane mc-live-lane--embedded">
        <div class="mc-live-lane-meta ui-muted-box" id="mc-live-lane-status">
          <span><strong>Engine:</strong> @langchain/langgraph</span>
          <span><strong>Trigger:</strong> Timeline slider at alert beats</span>
          <span><strong>Status:</strong> Waiting for timeline…</span>
        </div>
        <div class="mc-live-lane-grid mc-live-lane-grid--embedded">
          <section class="ui-card mc-live-lane-pipeline-card">
            <div class="ui-card-header">
              <h3 class="ui-card-title">Agent pipeline</h3>
              <p class="ui-card-description">Updates live as the timeline runs LangGraph for this deal</p>
            </div>
            <div class="ui-card-content" id="mc-live-lane-pipeline"></div>
          </section>
          <section class="ui-card mc-live-lane-output-card">
            <div class="ui-card-header">
              <h3 class="ui-card-title">Agent output</h3>
              <p class="ui-card-description">Verdicts and draft from the current run</p>
            </div>
            <div class="ui-card-content mc-live-lane-output" id="mc-live-lane-output">
              <div class="ui-empty" style="height:auto;padding:2rem 0">
                <p class="ui-empty-desc">Advance the timeline — agents run here in sync with the slider.</p>
              </div>
            </div>
            <div class="ui-card-footer">
              <button class="btn btn-outline btn-sm" id="mc-live-lane-open-compose" type="button" disabled>
                <i class="ti ti-mail-forward"></i> Open in Compose Drawer
              </button>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  renderShell() {
    this.root.innerHTML = `
      <div class="mc-live-lane">
        <header class="mc-live-lane-header">
          <div>
            <h2 class="mc-live-lane-title"><i class="ti ti-git-branch"></i> LangGraph Live Lane</h2>
            <p class="mc-live-lane-subtitle">
              Real <code>@langchain/langgraph</code> StateGraph with SqliteSaver checkpoints.
              On timeline advance, the live lane runs automatically when an alert beat is reached.
              Use Run here to replay or debug a deal at the current sim time.
            </p>
          </div>
          <div class="mc-live-lane-controls">
            <label class="ui-label" for="mc-live-lane-deal">Deal</label>
            <select class="select-input mc-live-lane-deal-select" id="mc-live-lane-deal">
              <option value="">Loading deals…</option>
            </select>
            <button class="btn btn-primary" id="mc-live-lane-run" type="button">
              <i class="ti ti-player-play"></i> Run Live Lane
            </button>
          </div>
        </header>

        <div class="mc-live-lane-meta ui-muted-box" id="mc-live-lane-status">
          <span><strong>Engine:</strong> @langchain/langgraph</span>
          <span><strong>Checkpointer:</strong> SqliteSaver</span>
          <span><strong>Status:</strong> Idle — click Run to start</span>
        </div>

        <div class="mc-live-lane-grid">
          <section class="ui-card mc-live-lane-pipeline-card">
            <div class="ui-card-header">
              <h3 class="ui-card-title">Agent pipeline</h3>
              <p class="ui-card-description">Live stage updates during graph execution</p>
            </div>
            <div class="ui-card-content" id="mc-live-lane-pipeline"></div>
          </section>

          <section class="ui-card mc-live-lane-output-card">
            <div class="ui-card-header">
              <h3 class="ui-card-title">Agent output</h3>
              <p class="ui-card-description">Summaries from each completed node</p>
            </div>
            <div class="ui-card-content mc-live-lane-output" id="mc-live-lane-output">
              <div class="ui-empty" style="height:auto;padding:2rem 0">
                <p class="ui-empty-desc">Run the live lane to see agent verdicts and draft output.</p>
              </div>
            </div>
            <div class="ui-card-footer">
              <button class="btn btn-outline btn-sm" id="mc-live-lane-open-compose" type="button" disabled>
                <i class="ti ti-mail-forward"></i> Open in Compose Drawer
              </button>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  resetPipeline() {
    this.stepState = {};
    [...PRE_HITL_STEPS, ...POST_HITL_STEPS].forEach((s) => {
      this.stepState[s.id] = { status: 'pending', summary: null };
    });
    this.renderPipeline();
    this.outputEl.innerHTML = `
      <div class="ui-empty" style="height:auto;padding:2rem 0">
        <p class="ui-empty-desc">Run the live lane to see agent verdicts and draft output.</p>
      </div>`;
    this.openBtn.disabled = true;
    this.lastResult = null;
  }

  renderPipeline() {
    const renderGroup = (title, steps) => `
      <div class="mc-pipeline-group">
        <h4 class="mc-pipeline-group-title">${title}</h4>
        <div class="mc-pipeline-steps">
          ${steps.map((step) => this.renderStep(step)).join('')}
        </div>
      </div>
    `;

    this.pipelineEl.innerHTML =
      renderGroup('Pre-HITL (automated)', PRE_HITL_STEPS) +
      renderGroup('Post-HITL (after manager action)', POST_HITL_STEPS);
  }

  renderStep(step) {
    const state = this.stepState[step.id] || { status: 'pending' };
    const icon =
      state.status === 'running' ? 'ti-loader mc-spin' :
      state.status === 'complete' ? 'ti-check' :
      state.status === 'paused' ? 'ti-hand-stop' :
      state.status === 'skipped' ? 'ti-minus' :
      'ti-circle';

    return `
      <div class="mc-pipeline-step mc-pipeline-step--${state.status}${step.parallel ? ' mc-pipeline-step--parallel' : ''}" data-node="${step.id}">
        <div class="mc-pipeline-step-marker"><i class="ti ${icon}"></i></div>
        <div class="mc-pipeline-step-body">
          <div class="mc-pipeline-step-label">${step.label}${step.parallel ? ' <span class="ui-badge ui-badge-outline">parallel</span>' : ''}</div>
          <div class="mc-pipeline-step-detail">${state.summary || step.detail}</div>
        </div>
      </div>
    `;
  }

  setStep(nodeId, patch) {
    this.stepState[nodeId] = { ...this.stepState[nodeId], ...patch };
    const el = this.pipelineEl.querySelector(`[data-node="${nodeId}"]`);
    if (el) {
      const step = [...PRE_HITL_STEPS, ...POST_HITL_STEPS].find((s) => s.id === nodeId);
      if (step) {
        el.outerHTML = this.renderStep(step);
      }
    }
  }

  appendOutput(nodeId, summary) {
    const empty = this.outputEl.querySelector('.ui-empty');
    if (empty) empty.remove();

    const label = [...PRE_HITL_STEPS, ...POST_HITL_STEPS].find((s) => s.id === nodeId)?.label || nodeId;
    const block = document.createElement('div');
    block.className = 'mc-live-lane-output-block';
    block.innerHTML = `
      <div class="mc-live-lane-output-node">${label}</div>
      <div class="mc-live-lane-output-summary">${summary || 'Complete'}</div>
    `;
    this.outputEl.appendChild(block);
    block.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  updateStatus(parts) {
    this.statusEl.innerHTML = parts.map((p) => `<span>${p}</span>`).join('');
  }

  async run() {
    if (this.running) return;

    const dealId = this.dealSelect?.value;
    if (!dealId) return;

    this.running = true;
    this.resetPipeline();
    this.runBtn.disabled = true;
    this.runBtn.innerHTML = '<i class="ti ti-loader mc-spin"></i> Running…';

    const dealLabel = this.dealSelect.selectedOptions[0]?.textContent || dealId;
    this.updateStatus([
      '<strong>Engine:</strong> @langchain/langgraph',
      '<strong>Checkpointer:</strong> SqliteSaver',
      `<strong>Status:</strong> Running on ${dealLabel}…`,
    ]);

    if (this.streamSource) {
      this.streamSource.close();
      this.streamSource = null;
    }

    this.streamSource = new EventSource(`/api/demo/run-live-lane/stream?deal_id=${encodeURIComponent(dealId)}`);

    this.streamSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        this.handleStreamEvent(data);
      } catch (e) {
        console.error('Live lane SSE parse error', e);
      }
    };

    this.streamSource.onerror = () => {
      this.finishRun(false);
    };
  }

  handleStreamEvent(data) {
    if (data.type === 'connected') return;

    if (data.type === 'timeline_batch_started') {
      if (this.mode === 'embedded' && data.deals?.some((d) => d.deal_id === this.dealId)) {
        this.resetPipeline();
        this.updateStatus([
          `<strong>Deal:</strong> ${this.dealName || this.dealId}`,
          '<strong>Status:</strong> Timeline triggered agent run…',
        ]);
      }
      return;
    }

    if (this.mode === 'embedded' && data.deal_id && data.deal_id !== this.dealId) {
      return;
    }

    if (data.type === 'run_started') {
      if (data.source === 'timeline') {
        this.resetPipeline();
      }
      this.updateStatus([
        '<strong>Engine:</strong> @langchain/langgraph',
        `<strong>Thread:</strong> ${data.thread_id || '…'}`,
        `<strong>Status:</strong> ${data.source === 'timeline' ? 'Timeline-synced run' : 'Graph started'}`,
      ]);
      return;
    }

    if (data.type === 'node_complete') {
      const status = data.node === 'hitl_gate' ? 'paused'
        : data.skipped ? 'skipped'
        : 'complete';
      this.setStep(data.node, { status, summary: data.summary });

      if (data.summary) this.appendOutput(data.node, data.summary);

      if (data.node !== 'hitl_gate') {
        this.updateStatus([
          '<strong>Engine:</strong> @langchain/langgraph',
          `<strong>Thread:</strong> ${this.lastResult?.thread_id || data.thread_id || '…'}`,
          `<strong>Status:</strong> Completed <em>${data.node.replace(/_/g, ' ')}</em>`,
        ]);
      }
      return;
    }

    if (data.type === 'run_complete') {
      this.lastResult = data;
      this.handleRunComplete(data);
      this.finishRun(true);
      return;
    }

    if (data.type === 'error') {
      this.updateStatus([
        '<strong>Status:</strong> <span style="color:var(--color-text-danger)">Error</span>',
        data.message,
      ]);
      this.finishRun(false);
    }
  }

  handleRunComplete(result) {
    if (result.status === 'awaiting_approval') {
      this.setStep('hitl_gate', { status: 'paused', summary: 'Awaiting manager approval in Compose Drawer' });
      this.updateStatus([
        '<strong>Engine:</strong> @langchain/langgraph',
        `<strong>Thread:</strong> ${result.langgraph_thread_id}`,
        '<strong>Status:</strong> Paused at HITL gate — approve in Action Queue or Compose Drawer',
      ]);
      this.openBtn.disabled = false;
      this.renderVerdictCards(result);
      this.onReload?.();
      return;
    }

    if (result.status === 'clear' || result.status === 'monitor') {
      this.setStep('calibration_critic', { status: 'complete', summary: `Critic: ${result.status}` });
      POST_HITL_STEPS.forEach((s) => this.setStep(s.id, { status: 'skipped' }));
      this.updateStatus([
        '<strong>Status:</strong> Critic cleared — no alert surfaced',
      ]);
      return;
    }

    this.updateStatus([`<strong>Status:</strong> ${result.status}`]);
  }

  renderVerdictCards(result) {
    const cards = [];
    if (result.slippage?.summary) {
      cards.push({ title: 'Slippage', body: result.slippage.summary, badge: result.slippage.severity });
    }
    if (result.repAudit?.summary) {
      cards.push({ title: 'Rep audit', body: result.repAudit.summary, badge: result.repAudit.severity });
    }
    if (result.critic?.merged_summary) {
      cards.push({ title: 'Critic', body: result.critic.merged_summary, badge: result.critic.decision });
    }
    if (result.composer?.primary_draft?.subject) {
      cards.push({
        title: 'Draft',
        body: `"${result.composer.primary_draft.subject}" → ${result.composer.primary_draft.to}`,
        badge: 'draft',
      });
    }

    if (cards.length) {
      const wrap = document.createElement('div');
      wrap.className = 'mc-live-lane-verdicts';
      wrap.innerHTML = cards.map((c) => `
        <div class="ui-card" style="margin-bottom:0.5rem">
          <div class="ui-card-header" style="padding:0.75rem">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem">
              <strong style="font-size:0.8125rem">${c.title}</strong>
              <span class="ui-badge ui-badge-secondary">${c.badge}</span>
            </div>
            <p style="font-size:0.8125rem;margin-top:0.35rem;color:hsl(var(--muted-foreground))">${c.body}</p>
          </div>
        </div>
      `).join('');
      this.outputEl.appendChild(wrap);
    }
  }

  handleHitlResume(data) {
    const action = data.action;
    const resumeEvents = data.resume_events || [];

    resumeEvents.forEach((evt) => {
      if (evt.type === 'node_started' && evt.node) {
        this.setStep(evt.node, { status: 'running' });
      }
      if (evt.type === 'node_complete' && evt.node) {
        this.setStep(evt.node, { status: 'complete', summary: evt.summary });
        if (evt.summary) this.appendOutput(evt.node, evt.summary);
      }
    });

    if (action === 'approve') {
      this.setStep('gated_write', { status: 'complete', summary: 'Approved email sent' });
      this.setStep('post_hitl_finalize', { status: 'skipped' });
      this.setStep('hitl_gate', { status: 'complete', summary: 'Manager approved' });
    } else {
      this.setStep('post_hitl_finalize', { status: 'complete', summary: action === 'dismiss' ? 'Dismissed' : 'Routed to rep' });
      this.setStep('gated_write', { status: 'skipped' });
      this.setStep('hitl_gate', { status: 'complete', summary: `Manager: ${action}` });
    }

    this.openBtn.disabled = true;
    this.updateStatus([
      '<strong>Engine:</strong> @langchain/langgraph',
      `<strong>Status:</strong> Graph resumed — ${data.message || action}`,
    ]);
  }

  async openRecommendation() {
    if (!this.lastResult?.recommendation_id) return;
    const recId = this.lastResult.recommendation_id;
    const inbox = await fetch('/api/manager/inbox').then((r) => r.json());
    const item = inbox.find((i) => i.ref_id === recId || i.id === recId);
    if (item) {
      this.onOpenRecommendation?.(item);
      return;
    }
    this.onOpenRecommendation?.({
      id: recId,
      ref_id: recId,
      item_type: 'recommendation',
      payload: {
        alert_id: this.lastResult.alert_id,
        draft: this.lastResult.composer?.primary_draft,
      },
    }, {
      severity: this.lastResult.critic?.severity || 'critical',
      summary: this.lastResult.critic?.merged_summary || this.lastResult.slippage?.summary,
      evidence: this.lastResult.slippage?.symptoms?.map((s) => s.detail) || [],
    });
  }

  finishRun(success) {
    if (this.streamSource) {
      this.streamSource.close();
      this.streamSource = null;
    }
    this.running = false;
    this.runBtn.disabled = false;
    this.runBtn.innerHTML = '<i class="ti ti-player-play"></i> Run Live Lane';
    if (!success && !this.lastResult) {
      this.updateStatus([
        '<strong>Status:</strong> Stream ended — check server logs',
      ]);
    }
  }
}
