import { api } from './api.js';

const KIND_ICONS = {
  email: 'ti-mail',
  call: 'ti-phone',
  quote: 'ti-file-invoice',
  crm: 'ti-database',
};

export class DealEvidencePanel {
  constructor(rootEl, { onSelectItem } = {}) {
    this.root = rootEl;
    this.onSelectItem = onSelectItem;
    this.filter = 'all';
    this.data = null;
    this.selectedId = null;

    this.renderShell();
    this.listEl = this.root.querySelector('#mc-evidence-list');
    this.profileEl = this.root.querySelector('#mc-evidence-profile');
    this.tabsEl = this.root.querySelector('#mc-evidence-tabs');

    this.tabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-filter]');
      if (!btn) return;
      this.filter = btn.dataset.filter;
      this.tabsEl.querySelectorAll('[data-filter]').forEach((b) => {
        b.classList.toggle('active', b.dataset.filter === this.filter);
      });
      this.renderList();
    });
  }

  renderShell() {
    this.root.innerHTML = `
      <div class="mc-evidence-panel">
        <div class="ui-card-header mc-evidence-header">
          <div>
            <h3 class="ui-card-title"><i class="ti ti-files"></i> Deal evidence</h3>
            <p class="ui-card-description">Emails, calls, quotes & CRM signals — tagged by failure family</p>
          </div>
        </div>
        <div id="mc-evidence-profile" class="mc-evidence-profile"></div>
        <div class="mc-evidence-tabs ui-tabs-list" id="mc-evidence-tabs" role="tablist">
          <button class="toggle-btn active ui-tab" data-filter="all" type="button">All</button>
          <button class="toggle-btn ui-tab" data-filter="email" type="button">Emails</button>
          <button class="toggle-btn ui-tab" data-filter="call" type="button">Calls</button>
          <button class="toggle-btn ui-tab" data-filter="quote" type="button">Quotes</button>
          <button class="toggle-btn ui-tab" data-filter="crm" type="button">CRM</button>
        </div>
        <div class="mc-evidence-list" id="mc-evidence-list">
          <div class="ui-empty" style="height:auto;padding:1.5rem 0">
            <p class="ui-empty-desc">Advance the timeline to load ingested evidence</p>
          </div>
        </div>
      </div>
    `;
  }

  async load(dealId, asOf = null) {
    if (!dealId) return;
    try {
      this.data = await api.getDealEvidence(dealId, asOf ? { as_of: asOf } : {});
      this.renderProfile();
      this.renderList();
    } catch (err) {
      console.error('Failed to load deal evidence:', err);
      const msg = err.message || 'Unknown error';
      this.listEl.innerHTML = `
        <div class="ui-empty" style="padding:1.5rem 1rem">
          <p class="ui-empty-title">Could not load evidence</p>
          <p class="ui-empty-desc">${msg}. Restart the API server with <code>npm run server</code> if you recently updated the app.</p>
        </div>`;
    }
  }

  renderProfile() {
    if (!this.data?.profile) {
      this.profileEl.innerHTML = '';
      return;
    }
    const { headline, families = [] } = this.data.profile;
    const seen = this.data.families_seen || [];
    this.profileEl.innerHTML = `
      <div class="mc-evidence-profile-inner">
        <p class="mc-evidence-headline">${headline || ''}</p>
        <div class="mc-evidence-families">
          ${(families.length ? families : seen).map((f) =>
            `<span class="ui-badge ui-badge-outline mc-family-badge">${f}</span>`
          ).join('')}
        </div>
        <div class="mc-evidence-counts ui-muted-box">
          ${this.data.counts?.email || 0} emails ·
          ${this.data.counts?.call || 0} calls ·
          ${this.data.counts?.quote || 0} quotes ·
          ${this.data.counts?.crm || 0} CRM
        </div>
      </div>
    `;
  }

  renderList() {
    if (!this.data) return;
    const items = this.data.by_kind?.[this.filter] || this.data.items || [];

    if (items.length === 0) {
      this.listEl.innerHTML = `
        <div class="ui-empty" style="height:auto;padding:1.5rem 0">
          <p class="ui-empty-desc">No ${this.filter === 'all' ? '' : this.filter + ' '}evidence ingested yet at this point in the replay</p>
        </div>`;
      return;
    }

    this.listEl.innerHTML = items.map((item) => {
      const icon = KIND_ICONS[item.kind] || 'ti-point';
      const date = new Date(item.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const families = (item.failure_families || []).slice(0, 2).map((f) =>
        `<span class="ui-badge ui-badge-outline mc-family-badge-sm">${f.split('/')[0].trim()}</span>`
      ).join('');

      return `
        <button type="button" class="mc-evidence-item${this.selectedId === item.id ? ' selected' : ''}" data-id="${item.id}">
          <div class="mc-evidence-item-icon"><i class="ti ${icon}"></i></div>
          <div class="mc-evidence-item-body">
            <div class="mc-evidence-item-title">${item.title}</div>
            <div class="mc-evidence-item-meta">${date} · ${item.actor}${item.source ? ` · ${item.source}` : ''}</div>
            <div class="mc-evidence-item-preview">${item.preview || ''}</div>
            ${families ? `<div class="mc-evidence-item-tags">${families}</div>` : ''}
          </div>
        </button>
      `;
    }).join('');

    this.listEl.querySelectorAll('.mc-evidence-item').forEach((el) => {
      el.addEventListener('click', () => {
        const item = items.find((i) => i.id === el.dataset.id);
        if (!item) return;
        this.selectedId = item.id;
        this.listEl.querySelectorAll('.mc-evidence-item').forEach((b) => b.classList.remove('selected'));
        el.classList.add('selected');
        this.onSelectItem?.(item);
      });
    });
  }

  static renderDetail(item) {
    if (!item) return '';

    const families = (item.failure_families || []).map((f) =>
      `<span class="ui-badge ui-badge-outline">${f}</span>`
    ).join(' ');

    const highlights = (item.highlights || []).length
      ? `<ul class="mc-evidence-highlights">${item.highlights.map((h) => `<li>${h}</li>`).join('')}</ul>`
      : '';

    let bodyBlock = '';
    if (item.quote) {
      bodyBlock = `
        <div class="ui-muted-box mc-quote-block">
          <div class="stat-row"><span>Amount</span><strong>$${(item.quote.amount / 1000).toFixed(0)}K</strong></div>
          <div class="stat-row"><span>Discount</span><span>${item.quote.discount_pct || 0}%</span></div>
          <div class="stat-row"><span>Term</span><span>${item.quote.term || '—'}</span></div>
          <div class="stat-row"><span>Status</span><span>${item.quote.status || '—'}</span></div>
        </div>`;
    }
    if (item.transcript) {
      bodyBlock += `<pre class="mc-evidence-transcript">${item.transcript}</pre>`;
    } else if (item.body) {
      bodyBlock += `<pre class="mc-evidence-body">${item.body}</pre>`;
    }

    const derived = item.derived && Object.keys(item.derived).length
      ? `<div class="mc-evidence-derived"><span class="ui-label">Extracted signals</span><pre>${JSON.stringify(item.derived, null, 2)}</pre></div>`
      : '';

    return `
      <div class="mc-evidence-detail">
        <div class="ui-card-header" style="padding:0 0 0.75rem">
          <h3 class="ui-card-title" style="font-size:0.9375rem">${item.title}</h3>
          <p class="ui-card-description">${new Date(item.ts).toLocaleString()} · ${item.actor} · ${item.source}</p>
        </div>
        ${families ? `<div class="mc-evidence-detail-families">${families}</div>` : ''}
        ${highlights}
        ${bodyBlock}
        ${derived}
      </div>
    `;
  }
}
