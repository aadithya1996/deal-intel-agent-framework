import { store } from '../data/store.js';
import { orchestrator } from '../agents/orchestrator.js';

export class OutreachSequenceTimeline {
  constructor(drawerId) {
    this.drawerId = drawerId;
    this.stakeholderId = null;
    this.init();
  }

  init() {
    this.drawer = document.getElementById(this.drawerId);
    this.closeBtn = document.getElementById('close-timeline-drawer');
    this.container = document.getElementById('timeline-steps-container');

    this.closeBtn.addEventListener('click', () => this.close());
  }

  async open(stakeholderId) {
    this.stakeholderId = stakeholderId;
    const stakeholder = store.getStakeholder(stakeholderId);
    if (!stakeholder) return;

    document.getElementById('timeline-target-name').textContent = `${stakeholder.name} (${stakeholder.title})`;
    
    // Set loading state
    this.container.innerHTML = `
      <div style="font-size:12px;color:var(--color-text-secondary);text-align:center;padding:30px 0">
        <i class="ti ti-loader animate-spin" style="animation: spin 1s linear infinite; font-size:20px"></i>
        <div style="margin-top:6px">Building Outreach Sequence...</div>
      </div>
    `;

    // Slide in
    this.drawer.classList.add('active');

    try {
      const sequence = await orchestrator.generateOutreachTimeline(stakeholderId);
      this.render(sequence.steps || []);
    } catch (e) {
      console.error(e);
      this.container.innerHTML = `<p style="font-size:12px;color:var(--color-text-danger)">Failed to generate plan. Please verify API settings.</p>`;
    }
  }

  close() {
    this.drawer.classList.remove('active');
  }

  render(steps) {
    if (steps.length === 0) {
      this.container.innerHTML = `<p style="font-size:12px;color:var(--color-text-secondary)">No custom steps generated.</p>`;
      return;
    }

    const channelIcons = {
      email: 'ti-mail-fast',
      linkedin: 'ti-brand-linkedin',
      slack: 'ti-brand-slack',
      call: 'ti-phone',
      meeting: 'ti-video'
    };

    const channelColors = {
      email: '#3b82f6',
      linkedin: '#0a66c2',
      slack: '#4a154b',
      call: '#10b981',
      meeting: '#ef4444'
    };

    const html = steps.map((step, index) => {
      const icon = channelIcons[step.channel] || 'ti-message';
      const color = channelColors[step.channel] || '#71717a';

      return `
        <div class="timeline-step" style="position:relative;margin-bottom:4px">
          <!-- Dot timeline indicator -->
          <div style="position:absolute;left:-26px;top:2px;width:20px;height:20px;border-radius:50%;background:${color};display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;z-index:2">
            <i class="ti ${icon}"></i>
          </div>
          
          <div class="panel" style="padding:10px 12px;background:var(--color-background-secondary);border-color:var(--color-border-tertiary)">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <span style="font-weight:bold;font-size:11px;color:${color}">${step.day.toUpperCase()}</span>
              <span class="badge badge-gray" style="font-size:9px;padding:1px 5px;text-transform:uppercase">${step.channel}</span>
            </div>
            
            <h4 style="font-size:12.5px;font-weight:600;margin-top:4px;color:var(--color-text-primary)">${step.action}</h4>
            <p style="font-size:11px;color:var(--color-text-secondary);margin-top:2px;line-height:1.4">${step.description}</p>
          </div>
        </div>
      `;
    }).join('');

    this.container.innerHTML = html;
  }
}
export default OutreachSequenceTimeline;
