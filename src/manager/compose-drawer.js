import { api } from './api.js';

class ComposeDrawer {
  constructor(drawerEl, onAction, onAlertAct) {
    this.drawer = drawerEl;
    this.overlay = document.getElementById('mc-sheet-overlay');
    this.onAction = onAction;
    this.onAlertAct = onAlertAct;
    this.currentRecId = null;
    this.currentAlertId = null;
    this.currentAlertPayload = null;
    this.hasRecommendation = false;

    this.titleEl = document.getElementById('mc-compose-title');
    this.closeBtn = document.getElementById('mc-close-compose');
    this.approveBtn = document.getElementById('mc-approve-btn');
    this.routeBtn = document.getElementById('mc-route-btn');
    this.logResponseBtn = document.getElementById('mc-log-response-btn');
    this.dismissBtn = document.getElementById('mc-dismiss-btn');
    this.alertInfo = document.getElementById('mc-compose-alert-info');
    this.suggestedSection = document.getElementById('mc-compose-suggested-section');
    this.suggestedListEl = document.getElementById('mc-compose-suggested-actions');
    this.draftSection = document.getElementById('mc-compose-draft-section');
    this.toEl = document.getElementById('mc-compose-to');
    this.subjectEl = document.getElementById('mc-compose-subject');
    this.bodyEl = document.getElementById('mc-compose-body');
    this.feedbackEl = document.getElementById('mc-compose-feedback');

    this.closeBtn.addEventListener('click', () => this.close());
    this.overlay?.addEventListener('click', () => this.close());
    this.approveBtn.addEventListener('click', () => this.handleAction('approve'));
    if (this.routeBtn) this.routeBtn.addEventListener('click', () => this.handleAction('route_to_rep'));
    this.dismissBtn.addEventListener('click', () => this.handleAction('dismiss'));
    if (this.logResponseBtn) {
      this.logResponseBtn.addEventListener('click', () => this.handleAction('acknowledge'));
    }
  }

  open(recommendation, alertContext) {
    this.hasRecommendation = !!recommendation;
    this.currentRecId = recommendation?.id || recommendation?.ref_id || null;
    this.currentAlertId = alertContext?.alert_id || null;
    this.currentAlertPayload = alertContext || null;

    const draft = recommendation?.payload?.draft || {};
    this.toEl.textContent = draft.to || 'Stakeholder';
    this.subjectEl.textContent = draft.subject || 'Recommendation';
    this.bodyEl.value = draft.body || '';
    if (this.feedbackEl) this.feedbackEl.value = '';

    this.renderAlertInfo(alertContext);
    this.renderSuggestedActions(alertContext?.suggested_actions || []);
    this.updateModeUi();

    this.drawer.classList.add('open');
    this.overlay?.classList.add('open');
  }

  async openForAlert(alertItem) {
    const alertId = alertItem.ref_id;
    try {
      const ctx = await api.getAlertHitlContext(alertId);
      const alertPayload = {
        ...(ctx.alert || alertItem.payload || {}),
        alert_id: alertId,
        suggested_actions: ctx.alert?.suggested_actions
          || alertItem.payload?.suggested_actions
          || [],
      };
      this.open(ctx.recommendation, alertPayload);
    } catch (err) {
      console.warn('Could not load HITL context, using feed data:', err);
      const alertPayload = alertItem.payload || {};
      alertPayload.alert_id = alertId;
      this.open(null, alertPayload);
    }
  }

  renderAlertInfo(alertContext) {
    if (!alertContext) {
      this.alertInfo.style.display = 'none';
      this.alertInfo.innerHTML = '';
      return;
    }

    this.alertInfo.style.display = 'flex';
    this.alertInfo.innerHTML = `
      <div>
        <div class="ui-alert-title">
          <i class="ti ti-alert-triangle"></i> ${alertContext.severity || 'Alert'}
        </div>
        <div class="ui-alert-description">${alertContext.summary || ''}</div>
        ${alertContext.evidence?.length ? `
          <ul style="margin:0.5rem 0 0 1rem;font-size:0.8125rem">
            ${alertContext.evidence.map((e) => `<li>${e}</li>`).join('')}
          </ul>
        ` : ''}
      </div>
    `;
  }

