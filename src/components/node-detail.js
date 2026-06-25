import { store } from '../data/store.js';
import { orchestrator } from '../agents/orchestrator.js';

export class NodeDetailInspector {
  constructor(panelId, onTriggerAction) {
    this.panelId = panelId;
    this.onTriggerAction = onTriggerAction; // Callback to open drawers (type, stakeholderId)
    this.currentNodeId = null;
  }

  inspect(nodeId) {
    this.currentNodeId = nodeId;
    this.render();
  }

  render() {
    const panel = document.getElementById(this.panelId);
    if (!panel) return;

    if (!this.currentNodeId) {
      panel.innerHTML = `
        <h3 style="font-size:13px;font-weight:600;margin-bottom:8px">Stakeholder Inspector</h3>
        <p style="font-size:12px;color:var(--color-text-secondary);margin:0">Click any stakeholder node in the graph to inspect engagement details, AI classification labels, recommended collateral, and generate emails.</p>
      `;
      return;
    }

    const stakeholder = store.getStakeholder(this.currentNodeId);
    if (!stakeholder) return;

    // Status badges matching layout
    const statusBadges = {
      champion: 'badge-green',
      'at-risk': 'badge-amber',
      ghosting: 'badge-red',
      neutral: 'badge-amber',
      unengaged: 'badge-gray'
    };

    const labelHtml = stakeholder.labels.map(l => `<span class="badge badge-gray" style="font-size:9.5px;padding:1px 6px;margin:2px 2px 0 0">${l}</span>`).join('');

    panel.innerHTML = `
      <div class="slide-in">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <div>
            <h3 style="font-size:14px;font-weight:700;color:var(--color-text-primary)">${stakeholder.name}</h3>
            <div style="font-size:11px;color:var(--color-text-secondary);margin-top:1px">${stakeholder.title} — ${stakeholder.department}</div>
          </div>
          <span class="badge ${statusBadges[stakeholder.status]}">${stakeholder.status}</span>
        </div>

        <div class="detail-card">
          <div class="stat-row">
            <span style="color:var(--color-text-secondary)">Heat score</span>
            <span style="font-weight:700;color:${stakeholder.heatScore > 7 ? 'var(--color-text-success)' : stakeholder.heatScore > 3 ? 'var(--color-text-warning)' : 'var(--color-text-danger)'}">${stakeholder.heatScore} / 10</span>
          </div>
          <div class="stat-row">
            <span style="color:var(--color-text-secondary)">Inbound / Outbound</span>
            <span style="font-weight:600">${stakeholder.ib}% / ${stakeholder.ob}%</span>
          </div>
          <div class="stat-row">
            <span style="color:var(--color-text-secondary)">Last touchpoint</span>
            <span>${stakeholder.lastTouchpoint}</span>
          </div>
        </div>

        <div style="margin-top:10px">
          <div style="font-size:11px;font-weight:600;color:var(--color-text-secondary);margin-bottom:4px">AI Assigned Labels:</div>
          <div style="display:flex;flex-wrap:wrap;margin-bottom:8px">${labelHtml || '<span style="font-size:11px;color:var(--color-text-tertiary)">None assigned</span>'}</div>
        </div>

        <p style="font-size:11.5px;color:var(--color-text-secondary);margin:8px 0 12px;background:rgba(255,255,255,0.02);padding:8px;border-radius:4px;border-left:2px solid var(--color-border-primary)">
          ${stakeholder.note}
        </p>

        <!-- Dynamic Action buttons -->
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px">
          <button class="btn btn-outline btn-sm" id="inspect-draft-email-btn" style="padding:6px">
            <i class="ti ti-mail-fast" style="color:#3b82f6"></i> Draft Email
          </button>
          <button class="btn btn-outline btn-sm" id="inspect-find-collateral-btn" style="padding:6px">
            <i class="ti ti-files" style="color:#1d9e75"></i> Match Collateral
          </button>
        </div>
        
        <div style="display:grid;grid-template-columns:1fr;gap:6px">
          <button class="btn btn-outline btn-sm" id="inspect-outreach-timeline-btn" style="padding:6px">
            <i class="ti ti-timeline" style="color:#fbbf24"></i> Outreach Plan
          </button>
        </div>
      </div>
    `;

    // Hook events
    document.getElementById('inspect-draft-email-btn').addEventListener('click', () => {
      this.onTriggerAction('email', this.currentNodeId);
    });

    document.getElementById('inspect-find-collateral-btn').addEventListener('click', () => {
      this.onTriggerAction('collateral', this.currentNodeId);
    });

    document.getElementById('inspect-outreach-timeline-btn').addEventListener('click', () => {
      this.onTriggerAction('timeline', this.currentNodeId);
    });

  }
}
export default NodeDetailInspector;
