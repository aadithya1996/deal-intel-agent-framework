import { api } from './api.js';

const EVENT_TYPE_LABELS = {
  stage_changed: 'Stage Change',
  email_sent: 'Email Sent',
  email_received: 'Email Received',
  call_transcribed: 'Call',
  meeting_scheduled: 'Meeting',
  meeting_cancelled: 'Meeting Cancelled',
  stakeholder_added: 'Stakeholder',
  activity_logged: 'Activity',
  alert_raised: 'Alert',
  recommendation_made: 'Recommendation',
  deal_closed_won: 'Deal Won',
  deal_closed_lost: 'Deal Lost'
};

const EVENT_TYPE_ICONS = {
  stage_changed: 'ti-arrow-up',
  email_sent: 'ti-mail-forward',
  email_received: 'ti-mail-in',
  call_transcribed: 'ti-phone',
  meeting_scheduled: 'ti-calendar',
  meeting_cancelled: 'ti-calendar-off',
  stakeholder_added: 'ti-user-plus',
  activity_logged: 'ti-activity',
  alert_raised: 'ti-alert-triangle',
  recommendation_made: 'ti-bulb',
  deal_closed_won: 'ti-trophy',
  deal_closed_lost: 'ti-x'
};

const RESOLVED_STATUSES = new Set(['resolved', 'approved', 'dismissed', 'routed']);

const STATUS_DISPLAY = {
  resolved: { label: 'Resolved', icon: 'ti-check', badgeClass: 'ui-badge-success' },
  approved: { label: 'Approved', icon: 'ti-check', badgeClass: 'ui-badge-success' },
  dismissed: { label: 'Dismissed', icon: 'ti-x', badgeClass: 'ui-badge-outline' },
  routed: { label: 'Routed to rep', icon: 'ti-arrow-forward-up', badgeClass: 'ui-badge-outline' },
};

class ActivityFeed {
  constructor(containerEl, onItemClick, dealId = null) {
    this.container = containerEl;
    this.onItemClick = onItemClick;
    this.dealId = dealId;
    this.items = [];
    this.filter = 'all';

    this.setupFilters();
  }

