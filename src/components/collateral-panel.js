import { store } from '../data/store.js';
import { orchestrator } from '../agents/orchestrator.js';

export class CollateralPanelSelector {
  constructor(drawerId, onInsertToEmail) {
    this.drawerId = drawerId;
    this.onInsertToEmail = onInsertToEmail; // Callback passing (title, summary) to email panel
    this.stakeholderId = null;
    this.init();
  }

  init() {
    this.drawer = document.getElementById(this.drawerId);
    this.closeBtn = document.getElementById('close-collateral-drawer');
    this.container = document.getElementById('collateral-list-container');

    this.closeBtn.addEventListener('click', () => this.close());
  }

  async open(stakeholderId) {
    this.stakeholderId = stakeholderId;
    const stakeholder = store.getStakeholder(stakeholderId);
    if (!stakeholder) return;

    document.getElementById('collateral-target-name').textContent = `${stakeholder.name} (${stakeholder.title})`;
    
    // Set loading state
    this.container.innerHTML = `
      <div style="font-size:12px;color:var(--color-text-secondary);text-align:center;padding:30px 0">
        <i class="ti ti-loader animate-spin" style="animation: spin 1s linear infinite; font-size:20px"></i>
        <div style="margin-top:6px">Running AI Matcher...</div>
      </div>
    `;

    // Slide in
    this.drawer.classList.add('active');

    try {
      const recommendations = await orchestrator.recommendCollateral(stakeholderId);
      this.render(recommendations);
    } catch (e) {
      console.error(e);
      this.container.innerHTML = `<p style="font-size:12px;color:var(--color-text-danger)">Failed to match collateral. Check API settings.</p>`;
    }
  }

  close() {
    this.drawer.classList.remove('active');
  }

  render(recommendations) {
    if (recommendations.length === 0) {
      this.container.innerHTML = `<p style="font-size:12px;color:var(--color-text-secondary)">No specific collateral suggestions found.</p>`;
      return;
    }

    const html = recommendations.map(rec => {
      // Find full description from library, fallback to rec itself
      const fullDoc = store.getCollateral().find(c => c.id === rec.id) || rec || {};
      const badgeStyle = 
        fullDoc.type === 'case_study' ? 'badge-green' : 
        fullDoc.type === 'security_brief' ? 'badge-red' : 
        fullDoc.type === 'roi_deck' ? 'badge-amber' : 'badge-info';

      return `
        <div class="panel" style="padding:10px 12px; background:var(--color-background-secondary); border-color:var(--color-border-tertiary)">
          <div style="display:flex;justify-content:space-between;align-items:flex-start">
            <span class="badge ${badgeStyle}" style="font-size:9px;padding:1px 6px">${fullDoc.type?.replace('_', ' ')}</span>
            <span style="font-size:11px;font-weight:bold;color:var(--color-text-success)">${rec.relevanceScore}% match</span>
          </div>
          
          <h4 style="font-size:12.5px;font-weight:600;margin-top:6px;color:var(--color-text-primary)">${fullDoc.title}</h4>
          <p style="font-size:11px;color:var(--color-text-secondary);margin-top:4px;line-height:1.35">${fullDoc.summary}</p>
          
          <div style="background:rgba(255,255,255,0.02);padding:6px;border-radius:4px;border-left:2px solid var(--color-border-primary);margin-top:8px;font-size:11px;font-style:italic">
            "${rec.introBlurb}"
          </div>

          <button class="btn btn-sm btn-primary insert-collateral-btn" 
                  data-id="${fullDoc.id}"
                  data-title="${fullDoc.title}" 
                  data-summary="${fullDoc.summary}" 
                  style="width:100%;margin-top:8px;font-size:10px;padding:4px">
            <i class="ti ti-plus"></i> Inject into Email Pitch
          </button>
        </div>
      `;
    }).join('');

    this.container.innerHTML = html;

    // Attach click events
    this.container.querySelectorAll('.insert-collateral-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const title = btn.getAttribute('data-title');
        const summary = btn.getAttribute('data-summary');
        const id = btn.getAttribute('data-id');
        
        // Execute callback to send it to email composer, close collateral panel
        this.onInsertToEmail(title, summary, id);
        this.close();
      });
    });
  }
}
export default CollateralPanelSelector;