  renderSuggestedActions(actions = []) {
    if (!this.suggestedListEl) return;

    if (!actions.length) {
      this.suggestedSection.hidden = true;
      this.suggestedListEl.innerHTML = '';
      return;
    }

    this.suggestedSection.hidden = false;
    this.suggestedListEl.innerHTML = actions.map((action) => `
      <label class="mc-compose-suggested-option">
        <input type="checkbox" name="suggested_action" value="${this.escapeAttr(action)}" checked />
        <span>${this.escapeHtml(action)}</span>
      </label>
    `).join('');
  }

  setButtonVisible(btn, visible) {
    if (!btn) return;
    btn.hidden = !visible;
    btn.style.display = visible ? '' : 'none';
  }

  updateModeUi() {
    const hasRec = this.hasRecommendation && this.currentRecId;

    if (this.titleEl) {
      this.titleEl.innerHTML = hasRec
        ? '<i class="ti ti-clipboard-check"></i> Act on alert & review draft'
        : '<i class="ti ti-clipboard-check"></i> Act on team suggestions';
    }

    if (this.draftSection) this.draftSection.hidden = !hasRec;
    this.setButtonVisible(this.approveBtn, true);
    this.setButtonVisible(this.routeBtn, true);
    this.setButtonVisible(this.logResponseBtn, false);
    if (this.approveBtn) {
      this.approveBtn.innerHTML = '<i class="ti ti-check"></i> Approve & Send';
    }
  }

  getSelectedActions() {
    if (!this.suggestedListEl) return [];
    return [...this.suggestedListEl.querySelectorAll('input[name="suggested_action"]:checked')]
      .map((el) => el.value);
  }

  buildFeedbackText() {
    const selected = this.getSelectedActions();
    const custom = this.feedbackEl?.value?.trim() || '';
    const parts = [];

    if (selected.length) {
      parts.push(`Actions taken:\n${selected.map((a) => `- ${a}`).join('\n')}`);
    }
    if (custom) {
      parts.push(`Team notes:\n${custom}`);
    }

    return parts.join('\n\n') || null;
  }

  escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  escapeAttr(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;');
  }

  close() {
    this.drawer.classList.remove('open');
    this.overlay?.classList.remove('open');
    this.currentRecId = null;
    this.currentAlertId = null;
    this.currentAlertPayload = null;
    this.hasRecommendation = false;
  }

  async handleAction(action) {
    const feedbackText = this.buildFeedbackText();

    if (action !== 'dismiss' && !feedbackText) {
      const canApproveDraftOnly = this.hasRecommendation && action === 'approve';
      if (!canApproveDraftOnly) {
        alert('Select at least one suggested action and/or add custom team input.');
        return;
      }
    }

    const serverAction = action === 'acknowledge' ? 'approve' : action;

    let btn = this.approveBtn;
    let oldHtml = btn?.innerHTML || '';

    if (action === 'dismiss') {
      btn = this.dismissBtn;
      oldHtml = btn.innerHTML;
      btn.innerHTML = '<i class="ti ti-loader mc-spin"></i> ...';
    } else if (action === 'route_to_rep') {
      btn = this.routeBtn;
      oldHtml = btn.innerHTML;
      btn.innerHTML = '<i class="ti ti-loader mc-spin"></i> ...';
    } else {
      btn.innerHTML = '<i class="ti ti-loader mc-spin"></i> Working…';
    }

    btn.disabled = true;

    try {
      if (this.currentAlertId && this.onAlertAct) {
        await this.onAlertAct(this.currentAlertId, {
          action: serverAction,
          feedback_text: feedbackText,
          selected_actions: this.getSelectedActions(),
          draft_body: this.hasRecommendation ? this.bodyEl.value : null,
        });
      } else if (this.currentRecId && this.onAction) {
        await this.onAction(this.currentRecId, serverAction, {
          body: this.bodyEl.value,
          feedback_text: feedbackText,
          selected_actions: this.getSelectedActions(),
        });
      } else {
        throw new Error('No alert or recommendation to act on');
      }
      this.close();
    } catch (err) {
      console.error(`${action} failed:`, err);
      alert(err.message || 'Action failed — try again');
    } finally {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  }
}

export { ComposeDrawer };
