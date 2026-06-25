const DEAL_ID_MAP = {
  'Acme Corp': 'deal-acme-corp',
  'CloudSync': 'deal-cloudsync',
  'TechFlow Inc.': 'deal-techflow'
};

const DEAL_NAME_MAP = {
  'deal-acme-corp': 'Acme Corp',
  'deal-cloudsync': 'CloudSync',
  'deal-techflow': 'TechFlow Inc.'
};

class DataStore {
  constructor() {
    this.listeners = new Map();
    this.activeDeal = localStorage.getItem('crm_active_deal') || 'Acme Corp';
    this.activeDealId = DEAL_ID_MAP[this.activeDeal] || 'deal-acme-corp';
    
    // In-memory data cache
    this.dealsList = [];
    this.stakeholders = [];
    this.relationships = [];
    this.comms = [];
    this.alerts = [];
    this.collateral = [];
    this.freshCollateral = [];
    this.tokenMetrics = {
      totalCalls: 0,
      cachedCalls: 0,
      totalCostUsd: 0.00
    };

    // Initialize by loading data from the backend
    this.load();
  }

  // Load all deal-specific and global data from the backend APIs
  async load() {
    try {
      const dealId = this.activeDealId;
      console.log(`Store: Fetching backend data for deal ${this.activeDeal} (ID: ${dealId})...`);

      const [deals, graph, comms, alerts, metrics, collateral, freshCollateral, health] = await Promise.all([
        fetch('/api/deals').then(r => r.json()),
        fetch(`/api/deals/${dealId}/graph`).then(r => r.json()),
        fetch(`/api/deals/${dealId}/comms`).then(r => r.json()),
        fetch(`/api/deals/${dealId}/alerts`).then(r => r.json()),
        fetch('/api/metrics/llm').then(r => r.json()),
        fetch('/api/collateral').then(r => r.json()),
        fetch(`/api/deals/${dealId}/collateral/unsent-fresh`).then(r => r.json()),
        fetch('/api/health').then(r => r.json()).catch(() => ({ openAiKeySet: false }))
      ]);

      this.dealsList = deals;
      this.stakeholders = graph.nodes;
      this.relationships = graph.links;
      this.comms = comms;
      this.alerts = alerts;
      this.tokenMetrics = metrics;
      this.collateral = collateral;
      this.freshCollateral = freshCollateral;
      this.openAiKeySet = health.openAiKeySet;

      console.log(`Store: Successfully loaded ${this.stakeholders.length} contacts, ${this.relationships.length} edges, ${this.alerts.length} alerts.`);
      
      // Trigger a change event so the UI updates reactively
      this.trigger('change');
    } catch (err) {
      console.error("Store: Failed to load CRM data from Express backend:", err);
    }
  }

  // Deal switching
  async switchDeal(dealName) {
    if (this.activeDeal === dealName) return;
    
    const targetId = DEAL_ID_MAP[dealName];
    if (!targetId) {
      console.error(`Store: Attempted to switch to invalid deal: ${dealName}`);
      return;
    }

    console.log(`Store: Switching deal from ${this.activeDeal} to ${dealName}`);
    this.activeDeal = dealName;
    this.activeDealId = targetId;
    localStorage.setItem('crm_active_deal', dealName);
    
    await this.load();
  }

  // Resets SQLite database by calling the seed script?
  // Since we are running in Vite dev server, we don't have direct access to run a child process easily from the frontend store,
  // but wait: for a demo, resetToSeed can be handled by reloading the browser or calling a mock reset endpoint.
  // Wait! Let's check: does anything call resetToSeed? In store.js it was called if localStorage corrupted, or manually by a developer.
  // In the UI, is there a reset button? If not, we can just do a fetch reset or clear local storage if needed. Let's make it a stub that re-loads.
  async resetToSeed() {
    console.warn("Store: resetToSeed called on API store. Re-fetching data.");
    await this.load();
  }