  setupFilters() {
    const filterBtns = document.querySelectorAll('.mc-feed-filters .toggle-btn');
    filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        filterBtns.forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        this.filter = btn.dataset.filter;
        this.render();
      });
    });
  }

  async load(asOf = null) {
    const params = {};
    if (asOf) params.as_of = asOf;
    if (this.dealId) params.deal = this.dealId;
    this.items = await api.getInbox(params);
    this.render();
  }

  prependItems(newItems) {
    this.items = [...newItems, ...this.items];
    this.render(true);
  }

  render(animateNew = false) {
    const filtered = this.filter === 'all'
      ? this.items
      : this.items.filter(item => item.item_type === this.filter);

    if (filtered.length === 0) {
      this.container.innerHTML = `
        <div class="ui-empty">
          <i class="ti ti-${this.items.length === 0 ? 'clock-hour-3' : 'filter-off'} ui-empty-icon"></i>
          <p class="ui-empty-title">${this.items.length === 0 ? 'No activity yet' : 'No matches'}</p>
          <p class="ui-empty-desc">${this.items.length === 0
            ? 'Drag the timeline slider to replay deal events across your reps\' pipelines'
            : 'Try a different filter to see more items'}</p>
        </div>
      `;
      return;
    }

    this.container.innerHTML = filtered.map((item, idx) => {
      const payload = item.payload || {};
      const isNew = animateNew && idx === 0;
      return this.renderItem(item, payload, isNew);
    }).join('');

    this.container.querySelectorAll('.ui-feed-item').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.mc-review-btn') || e.target.closest('.mc-act-alert-btn')) return;
        const idx = parseInt(el.dataset.idx, 10);
        if (this.onItemClick) {
          this.onItemClick(filtered[idx]);
        }
      });
    });

    this.container.querySelectorAll('.mc-act-alert-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const alertRef = btn.dataset.alertRef;
        const item = filtered.find((i) => i.item_type === 'alert' && i.ref_id === alertRef);
        if (item && this.onItemClick) this.onItemClick(item);
      });
    });

    this.container.querySelectorAll('.mc-review-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const refId = btn.dataset.ref;
        const item = filtered.find(i => i.ref_id === refId && i.item_type === 'recommendation');
        if (item && this.onItemClick) this.onItemClick(item);
      });
    });
  }

  renderItem(item, payload, isNew) {
    const effectiveStatus = this.getEffectiveStatus(item);
    const actionable = this.isItemActionable(item);
    const icon = EVENT_TYPE_ICONS[payload.event_type] || 'ti-circle-dot';
    const typeClass = this.getFeedItemClass(item, payload, effectiveStatus);
    const label = item.item_type === 'alert'
      ? (actionable
        ? `Alert · ${payload.severity || 'warning'}`
        : (STATUS_DISPLAY[effectiveStatus]?.label || 'Resolved'))
      : item.item_type === 'recommendation'
        ? (actionable ? 'Pending approval' : (STATUS_DISPLAY[effectiveStatus]?.label || 'Resolved'))
        : EVENT_TYPE_LABELS[payload.event_type] || item.item_type;

    const ts = new Date(item.ts).toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });

    let title = '';
    let meta = '';
    let extraHtml = '';
    let actionsHtml = '';

    if (item.item_type === 'alert') {
      title = payload.summary || 'Alert raised';
      if (payload.stakeholder_name) {
        title = `${payload.stakeholder_name}: ${title}`;
      }
      meta = `
        <span><i class="ti ti-building"></i>${item.deal_name || item.deal_id}</span>
        <span><i class="ti ti-user"></i>${item.rep_name || 'Unknown'}</span>
      `;
      if (payload.evidence?.length) {
        extraHtml = `
          <div class="ui-feed-item-evidence">
            <strong>Evidence</strong>
            <ul>${payload.evidence.map(e => `<li>${e}</li>`).join('')}</ul>
          </div>
        `;
      }
      if (payload.suggested_actions?.length) {
        extraHtml += `
          <div class="ui-feed-item-evidence ui-feed-item-actions">
            <strong>Suggested fixes</strong>
            <ul>${payload.suggested_actions.map(a => `<li>${a}</li>`).join('')}</ul>
          </div>
        `;
      }
      const linkedRec = this.getLinkedRecommendation(item.ref_id);
      const linkedRecPending = linkedRec && this.isPendingStatus(linkedRec.status);

      if (actionable) {
        actionsHtml = `
          <div class="ui-card-footer mc-feed-item-actions-row" style="padding:0.5rem 0 0;margin:0;display:flex;gap:0.5rem;flex-wrap:wrap">
            <button class="btn btn-primary btn-sm mc-act-alert-btn" data-alert-ref="${item.ref_id}">
              <i class="ti ti-clipboard-check"></i> Act on suggestions
            </button>
            ${linkedRecPending ? `
            <button class="btn btn-outline btn-sm mc-review-btn" data-ref="${linkedRec.ref_id}">
              <i class="ti ti-eye"></i> Review draft
            </button>` : ''}
          </div>
        `;
      } else {
        actionsHtml = `
          <div class="mc-feed-item-actions-row" style="padding:0.5rem 0 0;margin:0">
            ${this.renderStatusBadge(effectiveStatus)}
          </div>
        `;
      }
    } else if (item.item_type === 'recommendation') {
      title = payload.text || 'Recommendation';
      meta = `
        <span><i class="ti ti-building"></i>${item.deal_name || item.deal_id}</span>
        <span><i class="ti ti-user"></i>For rep: ${item.rep_name || 'Unknown'}</span>
      `;
      if (payload.draft) {
        extraHtml = `
          <div class="ui-feed-item-evidence">
            <span class="ui-badge ui-badge-outline">${payload.draft.subject || 'Draft ready'}</span>
          </div>
        `;
      }
      actionsHtml = actionable
        ? `
        <div class="ui-card-footer" style="padding:0.5rem 0 0;margin:0">
          <button class="btn btn-primary btn-sm mc-review-btn" data-ref="${item.ref_id}">
            <i class="ti ti-eye"></i> Review
          </button>
        </div>
      `
        : `
        <div class="mc-feed-item-actions-row" style="padding:0.5rem 0 0;margin:0">
          ${this.renderStatusBadge(effectiveStatus)}
        </div>
      `;
    } else {
      title = this.getEventTitle(payload);
      meta = `
        <span><i class="ti ti-building"></i>${payload.deal_name || item.deal_id}</span>
        <span><i class="ti ti-user"></i>${item.rep_name || payload.actor || 'System'}</span>
      `;
    }

    return `
      <article class="ui-feed-item ${typeClass}${isNew ? ' ui-feed-item--new' : ''}${!actionable ? ' ui-feed-item--acted' : ''}" data-idx="${this.items.indexOf(item)}" data-actionable="${actionable ? '1' : '0'}">
        <div class="ui-feed-item-header">
          <span class="ui-feed-item-type"><i class="ti ${icon}"></i> ${label}</span>
          <span class="ui-feed-item-ts">${ts}</span>
        </div>
        <div class="ui-feed-item-title">${title}</div>
        <div class="ui-feed-item-meta">${meta}</div>
        ${extraHtml}
        ${actionsHtml}
      </article>
    `;
  }

  getFeedItemClass(item, payload, effectiveStatus = null) {
    const status = effectiveStatus || item.status || 'awaiting_approval';
    const acted = RESOLVED_STATUSES.has(status);

    if (item.item_type === 'alert') {
      if (acted) return 'ui-feed-item--alert ui-feed-item--alert-resolved';
      return `ui-feed-item--alert${payload.severity === 'critical' ? ' ui-feed-item--alert-critical' : ''}`;
    }
    if (item.item_type === 'recommendation') {
      return acted ? 'ui-feed-item--recommendation ui-feed-item--recommendation-resolved' : 'ui-feed-item--recommendation';
    }
    return 'ui-feed-item--event';
  }

  getEventTitle(payload) {
    const eventType = payload.event_type;
    const p = payload.payload || {};

    switch (eventType) {
      case 'stage_changed':
        return `Stage: ${p.from_stage || 'New'} → ${p.to_stage}`;
      case 'email_sent':
        return `Email sent to ${p.to || 'stakeholder'}`;
      case 'email_received':
        return `Email from ${p.from || 'stakeholder'}`;
      case 'call_transcribed':
        return `Call with ${p.participants?.join(', ') || 'stakeholder'}`;
      case 'stakeholder_added':
        return `${p.name || 'Stakeholder'} added (${p.title || ''})`;
      case 'meeting_scheduled':
        return `Meeting with ${p.with || 'stakeholder'}`;
      case 'meeting_cancelled':
        return `Meeting cancelled${p.reason ? `: ${p.reason}` : ''}`;
      default:
        return eventType?.replace(/_/g, ' ') || 'Event';
    }
  }

  clear() {
    this.items = [];
    this.render();
  }

  isPendingStatus(status) {
    return !status || status === 'awaiting_approval';
  }

  getLinkedRecommendation(alertRefId) {
    return this.items.find((i) =>
      i.item_type === 'recommendation'
      && i.payload?.alert_id === alertRefId,
    ) || null;
  }

  getEffectiveStatus(item) {
    if (item.item_type === 'alert') {
      const linkedRec = this.getLinkedRecommendation(item.ref_id);
      if (linkedRec && !this.isPendingStatus(linkedRec.status)) {
        return linkedRec.status === 'dismissed' ? 'dismissed' : 'resolved';
      }
    }
    return item.status || 'awaiting_approval';
  }

  isItemActionable(item) {
    return this.isPendingStatus(this.getEffectiveStatus(item));
  }

  renderStatusBadge(status) {
    const meta = STATUS_DISPLAY[status];
    if (!meta) return '';
    return `
      <span class="ui-badge ${meta.badgeClass} mc-feed-status-badge">
        <i class="ti ${meta.icon}"></i> ${meta.label}
      </span>
    `;
  }
}

export { ActivityFeed };
