import { api } from './api.js';

/**
 * Rep-facing CRM agent tools (email, collateral, outreach, labels, graph builder)
 * adapted for the manager deal workspace — uses dealId + contactId from the graph.
 */
export class ManagerRepTools {
  constructor({ onRefresh }) {
    this.dealId = null;
    this.activeContact = null;
    this.onRefresh = onRefresh || (() => {});
    this.collateralId = null;
    this._bindGlobalActions();
  }

  setDeal(dealId) {
    this.dealId = dealId;
  }

  _bindGlobalActions() {
    document.getElementById('mc-deal-risk-scan')?.addEventListener('click', () => this.runDealRiskScan());
    document.getElementById('mc-deal-ai-analysis')?.addEventListener('click', () => this.runFullAnalysis());
    document.getElementById('mc-graph-builder-btn')?.addEventListener('click', () => this.openGraphBuilder());
    document.getElementById('mc-rep-close-email')?.addEventListener('click', () => this._closeSheet('email'));
    document.getElementById('mc-rep-close-collateral')?.addEventListener('click', () => this._closeSheet('collateral'));
    document.getElementById('mc-rep-close-outreach')?.addEventListener('click', () => this._closeSheet('outreach'));
    document.getElementById('mc-rep-close-graph')?.addEventListener('click', () => this._closeSheet('graph'));
    document.getElementById('mc-rep-overlay')?.addEventListener('click', () => this._closeAllSheets());

    document.getElementById('mc-rep-generate-email')?.addEventListener('click', () => this.generateEmail());
    document.getElementById('mc-rep-regenerate-email')?.addEventListener('click', () => this.generateEmail());
    document.getElementById('mc-rep-copy-email')?.addEventListener('click', () => this.copyEmail());
    document.getElementById('mc-rep-send-email')?.addEventListener('click', () => this.sendEmail());
    document.getElementById('mc-rep-generate-graph')?.addEventListener('click', () => this.generateGraph());
  }

  renderStakeholderDetail(panelEl, node) {
    this.activeContact = node;
    const labels = node.labels || [];
    const heat = node.heatScore ?? 0;
    const statusBadge = node.status === 'champion' ? 'ui-badge-secondary'
      : node.status === 'ghosting' ? 'ui-badge-destructive' : 'ui-badge-outline';

    panelEl.innerHTML = `
      <div class="mc-rep-tools-section">
        <div class="ui-card-header" style="padding:0 0 0.75rem">
          <h3 class="ui-card-title" style="font-size:0.9375rem">${node.name}</h3>
          <p class="ui-card-description">${node.title || ''} · ${node.department || ''}</p>
        </div>

        <div class="ui-muted-box detail-card">
          <div class="stat-row"><span>Heat Score</span><strong style="color:${heat > 5 ? 'var(--color-text-success)' : 'var(--color-text-danger)'}">${Number(heat).toFixed(1)}</strong></div>
          <div class="stat-row"><span>Status</span><span class="ui-badge ${statusBadge}">${node.status}</span></div>
          <div class="stat-row"><span>Inbound / Outbound</span><span>${node.ib ?? 0}% / ${node.ob ?? 0}%</span></div>
          <div class="stat-row"><span>Last Touch</span><span>${node.lastTouchpoint || 'Never'}</span></div>
        </div>

        ${labels.length ? `
          <div style="margin-top:0.75rem">
            <span class="ui-label">AI Labels</span>
            <div style="display:flex;flex-wrap:wrap;gap:0.25rem;margin-top:0.25rem">
              ${labels.map((l) => `<span class="ui-badge ui-badge-outline">${l}</span>`).join('')}
            </div>
          </div>` : ''}

        ${node.note ? `
          <div style="margin-top:0.75rem">
            <span class="ui-label">Notes</span>
            <p style="font-size:0.8125rem;color:hsl(var(--muted-foreground));margin-top:0.25rem;line-height:1.5">${node.note}</p>
          </div>` : ''}

        <div class="mc-rep-actions">
          <p class="ui-label" style="margin-top:1rem">Rep CRM Agents</p>
          <div class="mc-rep-actions-grid">
            <button type="button" class="btn btn-outline btn-sm" data-rep-action="email"><i class="ti ti-mail-fast"></i> Draft Email</button>
            <button type="button" class="btn btn-outline btn-sm" data-rep-action="collateral"><i class="ti ti-files"></i> Collateral</button>
            <button type="button" class="btn btn-outline btn-sm" data-rep-action="outreach"><i class="ti ti-timeline"></i> Outreach Plan</button>
            <button type="button" class="btn btn-outline btn-sm" data-rep-action="label"><i class="ti ti-tags"></i> AI Labels</button>
          </div>
          <div id="mc-rep-action-status" class="mc-rep-action-status" hidden></div>
        </div>
      </div>
    `;

    panelEl.querySelectorAll('[data-rep-action]').forEach((btn) => {
      btn.addEventListener('click', () => this.handleStakeholderAction(btn.dataset.repAction, node));
    });
  }

