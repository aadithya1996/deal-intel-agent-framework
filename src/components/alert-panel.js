import { store } from '../data/store.js';

export class AlertPanelFeed {
  constructor(containerId, onTriggerAction) {
    this.containerId = containerId;
    this.onTriggerAction = onTriggerAction;
    this.init();
  }

  init() {
    store.on('change', () => this.render());
    store.on('alert:new', () => this.render());
    this.render();
  }

  render() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    const alerts = store.getAlerts(true); // Active alerts only

    if (alerts.length === 0) {
      container.innerHTML = `
        <div style="font-size:12px;color:var(--color-text-tertiary);text-align:center;padding:20px 0">
          <i class="ti ti-circle-check" style="font-size:24px;color:var(--color-text-success)"></i>
          <div style="margin-top:6px">No active deal risks identified!</div>
        </div>
      `;
      return;
    }

    const alertHtml = alerts.map(a => {
      const severityClass = a.severity === 'critical' ? 'alert-danger' : a.severity === 'warning' ? 'alert-warn' : 'alert-info';
      const icon = a.severity === 'critical' ? 'ti-flame' : a.severity === 'warning' ? 'ti-eye-off' : 'ti-info-circle';
      
      const stakeholder = a.stakeholderId ? store.getStakeholder(a.stakeholderId) : null;
      const targetName = stakeholder ? stakeholder.name : 'Deal General';

      const actionsHtml = a.suggestedActions.map(action => `<li style="margin-top:3px">${action}</li>`).join('');

      return `
        <div class="alert-row ${severityClass}" id="alert-card-${a.id}">
          <div style="display:flex;width:100%;gap:10px">
            <i class="ti ${icon}" style="font-size:16px;flex-shrink:0;margin-top:2px"></i>
            <div style="flex-grow:1">
              <div style="font-weight:600;display:flex;justify-content:space-between;align-items:center">
                <span>${a.severity.toUpperCase()} ALERT</span>
                <span style="font-size:9.5px;color:var(--color-text-secondary);font-weight:normal">${this.formatTime(a.timestamp)}</span>
              </div>
              <p style="margin-top:4px;font-size:11.5px;line-height:1.4">${a.message}</p>
              
              <div style="margin-top:8px;font-size:11px;border-top:0.5px solid rgba(255,255,255,0.05);padding-top:6px">
                <div style="font-weight:600;margin-bottom:2px">AI Suggested Actions:</div>
                <ul style="padding-left:12px;list-style-type:disc;color:var(--color-text-secondary)">
                  ${actionsHtml}
                </ul>
              </div>
              
              <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px">
                <button class="btn btn-sm btn-outline dismiss-alert-btn" data-id="${a.id}" style="font-size:9.5px;padding:2px 6px">
                  Dismiss
                </button>
                ${stakeholder ? `
                  <button class="btn btn-sm btn-primary action-alert-btn" data-stakeholder="${a.stakeholderId}" style="font-size:9.5px;padding:2px 6px">
                    Draft Outreach
                  </button>
                ` : ''}
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = alertHtml;

    // Attach event listeners
    container.querySelectorAll('.dismiss-alert-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        store.dismissAlert(id);
      });
    });

    container.querySelectorAll('.action-alert-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const stakeholderId = btn.getAttribute('data-stakeholder');
        this.onTriggerAction('email', stakeholderId);
      });
    });
  }

  formatTime(isoString) {
    const diffMs = Date.now() - new Date(isoString).getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return new Date(isoString).toLocaleDateString();
  }
}
export default AlertPanelFeed;
