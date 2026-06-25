const NODE_LABELS = {
  gather: 'Gather context',
  deal_referee: 'Deal referee',
  slippage_detector: 'Slippage detector',
  rep_action_auditor: 'Rep auditor',
  calibration_critic: 'Calibration critic',
  feedback_composer: 'Feedback composer',
  emit_recommendation: 'Emit recommendation',
  hitl_gate: 'HITL gate',
};

const SEQUENTIAL_NODES = [
  'gather',
  'deal_referee',
  'calibration_critic',
  'feedback_composer',
  'emit_recommendation',
  'hitl_gate',
];

function formatActiveNodes(activeNodes) {
  if (!activeNodes?.length) return 'Starting…';
  return activeNodes.map((n) => NODE_LABELS[n] || n.replace(/_/g, ' ')).join(' · ');
}

export class AgentRunRibbon {
  constructor(rootEl) {
    this.root = rootEl;
    this.deals = new Map();
    this.hideTimer = null;
    this.visible = false;
    this.render();
  }

  render() {
    this.root.innerHTML = `
      <div class="mc-agent-ribbon-inner">
        <div class="mc-agent-ribbon-icon"><i class="ti ti-loader mc-spin"></i></div>
        <div class="mc-agent-ribbon-copy">
          <span class="mc-agent-ribbon-title" id="mc-agent-ribbon-title">Agents running</span>
          <span class="mc-agent-ribbon-detail" id="mc-agent-ribbon-detail"></span>
        </div>
        <div class="mc-agent-ribbon-deals" id="mc-agent-ribbon-deals"></div>
      </div>
    `;
    this.titleEl = this.root.querySelector('#mc-agent-ribbon-title');
    this.detailEl = this.root.querySelector('#mc-agent-ribbon-detail');
    this.dealsEl = this.root.querySelector('#mc-agent-ribbon-deals');
    this.hide();
  }

  showIngesting() {
    this.clearHideTimer();
    this.deals.clear();
    this.visible = true;
    this.root.hidden = false;
    this.titleEl.textContent = 'Timeline replay';
    this.detailEl.textContent = 'Ingesting CRM events…';
    this.dealsEl.innerHTML = '';
  }

  handleEvent(data) {
    if (!data) return;

    if (data.type === 'timeline_batch_started') {
      this.clearHideTimer();
      this.visible = true;
      this.root.hidden = false;
      this.deals.clear();
      for (const deal of data.deals || []) {
        this.deals.set(deal.deal_id, {
          deal_id: deal.deal_id,
          deal_name: deal.deal_name || deal.deal_id,
          status: 'queued',
          completed: new Set(),
          activeNodes: [],
        });
      }
      this.titleEl.textContent = 'Agents running';
      this.detailEl.textContent = `${data.deals?.length || 0} deal pipeline(s) triggered by timeline advance`;
      this.renderDeals();
      return;
    }

    if (data.source !== 'timeline') return;

    if (data.type === 'run_started') {
      const deal = this.ensureDeal(data.deal_id, data.deal_name);
      deal.status = 'running';
      deal.activeNodes = ['gather', 'deal_referee'];
      this.markEarlierDealsComplete(data.deal_id);
      this.renderDeals();
      return;
    }

    if (data.type === 'run_error') {
      const deal = this.ensureDeal(data.deal_id, data.deal_name);
      deal.status = 'complete';
      deal.activeNodes = [];
      this.renderDeals();
      return;
    }

    if (data.type === 'node_complete') {
      const deal = this.ensureDeal(data.deal_id, data.deal_name);
      deal.status = 'running';
      deal.completed.add(data.node);
      this.updateActiveNodes(deal, data.node);
      this.renderDeals();
      return;
    }

    if (data.type === 'run_complete') {
      const deal = this.ensureDeal(data.deal_id, data.deal_name);
      deal.status = data.status === 'awaiting_approval' ? 'paused' : 'complete';
      deal.activeNodes = [];
      this.renderDeals();
      return;
    }

    if (data.type === 'timeline_batch_complete') {
      this.titleEl.textContent = 'Agents finished';
      this.detailEl.textContent = 'Live lane complete — check Action Queue for recommendations';
      this.scheduleHide(3500);
    }
  }

  ensureDeal(dealId, dealName) {
    if (!this.deals.has(dealId)) {
      this.deals.set(dealId, {
        deal_id: dealId,
        deal_name: dealName || dealId,
        status: 'running',
        completed: new Set(),
        activeNodes: ['gather'],
      });
    } else if (dealName) {
      this.deals.get(dealId).deal_name = dealName;
    }
    return this.deals.get(dealId);
  }

  markEarlierDealsComplete(currentDealId) {
    let seenCurrent = false;
    for (const deal of this.deals.values()) {
      if (deal.deal_id === currentDealId) {
        seenCurrent = true;
        continue;
      }
      if (!seenCurrent && deal.status !== 'complete' && deal.status !== 'paused') {
        deal.status = 'complete';
        deal.activeNodes = [];
      }
    }
  }

  updateActiveNodes(deal, completedNode) {
    const next = SEQUENTIAL_NODES.find((n) => !deal.completed.has(n));
    deal.activeNodes = next ? [next] : [];
  }

  renderDeals() {
    if (!this.deals.size) {
      this.dealsEl.innerHTML = '';
      return;
    }

    this.dealsEl.innerHTML = [...this.deals.values()].map((deal) => {
      const statusClass =
        deal.status === 'running' ? 'running'
          : deal.status === 'paused' ? 'paused'
            : deal.status === 'complete' ? 'complete'
              : 'queued';

      const activity = deal.status === 'queued'
        ? 'Queued'
        : deal.status === 'complete'
          ? 'Done'
          : deal.status === 'paused'
            ? 'Paused at HITL'
            : formatActiveNodes(deal.activeNodes);

      return `
        <span class="mc-agent-ribbon-chip ${statusClass}">
          <strong>${deal.deal_name}</strong>
          <span class="mc-agent-ribbon-chip-detail">${activity}</span>
        </span>
      `;
    }).join('');
  }

  finishAdvance({ agentsSynced, agentRuns = [] }) {
    if (!agentsSynced || agentRuns.length === 0) {
      this.hide();
      return;
    }
    if (!this.visible) {
      this.showIngesting();
    }
  }

  scheduleHide(ms) {
    this.clearHideTimer();
    this.hideTimer = setTimeout(() => this.hide(), ms);
  }

  clearHideTimer() {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  hide() {
    this.clearHideTimer();
    this.visible = false;
    this.deals.clear();
    this.root.hidden = true;
  }
}