  // Event System
  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event).push(callback);
  }

  trigger(event, data) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).forEach(cb => cb(data));
    }
  }

  // Stakeholders
  getStakeholders() {
    return this.stakeholders;
  }

  getStakeholder(id) {
    return this.stakeholders.find(s => s.id === id);
  }

  // Update stakeholder (contact) details
  async updateStakeholder(id, updates) {
    try {
      console.log(`Store: Updating contact ${id} on backend...`);
      const response = await fetch(`/api/contacts/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });

      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      const updatedContact = await response.json();
      
      // Update memory cache
      const idx = this.stakeholders.findIndex(s => s.id === id);
      if (idx !== -1) {
        this.stakeholders[idx] = updatedContact;
      }

      this.trigger('stakeholders:update', updatedContact);
      this.trigger('change');
    } catch (err) {
      console.error(`Store: Failed to update contact ${id}:`, err);
    }
  }

  // Relationships
  getRelationships() {
    return this.relationships;
  }

  // Set graph data (used by notes ingestion fallbacks)
  setGraphData(stakeholders, relationships) {
    // Just trigger reload or update local cache
    this.stakeholders = stakeholders;
    this.relationships = relationships;
    this.trigger('change');
  }

  // Comms
  getComms(stakeholderId = null) {
    if (stakeholderId) {
      return this.comms.filter(c => c.stakeholderId === stakeholderId)
                       .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    }
    return this.comms.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }

  // Add communication event (logs comm and runs state reactor)
  async addComm(event) {
    try {
      let response;
      if (event.channel === 'email' && event.direction === 'outbound') {
        console.log(`Store: Sending mock email and logging to CRM for contact ${event.stakeholderId}...`);
        const payload = {
          contactId: event.stakeholderId,
          subject: event.subject || event.summary || 'Outbound Email',
          body: event.rawContent || event.summary || '',
          collateralId: event.collateralId
        };
        response = await fetch(`/api/deals/${this.activeDealId}/email/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } else {
        console.log(`Store: Logging new communication event for contact ${event.stakeholderId}...`);
        const payload = {
          contactId: event.stakeholderId,
          channel: event.channel,
          direction: event.direction,
          summary: event.summary,
          rawContent: event.rawContent,
          sentiment: event.sentiment,
          sentimentScore: event.sentimentScore,
          waitingOn: event.waitingOn,
          nextAction: event.nextAction
        };
        response = await fetch(`/api/deals/${this.activeDealId}/comms`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }

      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      const result = await response.json();
      const newComm = result.communication || result;

      console.log('Store: Communication logged successfully. Reloading state for reactor updates...');
      
      // Reload full state since backend reactor modifies contacts, alerts, etc.
      await this.load();
      
      this.trigger('comms:add', newComm);
    } catch (err) {
      console.error("Store: Failed to add communication event:", err);
    }
  }

  // Alerts
  getAlerts(activeOnly = true) {
    if (activeOnly) {
      return this.alerts.filter(a => !a.dismissed);
    }
    return this.alerts;
  }

  // Dismiss an alert
  async dismissAlert(id) {
    try {
      console.log(`Store: Dismissing alert ${id} on backend...`);
      const response = await fetch(`/api/alerts/${id}/dismiss`, {
        method: 'PUT'
      });

      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      
      // Update memory cache
      const alert = this.alerts.find(a => a.id === id);
      if (alert) {
        alert.dismissed = true;
      }

      this.trigger('alert:dismiss', id);
      this.trigger('change');
    } catch (err) {
      console.error(`Store: Failed to dismiss alert ${id}:`, err);
    }
  }

  // Collateral
  getCollateral() {
    return this.collateral;
  }

  getFreshCollateral() {
    return this.freshCollateral;
  }

  // Token Metrics
  getMetrics() {
    return this.tokenMetrics;
  }

  // These LLM caching functions are handled server-side now, keeping stubs for compatibility
  incrementLlmCalls(cached = false, costPerCall = 0.005) {
    // Fetch metrics from backend
    fetch('/api/metrics/llm')
      .then(r => r.json())
      .then(metrics => {
        this.tokenMetrics = metrics;
        this.trigger('metrics:update', this.tokenMetrics);
      });
  }

  getCachedResponse(promptKey) { return null; }
  cacheResponse(promptKey, response) {}
}

export const store = new DataStore();
export default store;
