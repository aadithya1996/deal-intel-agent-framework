import { store } from '../data/store.js';

class AgentOrchestrator {
  constructor() {
    this.isAnalyzing = false;
  }

  /**
   * Run profiling on a single contact.
   * Calls the backend to run the Label Agent and re-run the Alert Engine.
   */
  async analyzeStakeholder(id) {
    console.log(`Orchestrator Client: Starting backend analysis for contact: ${id}`);
    
    try {
      // 1. Trigger label classification and alert generation on backend
      const [labelRes, alertRes] = await Promise.all([
        fetch(`/api/contacts/${id}/label`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        }).then(r => r.json()),
        fetch(`/api/deals/${store.activeDealId}/alerts/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        }).then(r => r.json())
      ]);

      console.log("Orchestrator Client: Backend sub-agents completed:", { labelRes, alertRes });

      // 2. Reload the store to pull the updated statuses, heat scores, labels and alerts
      await store.load();

      // Return structure matches what UI components expect
      return { 
        labelRes, 
        alertRes: {
          analysis: alertRes.alerts?.[0]?.message || 'No severe risks identified.',
          suggestedActions: alertRes.alerts?.[0]?.suggestedActions || []
        } 
      };
    } catch (err) {
      console.error("Orchestrator Client: Failed analyzing contact:", err);
      throw err;
    }
  }

  /**
   * Generates a context email draft using the backend Email Agent.
   */
  async draftEmail(id, goal, tone, collateralId = null) {
    try {
      console.log(`Orchestrator Client: Requesting email draft for contact ${id}...`);
      const response = await fetch(`/api/deals/${store.activeDealId}/email/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contactId: id, goal, tone, collateralId })
      });

      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      return await response.json();
    } catch (err) {
      console.error("Orchestrator Client: Failed drafting email:", err);
      return {
        subject: "Follow-up discussion",
        body: "Apologies, we encountered an error while drafting the email. Please try again."
      };
    }
  }

  /**
   * Finds matching collateral list.
   */
  async recommendCollateral(id) {
    try {
      console.log(`Orchestrator Client: Requesting collateral matches for contact ${id}...`);
      const response = await fetch(`/api/deals/${store.activeDealId}/collateral/recommend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contactId: id })
      });

      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      return await response.json();
    } catch (err) {
      console.error("Orchestrator Client: Failed recommending collateral:", err);
      return [];
    }
  }

  /**
   * Generates outreach sequence steps using backend planner.
   */
  async generateOutreachTimeline(id) {
    try {
      console.log(`Orchestrator Client: Requesting outreach planner sequence for contact ${id}...`);
      const response = await fetch(`/api/contacts/${id}/sequence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });

      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      return await response.json();
    } catch (err) {
      console.error("Orchestrator Client: Failed generating sequence:", err);
      return { steps: [] };
    }
  }

  /**
   * Runs analysis sweep on all stakeholders.
   */
  async runFullAnalysis() {
    if (this.isAnalyzing) return;
    this.isAnalyzing = true;
    store.trigger('analysis:start');
    
    try {
      console.log("Orchestrator Client: Running full AI risk sweep for deal:", store.activeDealId);
      
      // Sweep all contacts by triggering label agents sequentially or in parallel
      const stakeholders = store.getStakeholders();
      const activeStakeholders = stakeholders.filter(s => s.lastTouchpoint !== "Never");
      
      // Trigger label updates for active contacts
      await Promise.all(activeStakeholders.map(s => 
        fetch(`/api/contacts/${s.id}/label`, {
          method: 'POST'
        }).catch(err => console.error(`Failed labeling ${s.name}:`, err))
      ));

      // Regenerate alerts
      await fetch(`/api/deals/${store.activeDealId}/alerts/generate`, {
        method: 'POST'
      });

      // Reload store to redraw UI
      await store.load();
    } catch (e) {
      console.error("Orchestrator Client: Full analysis failed:", e);
    } finally {
      this.isAnalyzing = false;
      store.trigger('analysis:end');
    }
  }
}

export const orchestrator = new AgentOrchestrator();
export default orchestrator;
