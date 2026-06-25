import { store } from './data/store.js';
import { orchestrator } from './agents/orchestrator.js';
import { isOpenAiKeySet } from './llm/client.js';
import { buildGraphFromRawData } from './llm/graph-builder.js';

import { RelationshipGraph } from './components/graph.js';
import { NodeDetailInspector } from './components/node-detail.js';
import { AlertPanelFeed } from './components/alert-panel.js';
import { EmailComposerPanel } from './components/email-composer.js';
import { CollateralPanelSelector } from './components/collateral-panel.js';
import { OutreachSequenceTimeline } from './components/comm-timeline.js';

document.addEventListener('DOMContentLoaded', () => {
  // Expose store globally for inline scripts
  window.crmStore = store;

  // 1. Initialize UI component controllers
  const emailComposer = new EmailComposerPanel('email-drawer');
  
  const collateralPanel = new CollateralPanelSelector('collateral-drawer', (title, summary, collateralId) => {
    // Inject the collateral information directly into the email editor body
    emailComposer.insertAttachmentReference(title, summary, collateralId);
    // Switch drawers
    emailComposer.open(collateralPanel.stakeholderId);
  });

  const outreachTimeline = new OutreachSequenceTimeline('timeline-drawer');

  const nodeInspector = new NodeDetailInspector('detail-panel', (actionType, stakeholderId) => {
    if (actionType === 'email') {
      emailComposer.open(stakeholderId);
    } else if (actionType === 'collateral') {
      collateralPanel.open(stakeholderId);
    } else if (actionType === 'timeline') {
      outreachTimeline.open(stakeholderId);
    }
  });

  const relGraph = new RelationshipGraph('graph-svg-d3', (nodeId) => {
    nodeInspector.inspect(nodeId);
  });

  const fullAlertFeed = new AlertPanelFeed('alerts-list-full', (actionType, stakeholderId) => {
    if (actionType === 'email') {
      emailComposer.open(stakeholderId);
    }
  });

  // 2. Setup CRM Sidebar Widget update bindings
  function updateCrmSidebarWidget() {
    const stakeholders = store.getStakeholders();
    const activeAlerts = store.getAlerts(true);
    
    // Count champions
    const champions = stakeholders.filter(s => s.status === 'champion').length;
    // Count at-risk
    const atRisk = stakeholders.filter(s => s.status === 'at-risk' || s.status === 'ghosting').length;

    document.getElementById('widget-champions-count').textContent = champions;
    document.getElementById('widget-risk-count').textContent = atRisk;

    // Render 2 highlights in CRM widget
    const widgetAlertList = document.getElementById('widget-alerts-list');
    if (widgetAlertList) {
      if (activeAlerts.length === 0) {
        widgetAlertList.innerHTML = `
          <div style="color:var(--color-text-secondary);font-size:11px;text-align:center;padding:4px 0">
            All relationships healthy!
          </div>
        `;
      } else {
        const topAlerts = activeAlerts.slice(0, 2);
        widgetAlertList.innerHTML = topAlerts.map(a => {
          const typeClass = a.severity === 'critical' ? 'danger' : 'warn';
          const label = a.severity === 'critical' ? 'ACTION' : 'RESOLVE';
          const maxChar = 32;
          const shortMsg = a.message.length > maxChar ? a.message.slice(0, maxChar) + '...' : a.message;
          return `
            <div class="widget-alert-item ${typeClass}" style="cursor:pointer">
              <span>${shortMsg}</span>
              <span style="font-size:8px;font-weight:bold" class="badge badge-${a.severity === 'critical' ? 'red' : 'amber'}">${label}</span>
            </div>
          `;
        }).join('');

        // Clicking widget alert items launches the graph platform overlay directly
        widgetAlertList.querySelectorAll('.widget-alert-item').forEach(item => {
          item.addEventListener('click', () => {
            document.getElementById('open-graph-btn').click();
          });
        });
      }
    }
  }

  // 3. Render Persona Gap Radar in the platform sidebar
  function updatePersonaGapRadar() {
    const stakeholders = store.getStakeholders();
    const container = document.getElementById('persona-coverage-list');
    if (!container) return;

    // Count targets
    const depts = {
      Engineering: { current: 0, target: 3, badge: 'badge-green' },
      Finance: { current: 0, target: 2, badge: 'badge-red' },
      Legal: { current: 0, target: 2, badge: 'badge-amber' },
      InfoSec: { current: 0, target: 1, badge: 'badge-red' },
      Procurement: { current: 0, target: 1, badge: 'badge-gray' }
    };

    stakeholders.forEach(s => {
      if (depts[s.department]) {
        if (s.status !== 'unengaged') {
          depts[s.department].current++;
        }
      }
    });

    // Handle InfoSec specific badge text
    const infoSecStakeholder = stakeholders.find(s => s.department === 'InfoSec');
    const infoSecStatusText = infoSecStakeholder ? infoSecStakeholder.status : '0 / 1';

    let html = '';
    for (const [dept, info] of Object.entries(depts)) {
      let badgeVal = `${info.current} / ${info.target}`;
      let badgeClass = info.badge;
      
      if (info.current >= info.target) {
        badgeClass = 'badge-green';
      } else if (info.current === 0) {
        badgeClass = 'badge-red';
      } else {
        badgeClass = 'badge-amber';
      }

      if (dept === 'InfoSec') {
        badgeVal = infoSecStatusText;
        badgeClass = infoSecStatusText === 'ghosting' ? 'badge-red' : infoSecStatusText === 'champion' ? 'badge-green' : 'badge-gray';
      }

      html += `
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span style="color:var(--color-text-secondary)">${dept}</span>
          <span class="badge ${badgeClass}">${badgeVal}</span>
        </div>
      `;
    }

    container.innerHTML = html;

    // Highlight gap resolution button
    const gapBtn = document.getElementById('gap-action-btn');
    if (depts.Finance.current === 0) {
      gapBtn.style.display = 'block';
      gapBtn.textContent = 'Draft exec intro to fill Finance gap ↗';
      gapBtn.onclick = () => {
        // Open email composer targeting Sarah K (CFO) or Raj to intro
        emailComposer.open('cto');
        // Pre-select 'intro' goal
        document.getElementById('email-goal-select').value = 'intro';
      };
    } else if (infoSecStatusText === 'ghosting') {
      gapBtn.style.display = 'block';
      gapBtn.textContent = 'Draft nudge for InfoSec bottleneck ↗';
      gapBtn.onclick = () => {
        emailComposer.open('sec');
        document.getElementById('email-goal-select').value = 'reengage';
      };
    } else {
      gapBtn.style.display = 'none';
    }
  }

  // 4. Update Token cache metrics footer
  function updateTokenMetrics() {
    const metrics = store.getMetrics() || { cachedCalls: 0, totalCalls: 0 };
    const tokenBadge = document.getElementById('token-badge');
    if (tokenBadge) {
      const isLive = isOpenAiKeySet();
      const statusText = isLive ? 'Live GPT-4o API' : 'Cache Simulated';
      const costSaved = metrics.costSaved !== undefined ? metrics.costSaved : ((metrics.cachedCalls || 0) * 0.005);
      tokenBadge.innerHTML = `
        <span>API Mode: <strong>${statusText}</strong> | Hits: <strong>${metrics.cachedCalls}/${metrics.totalCalls}</strong> | Budget Saved: <strong>$${costSaved.toFixed(2)}</strong></span>
      `;
    }
  }

  // 4b. Update CRM Activities Feed
  function updateCrmActivities() {
    const activitiesContainer = document.querySelector('.crm-activities');
    if (!activitiesContainer) return;

    const comms = store.getComms();
    if (comms.length === 0) {
      activitiesContainer.innerHTML = `
        <div style="color:var(--color-text-secondary);font-size:12px;text-align:center;padding:20px;border:1px dashed var(--color-border-tertiary);border-radius:var(--border-radius-md)">
          No activities recorded for this deal.
        </div>
      `;
      return;
    }

    activitiesContainer.innerHTML = comms.map(c => {
      const stakeholder = store.getStakeholder(c.stakeholderId);
      const name = stakeholder ? `${stakeholder.name} (${stakeholder.title})` : `Stakeholder (${c.stakeholderId})`;
      
      let icon = 'ti-mail';
      let iconColor = '#fbbf24'; // warning orange
      if (c.channel === 'meeting') {
        icon = 'ti-video';
        iconColor = '#34d399'; // green
      } else if (c.channel === 'slack') {
        icon = 'ti-brand-slack';
        iconColor = '#3b82f6'; // blue
      } else if (c.channel === 'call') {
        icon = 'ti-phone';
        iconColor = '#a855f7'; // purple
      }

      let timeStr = c.timestamp;
      if (timeStr.includes('T')) {
        const date = new Date(timeStr);
        const diffMs = Date.now() - date.getTime();
        const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
        if (diffDays === 0) {
          const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
          timeStr = diffHours === 0 ? "Just now" : `${diffHours} hours ago`;
        } else {
          timeStr = `${diffDays} days ago`;
        }
      }

      const directionLabel = c.direction === 'outbound' ? 'Outbound' : 'Inbound';
      const channelLabel = c.channel.charAt(0).toUpperCase() + c.channel.slice(1);

      return `
        <div class="activity-card">
          <div style="display:flex;justify-content:space-between">
            <strong style="color:${iconColor}"><i class="ti ${icon}"></i> ${directionLabel} ${channelLabel} to ${name}</strong>
            <span class="badge badge-gray">${timeStr}</span>
          </div>
          <p style="color:var(--color-text-secondary);margin-top:4px">${c.summary}</p>
          <div class="activity-meta">
            <span>By: John Doe</span>
            <span>Inbound/Outbound: ${directionLabel}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  // 5. Setup View (All states baked in by default)
  // View states are rendered together in the SVG


  // 6. Hook fullscreen platform open / close
  const openOverlayBtn = document.getElementById('open-graph-btn');
  const closeOverlayBtn = document.getElementById('close-graph-btn');
  const overlay = document.getElementById('platform-overlay');

  if (openOverlayBtn && overlay) {
    openOverlayBtn.addEventListener('click', () => {
      overlay.classList.add('active');
      // Recalculate graph width/height since it was hidden
      relGraph.init();
      updateTokenMetrics();
    });
  }

  if (closeOverlayBtn && overlay) {
    closeOverlayBtn.addEventListener('click', () => {
      overlay.classList.remove('active');
    });
  }

  // 7. Full AI analysis sweep trigger
  const runSweepBtn = document.getElementById('btn-reanalyze');
  if (runSweepBtn) {
    runSweepBtn.addEventListener('click', async () => {
      runSweepBtn.disabled = true;
      runSweepBtn.innerHTML = `<i class="ti ti-loader animate-spin" style="animation: spin 1s linear infinite;"></i> Analyzing...`;
      
      try {
        await orchestrator.runFullAnalysis();
        // Redraw details if inspect is open
        if (nodeInspector.currentNodeId) {
          nodeInspector.inspect(nodeInspector.currentNodeId);
        }
      } catch (err) {
        console.error(err);
        alert("Failed to complete full AI deal sweep.");
      } finally {
        runSweepBtn.disabled = false;
        runSweepBtn.innerHTML = `<i class="ti ti-refresh"></i> Run AI Analysis`;
      }
    });
  }

  // 8. Connection Status check
  const statusIndicator = document.getElementById('openai-status');
  if (statusIndicator) {
    const isLive = isOpenAiKeySet();
    statusIndicator.innerHTML = isLive ? 
      `<i class="ti ti-brand-openai" style="color:#10a37f"></i> OpenAI LLM API Live` :
      `<i class="ti ti-settings" style="color:var(--color-text-secondary)"></i> Simulated LLM Enabled`;
  }

  // 9. Graph Builder Drawer logic
  const builderDrawer = document.getElementById('graph-builder-drawer');
  const openBuilderBtn = document.getElementById('btn-open-builder');
  const closeBuilderBtn = document.getElementById('close-builder-drawer');
  const generateGraphBtn = document.getElementById('btn-generate-graph');
  const rawNotesInput = document.getElementById('raw-notes-input');

  // Demo transcripts data map
  const DEMO_TRANSCRIPTS = {
    dreamteam: `Meeting Notes: DreamTeam Alignment & Architecture Sync
Attendees: Sarah K. (CFO), Raj M. (CTO), Chen L. (VP Eng), Priya R. (Dir InfoSec), Omar S. (Dir Finance), Dev K. (IC Engineer), Ana T. (Legal Counsel), Kevin S. (VP Product)

Summary of stakeholder inputs:
- Raj M. (CTO) is our primary champion, he is highly supportive and says Chen L. (VP Eng) is completely aligned and running the assessment.
- Dev K. (IC Engineer) reports directly to Chen L. Dev has been actively using the sandbox and is a huge fan of the integration.
- Chen L. (VP Eng) reports to Raj M. (CTO). Chen has pinged Priya R. (Dir InfoSec) to accelerate the security questionnaire.
- Priya R. reports to Raj M., but she is completely bogged down and has been ghosting our follow-up emails.
- Ana T. (Legal Counsel) is in the Legal department, she reports to Sarah K. (CFO). Ana received the initial MSA but has been unengaged.
- Sarah K. (CFO) has the ultimate budget authority. She is worried about costs and is currently at-risk due to budget updates.
- Omar S. (Dir Finance) reports to Sarah K., but Omar is deflecting pricing questions back to Sarah.
- Kevin S. (VP Product) is neutral but wants trial extensions.`,

    cloudsync: `Meeting Notes: CloudSync Status Check
Attendees: Sarah J. (CFO), David L. (VP Eng), Tom R. (Procurement Manager), Lisa M. (Legal Counsel), Nisha K. (InfoSec Analyst)

Notes:
- David L. (VP Eng) has passed the technical evaluation and wants to onboard as soon as possible.
- Nisha K. (InfoSec Analyst) reports to David L. and completed the security check with positive sentiment.
- Tom R. (Procurement Manager) is driving the pricing negotiation. He reports to Sarah J. (CFO).
- Lisa M. (Legal Counsel) is responsible for redlining the MSA. She reports to Sarah J. (CFO) but has been ghosting us for two weeks, delaying sign-off.
- Sarah J. (CFO) is the budget owner but is waiting for Lisa M.'s legal clearance.`,

    techflow: `Meeting Notes: TechFlow Discovery Sync
Attendees: Robert K. (CTO), Mike D. (Lead Engineer), Susan B. (VP Eng), Evelyn W. (CFO), Jim H. (InfoSec Director)

Notes:
- Mike D. (Lead Engineer) is a strong developer champion and reports to Susan B. (VP Eng).
- Susan B. (VP Eng) reports to Robert K. (CTO), but Susan has been ghosting our calls lately.
- Robert K. (CTO) is highly technical and supportive, but needs Susan to finish mapping requirements.
- Jim H. (InfoSec Director) reports to Robert K. (CTO) and is currently auditing our data policies.
- Evelyn W. (CFO) is the key economic buyer but is currently unengaged and has not joined any calls.`,

    alpha: `Meeting Notes: Project Alpha Kickoff
Attendees: Alice M. (CEO), Bob B. (VP Sales), Charlie C. (VP Ops), Dave D. (Dir IT), Eve E. (AE), Fiona G. (CMO), Greg H. (VP CS), Ian K. (External Consultant)

Notes:
Alice holds the budget but relies on Bob, Charlie, Fiona, and Greg for execution. Bob is extremely excited and pushing this forward because Eve (the AE) has been using the sandbox every day and reporting huge time savings. Fiona (CMO) is also very supportive of Bob and wants to consolidate branding.
Charlie, however, is worried about downtime and told Dave (IT) to pause the infra setup until further notice. Dave hasn't replied to our emails in 2 weeks. Ian K. is a consultant advising Charlie against single-vendor lock-in, which is adding friction. Greg hasn't engaged yet.`
  };

  if (openBuilderBtn && builderDrawer) {
    openBuilderBtn.addEventListener('click', () => {
      // Close other drawers to keep UI clean
      document.querySelectorAll('.action-drawer').forEach(d => d.classList.remove('active'));
      builderDrawer.classList.add('active');
    });
  }

  if (closeBuilderBtn && builderDrawer) {
    closeBuilderBtn.addEventListener('click', () => {
      builderDrawer.classList.remove('active');
    });
  }

  // Wire up feed demo data buttons
  document.querySelectorAll('[data-feed]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const feedKey = e.currentTarget.getAttribute('data-feed');
      if (DEMO_TRANSCRIPTS[feedKey]) {
        rawNotesInput.value = DEMO_TRANSCRIPTS[feedKey];
        // Visual feedback
        document.querySelectorAll('[data-feed]').forEach(b => {
          b.style.background = 'transparent';
          b.style.color = 'hsl(var(--foreground))';
        });
        e.currentTarget.style.background = 'hsl(var(--accent))';
        e.currentTarget.style.color = 'hsl(var(--accent-foreground))';
      }
    });
  });

  if (generateGraphBtn && rawNotesInput) {
    generateGraphBtn.addEventListener('click', async () => {
      const rawText = rawNotesInput.value;
      if (!rawText.trim()) return;

      generateGraphBtn.disabled = true;
      generateGraphBtn.innerHTML = `<i class="ti ti-loader animate-spin" style="animation: spin 1s linear infinite;"></i> Generating...`;

      try {
        const newGraph = await buildGraphFromRawData(rawText);
        if (newGraph && newGraph.stakeholders && newGraph.relationships) {
          store.setGraphData(newGraph.stakeholders, newGraph.relationships);
          builderDrawer.classList.remove('active');
        } else {
          alert("Failed to parse valid graph schema from the LLM.");
        }
      } catch (err) {
        alert("Error building graph: " + err.message);
      } finally {
        generateGraphBtn.disabled = false;
        generateGraphBtn.innerHTML = `<i class="ti ti-wand"></i> Generate Graph`;
      }
    });
  }

  // 10. Subscribe store updates to local views
  store.on('change', () => {
    updateCrmSidebarWidget();
    updatePersonaGapRadar();
    updateTokenMetrics();
    updateCrmActivities();
  });

  // Initial runs
  updateCrmSidebarWidget();
  updatePersonaGapRadar();
  updateTokenMetrics();
  updateCrmActivities();

  // 11. Connect to SSE for realtime graph and heat score updates
  const sseSource = new EventSource('/api/stream');
  sseSource.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === 'graph_update') {
        console.log("Realtime Update Received:", data);
        // Refresh store from backend to get the latest DB state (new scores, new comms)
        store.load();
      }
    } catch (e) {
      console.error("Failed to parse SSE message", e);
    }
  };
});
