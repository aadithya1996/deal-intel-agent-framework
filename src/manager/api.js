const API_BASE = '/api';

function buildQuery(params = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== '' && value !== 'null' && value !== 'undefined') {
      clean[key] = value;
    }
  }
  const qs = new URLSearchParams(clean).toString();
  return qs ? `?${qs}` : '';
}

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof data.error === 'object' ? data.error.message : data.error;
    throw new Error(msg || `Request failed: ${res.status}`);
  }
  return data;
}

class ManagerConsoleAPI {
  async getSummary(params = {}) {
    return fetchJson(`${API_BASE}/manager/summary${buildQuery(params)}`);
  }

  async getInbox(params = {}) {
    return fetchJson(`${API_BASE}/manager/inbox${buildQuery(params)}`);
  }

  async getPortfolio(params = {}) {
    return fetchJson(`${API_BASE}/manager/portfolio${buildQuery(params)}`);
  }

  async getFeed(params = {}) {
    return fetchJson(`${API_BASE}/manager/feed${buildQuery(params)}`);
  }

  async getLearnings(params = {}) {
    return fetchJson(`${API_BASE}/manager/learnings${buildQuery(params)}`);
  }

  async getDealEvents(dealId, params = {}) {
    return fetchJson(`${API_BASE}/deals/${dealId}/events${buildQuery(params)}`);
  }

  async actionInboxItem(id, action, edits = null, reason = null) {
    const body = {
      action,
      edits: edits?.body != null ? { body: edits.body } : edits,
      reason,
      feedback_text: edits?.feedback_text || null,
      resolution_notes: edits?.feedback_text || null,
      selected_actions: edits?.selected_actions || null,
      draft_body: edits?.body || null,
    };
    return fetchJson(`${API_BASE}/manager/inbox/${id}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async getAlertHitlContext(alertId) {
    return fetchJson(`${API_BASE}/manager/alerts/${alertId}/hitl-context`);
  }

  async actOnAlert(alertId, { action, feedback_text = null, selected_actions = [], draft_body = null } = {}) {
    return fetchJson(`${API_BASE}/manager/alerts/${alertId}/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, feedback_text, selected_actions, draft_body }),
    });
  }

  async respondToAlert(alertId, { action = 'acknowledge', feedback_text = null, selected_actions = [] } = {}) {
    return this.actOnAlert(alertId, { action, feedback_text, selected_actions });
  }

  async getAgentRuns(dealId) {
    return fetchJson(`${API_BASE}/deals/${dealId}/agent-runs`);
  }

  async getTimeline() {
    return fetchJson(`${API_BASE}/demo/timeline`);
  }

  async advance(toTs) {
    return fetchJson(`${API_BASE}/demo/advance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to_ts: toTs }),
    });
  }

  async reset() {
    return fetchJson(`${API_BASE}/demo/reset`, { method: 'POST' });
  }

  async startDemo(arg = {}) {
    const opts = Array.isArray(arg)
      ? { scenarios: arg, mode: 'preset', customPrompt: null }
      : arg;
    const {
      scenarios = ['techflow_exec_ghost'],
      mode = 'preset',
      customPrompt = null,
    } = opts;
    return fetchJson(`${API_BASE}/demo/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenarios,
        mode,
        custom_prompt: customPrompt,
      }),
    });
  }

  async getDemoScenarioOptions() {
    return fetchJson(`${API_BASE}/demo/scenario-options`);
  }

  async getDemoScenarios() {
    return fetchJson(`${API_BASE}/demo/scenarios`);
  }

  async getDemoState() {
    return fetchJson(`${API_BASE}/demo/state`);
  }

  async getDemoDeals() {
    return fetchJson(`${API_BASE}/demo/deals`);
  }

  async getDemoRunInfo() {
    return fetchJson(`${API_BASE}/demo/run-info`);
  }

  async getHealth() {
    return fetchJson(`${API_BASE}/health`);
  }

  async getDealEvidence(dealId, params = {}) {
    return fetchJson(`${API_BASE}/deals/${dealId}/evidence${buildQuery(params)}`);
  }

  async getDealAgentEval(dealId, params = {}) {
    return fetchJson(`${API_BASE}/manager/deals/${dealId}/agent-eval${buildQuery(params)}`);
  }

  getEvalReportPdfUrl(dealId, pdfFilename) {
    return `${API_BASE}/manager/deals/${dealId}/eval-report.pdf?file=${encodeURIComponent(pdfFilename)}`;
  }

  async getDealGraph(dealId) {
    const res = await fetch(`${API_BASE}/deals/${dealId}/graph`);
    return res.json();
  }

  async getDealAlerts(dealId) {
    const res = await fetch(`${API_BASE}/deals/${dealId}/alerts`);
    return res.json();
  }

  async approveRecommendation(recId, action, edits = null) {
    const res = await fetch(`${API_BASE}/alerts/${recId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, edits })
    });
    return res.json();
  }

  async labelContact(contactId) {
    return fetchJson(`${API_BASE}/contacts/${contactId}/label`, { method: 'POST' });
  }

  async generateDealAlerts(dealId) {
    return fetchJson(`${API_BASE}/deals/${dealId}/alerts/generate`, { method: 'POST' });
  }

  async draftEmail(dealId, { contactId, goal, tone, collateralId = null }) {
    return fetchJson(`${API_BASE}/deals/${dealId}/email/draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contactId, goal, tone, collateralId }),
    });
  }

  async sendEmail(dealId, { contactId, subject, body, collateralId = null }) {
    return fetchJson(`${API_BASE}/deals/${dealId}/email/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contactId, subject, body, collateralId }),
    });
  }

  async recommendCollateral(dealId, contactId) {
    return fetchJson(`${API_BASE}/deals/${dealId}/collateral/recommend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contactId }),
    });
  }

  async outreachSequence(contactId) {
    return fetchJson(`${API_BASE}/contacts/${contactId}/sequence`, { method: 'POST' });
  }

  async generateGraphFromNotes(dealId, rawNotes) {
    return fetchJson(`${API_BASE}/deals/${dealId}/graph/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawNotes }),
    });
  }
}

export const api = new ManagerConsoleAPI();