  async handleStakeholderAction(action, node) {
    if (!this.dealId) return;
    if (action === 'email') this.openEmail(node);
    else if (action === 'collateral') this.openCollateral(node);
    else if (action === 'outreach') this.openOutreach(node);
    else if (action === 'label') this.runContactLabels(node);
  }

  _showStatus(msg, isError = false) {
    const el = document.getElementById('mc-rep-action-status');
    if (!el) return;
    el.hidden = false;
    el.className = `mc-rep-action-status${isError ? ' mc-rep-action-status-error' : ''}`;
    el.textContent = msg;
  }

  async runContactLabels(node) {
    const btn = document.querySelector('[data-rep-action="label"]');
    if (btn) btn.disabled = true;
    this._showStatus('Running label agent…');
    try {
      const [result] = await Promise.all([
        api.labelContact(node.id),
        api.generateDealAlerts(this.dealId).catch(() => null),
      ]);
      this._showStatus(`Labels: ${(result.labels || []).join(', ') || result.archetype || 'updated'}`);
      await this.onRefresh();
    } catch (err) {
      this._showStatus(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async runFullAnalysis() {
    if (!this.dealId) return;
    const btn = document.getElementById('mc-deal-ai-analysis');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="ti ti-loader mc-spin"></i> Analyzing…';
    }
    try {
      const graph = await api.getDealGraph(this.dealId);
      const active = (graph.nodes || []).filter((n) => n.lastTouchpoint && n.lastTouchpoint !== 'Never');
      await Promise.all(active.map((n) => api.labelContact(n.id).catch(() => null)));
      await api.generateDealAlerts(this.dealId);
      await this.onRefresh();
      alert(`AI analysis complete — labeled ${active.length} active stakeholder(s). Check Action Queue for alerts.`);
    } catch (err) {
      alert(`AI analysis failed: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="ti ti-refresh"></i> Run AI Analysis';
      }
    }
  }

  async runDealRiskScan() {
    if (!this.dealId) return;
    const btn = document.getElementById('mc-deal-risk-scan');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="ti ti-loader mc-spin"></i> Scanning…';
    }
    try {
      await api.generateDealAlerts(this.dealId);
      await this.onRefresh();
      alert('Deal risk scan complete — check Action Queue for new alerts.');
    } catch (err) {
      alert(`Risk scan failed: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="ti ti-radar-2"></i> Risk Scan';
      }
    }
  }

  _openSheet(name) {
    document.getElementById('mc-rep-overlay')?.classList.add('open');
    document.querySelectorAll('.mc-rep-sheet').forEach((s) => s.classList.remove('open'));
    document.getElementById(`mc-rep-sheet-${name}`)?.classList.add('open');
  }

  _closeSheet(name) {
    document.getElementById(`mc-rep-sheet-${name}`)?.classList.remove('open');
    if (!document.querySelector('.mc-rep-sheet.open')) {
      document.getElementById('mc-rep-overlay')?.classList.remove('open');
    }
  }

  _closeAllSheets() {
    document.querySelectorAll('.mc-rep-sheet').forEach((s) => s.classList.remove('open'));
    document.getElementById('mc-rep-overlay')?.classList.remove('open');
  }

  openEmail(node) {
    this.activeContact = node;
    this.collateralId = null;
    document.getElementById('mc-rep-email-recipient').textContent = `${node.name} (${node.title || 'Stakeholder'})`;
    document.getElementById('mc-rep-email-result').hidden = true;
    document.getElementById('mc-rep-generate-email').disabled = false;
    this._openSheet('email');
  }

  openCollateral(node) {
    this.activeContact = node;
    document.getElementById('mc-rep-collateral-target').textContent = node.name;
    const container = document.getElementById('mc-rep-collateral-list');
    container.innerHTML = '<div class="ui-empty" style="height:auto;padding:1.5rem 0"><i class="ti ti-loader mc-spin ui-empty-icon"></i><p class="ui-empty-desc">Matching collateral…</p></div>';
    this._openSheet('collateral');
    api.recommendCollateral(this.dealId, node.id)
      .then((recs) => this._renderCollateral(recs, node))
      .catch((err) => {
        container.innerHTML = `<p class="ui-empty-desc" style="color:hsl(var(--destructive))">${err.message}</p>`;
      });
  }

  _renderCollateral(recommendations, node) {
    const container = document.getElementById('mc-rep-collateral-list');
    if (!recommendations?.length) {
      container.innerHTML = '<p class="ui-empty-desc">No collateral matches found.</p>';
      return;
    }
    container.innerHTML = recommendations.map((rec) => `
      <div class="ui-muted-box" style="margin-bottom:0.5rem">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong style="font-size:0.8125rem">${rec.title}</strong>
          <span class="ui-badge ui-badge-secondary">${rec.relevanceScore}%</span>
        </div>
        <p style="font-size:0.75rem;margin:0.35rem 0;color:hsl(var(--muted-foreground))">${rec.introBlurb || ''}</p>
        <button type="button" class="btn btn-outline btn-sm mc-rep-inject-collateral" data-id="${rec.id}" data-title="${rec.title}" data-blurb="${(rec.introBlurb || '').replace(/"/g, '&quot;')}">
          <i class="ti ti-plus"></i> Use in email draft
        </button>
      </div>
    `).join('');

    container.querySelectorAll('.mc-rep-inject-collateral').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.collateralId = btn.dataset.id;
        this.openEmail(node);
        const bodyEl = document.getElementById('mc-rep-email-body');
        if (bodyEl?.value) {
          bodyEl.value += `\n\nI've attached "${btn.dataset.title}". ${btn.dataset.blurb}\n`;
        }
        this._closeSheet('collateral');
      });
    });
  }

  openOutreach(node) {
    this.activeContact = node;
    document.getElementById('mc-rep-outreach-target').textContent = node.name;
    const container = document.getElementById('mc-rep-outreach-steps');
    container.innerHTML = '<div class="ui-empty" style="height:auto;padding:1.5rem 0"><i class="ti ti-loader mc-spin ui-empty-icon"></i><p class="ui-empty-desc">Building sequence…</p></div>';
    this._openSheet('outreach');
    api.outreachSequence(node.id)
      .then((plan) => this._renderOutreach(plan.steps || []))
      .catch((err) => {
        container.innerHTML = `<p class="ui-empty-desc" style="color:hsl(var(--destructive))">${err.message}</p>`;
      });
  }

  _renderOutreach(steps) {
    const container = document.getElementById('mc-rep-outreach-steps');
    if (!steps.length) {
      container.innerHTML = '<p class="ui-empty-desc">No steps generated.</p>';
      return;
    }
    container.innerHTML = steps.map((step) => `
      <div class="mc-rep-outreach-step">
        <div class="mc-rep-outreach-day">${step.day || 'Step'}</div>
        <div>
          <strong style="font-size:0.8125rem">${step.action || step.channel}</strong>
          <span class="ui-badge ui-badge-outline" style="margin-left:0.35rem">${step.channel}</span>
          <p style="font-size:0.75rem;margin:0.25rem 0 0;color:hsl(var(--muted-foreground))">${step.description || ''}</p>
        </div>
      </div>
    `).join('');
  }

  openGraphBuilder() {
    document.getElementById('mc-rep-graph-notes').value = '';
    this._openSheet('graph');
  }

  async generateEmail() {
    if (!this.activeContact || !this.dealId) return;
    const btn = document.getElementById('mc-rep-generate-email');
    const goal = document.getElementById('mc-rep-email-goal')?.value || 'reengage';
    const tone = document.getElementById('mc-rep-email-tone')?.value || 'casual';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="ti ti-loader mc-spin"></i> Composing…';
    }
    try {
      const draft = await api.draftEmail(this.dealId, {
        contactId: this.activeContact.id,
        goal,
        tone,
        collateralId: this.collateralId,
      });
      document.getElementById('mc-rep-email-subject').textContent = draft.subject || 'Follow-up';
      document.getElementById('mc-rep-email-body').value = draft.body || '';
      document.getElementById('mc-rep-email-result').hidden = false;
    } catch (err) {
      alert(`Email draft failed: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="ti ti-wand"></i> Generate AI Draft';
      }
    }
  }

  copyEmail() {
    const subject = document.getElementById('mc-rep-email-subject')?.textContent || '';
    const body = document.getElementById('mc-rep-email-body')?.value || '';
    navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`).catch(() => {});
  }

  async sendEmail() {
    if (!this.activeContact || !this.dealId) return;
    const subject = document.getElementById('mc-rep-email-subject')?.textContent || '';
    const body = document.getElementById('mc-rep-email-body')?.value || '';
    const btn = document.getElementById('mc-rep-send-email');
    if (btn) btn.disabled = true;
    try {
      await api.sendEmail(this.dealId, {
        contactId: this.activeContact.id,
        subject,
        body,
        collateralId: this.collateralId,
      });
      this._closeSheet('email');
      await this.onRefresh();
      alert('Email logged to CRM.');
    } catch (err) {
      alert(`Send failed: ${err.message}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async generateGraph() {
    if (!this.dealId) return;
    const rawNotes = document.getElementById('mc-rep-graph-notes')?.value?.trim();
    if (!rawNotes) {
      alert('Paste CRM notes or a transcript first.');
      return;
    }
    const btn = document.getElementById('mc-rep-generate-graph');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="ti ti-loader mc-spin"></i> Building graph…';
    }
    try {
      await api.generateGraphFromNotes(this.dealId, rawNotes);
      this._closeSheet('graph');
      await this.onRefresh();
      alert('Graph updated from notes.');
    } catch (err) {
      alert(`Graph builder failed: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="ti ti-wand"></i> Generate Graph';
      }
    }
  }
}
