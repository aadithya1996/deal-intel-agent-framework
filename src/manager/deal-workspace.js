import { api } from './api.js';
import { RelationshipGraphRenderer } from '../components/relationship-graph-core.js';

class DealWorkspace {
  constructor(detailPanelEl) {
    this.detailPanel = detailPanelEl;
    this.currentDealId = null;
    this.repTools = null;
    this.lastSelectedNode = null;
    this.graphRenderer = new RelationshipGraphRenderer('mc-graph-svg', {
      resetZoomBtnId: 'mc-reset-zoom',
      onSelectNode: (node) => this.showStakeholderDetail(node),
    });
  }

  setRepTools(repTools) {
    this.repTools = repTools;
  }

  async openDeal(dealId, dealName, arr, stage, repName) {
    this.currentDealId = dealId;
    this.repTools?.setDeal(dealId);
    this.updateDealMeta(dealName, arr, stage, repName);

    this.detailPanel.innerHTML = `
      <div class="ui-empty mc-detail-placeholder">
        <i class="ti ti-files ui-empty-icon"></i>
        <p class="ui-empty-desc">Select an item on the Evidence tab — or click a stakeholder on the Graph tab</p>
      </div>
    `;

    try {
      const graphData = await api.getDealGraph(dealId);
      requestAnimationFrame(() => {
        this.graphRenderer.setData(graphData.nodes, graphData.links, { scenarioDealId: dealId });
      });
    } catch (err) {
      console.error('Failed to load graph:', err);
    }
  }

  updateDealMeta(dealName, arr, stage, repName) {
    document.getElementById('mc-workspace-deal-name').textContent = dealName || this.currentDealId || 'Deal';
    document.getElementById('mc-workspace-arr').textContent = arr ? `$${(Number(arr) / 1000000).toFixed(2)}M` : '';
    document.getElementById('mc-workspace-stage').textContent = stage || '';
    document.getElementById('mc-workspace-rep').textContent = `Rep: ${repName || 'Unknown'}`;
  }

  async renderGraph() {
    if (!this.currentDealId) return null;
    try {
      const graphData = await api.getDealGraph(this.currentDealId);
      this.graphRenderer.setData(graphData.nodes, graphData.links, { scenarioDealId: this.currentDealId });
      return graphData;
    } catch (err) {
      console.error('Failed to refresh graph:', err);
      return null;
    }
  }

  async refreshSelection() {
    if (!this.currentDealId || !this.lastSelectedNode?.id) return;
    const graphData = await api.getDealGraph(this.currentDealId).catch(() => null);
    const updated = graphData?.nodes?.find((n) => n.id === this.lastSelectedNode.id);
    if (updated && this.repTools) {
      this.lastSelectedNode = updated;
      this.repTools.renderStakeholderDetail(this.detailPanel, updated);
    }
  }

  showStakeholderDetail(node) {
    this.lastSelectedNode = node;
    if (this.repTools) {
      this.repTools.renderStakeholderDetail(this.detailPanel, node);
      return;
    }
    const labels = node.labels || [];
    const heat = node.heatScore ?? 0;
    const statusBadge = node.status === 'champion' ? 'ui-badge-secondary'
      : node.status === 'ghosting' ? 'ui-badge-destructive' : 'ui-badge-outline';

    this.detailPanel.innerHTML = `
      <div class="ui-card-header" style="padding:0 0 0.75rem">
        <h3 class="ui-card-title" style="font-size:0.9375rem">${node.name}</h3>
        <p class="ui-card-description">${node.title || ''} · ${node.department || ''}</p>
      </div>

      <div class="ui-muted-box detail-card">
        <div class="stat-row">
          <span>Heat Score</span>
          <strong style="color:${heat > 5 ? 'var(--color-text-success)' : 'var(--color-text-danger)'}">${Number(heat).toFixed(1)}</strong>
        </div>
        <div class="stat-row">
          <span>Status</span>
          <span class="ui-badge ${statusBadge}">${node.status}</span>
        </div>
        <div class="stat-row">
          <span>Seniority</span>
          <span>${node.seniority || 'Unknown'}</span>
        </div>
        <div class="stat-row">
          <span>Last Touch</span>
          <span>${node.lastTouchpoint || 'Never'}</span>
        </div>
      </div>

      ${labels.length > 0 ? `
        <div style="margin-top:0.75rem">
          <span class="ui-label">AI Labels</span>
          <div style="display:flex;flex-wrap:wrap;gap:0.25rem">
            ${labels.map((l) => `<span class="ui-badge ui-badge-outline">${l}</span>`).join('')}
          </div>
        </div>
      ` : ''}

      ${node.note ? `
        <div style="margin-top:0.75rem">
          <span class="ui-label">Notes</span>
          <p style="font-size:0.8125rem;color:hsl(var(--muted-foreground));margin-top:0.25rem;line-height:1.5">${node.note}</p>
        </div>
      ` : ''}
    `;
  }

  close() {
    this.currentDealId = null;
    this.graphRenderer.selectedNodeId = null;
  }
}

export { DealWorkspace };
