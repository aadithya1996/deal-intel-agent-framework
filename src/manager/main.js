import { api } from './api.js';
import { TimelineSlider } from './timeline-slider.js';
import { ActivityFeed } from './activity-feed.js';
import { DealWorkspace } from './deal-workspace.js';
import { ComposeDrawer } from './compose-drawer.js';
import { AgentTimelinePanel } from './agent-timeline-panel.js';
import { LiveLanePanel } from './live-lane-panel.js';
import { DemoSetupWizard } from './demo-setup-wizard.js';
import { DealEvidencePanel } from './deal-evidence-panel.js';
import { EvalReportModal } from './eval-report-modal.js';
import { AgentRunRibbon } from './agent-run-ribbon.js';
import { ManagerRepTools } from './rep-tools.js';

function showInitError(message) {
  let banner = document.getElementById('mc-init-error');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'mc-init-error';
    banner.className = 'mc-init-error ui-alert ui-alert-destructive';
    banner.innerHTML = `
      <div>
        <div class="ui-alert-title"><i class="ti ti-alert-circle"></i> Console failed to load</div>
        <div class="ui-alert-description" id="mc-init-error-text"></div>
      </div>
      <button class="btn btn-outline btn-sm" type="button" id="mc-init-retry">Retry</button>
    `;
    document.querySelector('.manager-console')?.prepend(banner);
    banner.querySelector('#mc-init-retry')?.addEventListener('click', () => window.location.reload());
  }
  const textEl = banner.querySelector('#mc-init-error-text');
  if (textEl) textEl.textContent = message;
  banner.style.display = 'flex';
}

function hideInitError() {
  const banner = document.getElementById('mc-init-error');
  if (banner) banner.style.display = 'none';
}

async function bootManagerConsole() {
  if (window.__mcBooted) return;
  window.__mcBooted = true;

  try {
  const teamViewEl = document.getElementById('mc-team-view');
  const dealViewEl = document.getElementById('mc-deal-view');
  const auditViewEl = document.getElementById('mc-audit-view');
  const liveLaneViewEl = document.getElementById('mc-live-lane-view');
  
  const navTeamBtn = document.getElementById('nav-team-view');
  const navLiveLaneBtn = document.getElementById('nav-live-lane-view');
  const navAuditBtn = document.getElementById('nav-audit-view');
  
  const inboxListEl = document.getElementById('mc-inbox-list');
  const dealInboxListEl = document.getElementById('mc-deal-inbox-list');
  const auditListEl = document.getElementById('mc-audit-list');
  
  const detailPanelEl = document.getElementById('mc-detail-content');
  const composeDrawerEl = document.getElementById('mc-compose-drawer');
  const nextBtnEl = document.getElementById('mc-timeline-next');
  const markersEl = document.getElementById('mc-timeline-markers');
  const dateEl = document.getElementById('mc-sim-now');
  const rangeEl = document.getElementById('mc-timeline-range');
  const progressEl = document.getElementById('mc-timeline-progress');
  const resetBtn = document.getElementById('mc-reset-btn');

  let currentView = 'deal'; // 'team' or 'deal'
  let currentDealId = null;

  const workspace = new DealWorkspace(detailPanelEl);
  const agentRibbon = new AgentRunRibbon(document.getElementById('mc-agent-run-ribbon'));

  const repTools = new ManagerRepTools({
    onRefresh: async () => {
      if (currentDealId) {
        await workspace.renderGraph();
        await workspace.refreshSelection();
        await reloadData();
      }
    },
  });
  workspace.setRepTools(repTools);

  const dealEvidencePanel = new DealEvidencePanel(
    document.getElementById('mc-deal-evidence-root'),
    {
      onSelectItem: (item) => {
        detailPanelEl.innerHTML = DealEvidencePanel.renderDetail(item);
      },
    }
  );

  const evalReportModal = new EvalReportModal();

  const dealTabButtons = document.querySelectorAll('[data-deal-tab]');
  const dealTabPanels = document.querySelectorAll('[data-deal-panel]');

  function setDealTab(tabName) {
    dealTabButtons.forEach((btn) => {
      const active = btn.dataset.dealTab === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    dealTabPanels.forEach((panel) => {
      const active = panel.dataset.dealPanel === tabName;
      panel.classList.toggle('active', active);
      panel.hidden = !active;
    });
    if (tabName === 'agent_timeline') {
      agentTimelinePanel.load(currentDealId);
    }
    if (tabName === 'graph') {
      requestAnimationFrame(() => workspace.renderGraph());
    }
  }

  dealTabButtons.forEach((btn) => {
    btn.addEventListener('click', () => setDealTab(btn.dataset.dealTab));
  });

  const teamInbox = new ActivityFeed(inboxListEl, (item) => {
    handleInboxItemClick(item);
  });
  
  const dealInbox = new ActivityFeed(dealInboxListEl, (item) => {
    handleInboxItemClick(item);
  });
  
  const auditFeed = new ActivityFeed(auditListEl, (item) => {
    handleInboxItemClick(item);
  });
  
  // Override load for auditFeed to use getFeed instead of getInbox
  auditFeed.load = async function(asOf = null) {
    const params = {};
    if (asOf) params.as_of = asOf;
    if (this.filter && this.filter !== 'all') params.status = this.filter;
    // We want to fetch from /feed for all events
    const allItems = await api.getFeed(params);
    this.items = allItems;
    this.render();
  };

  const composeDrawer = new ComposeDrawer(
    composeDrawerEl,
    async (recId, action, edits) => {
      console.log(`HITL ${action} on recommendation ${recId}`);
      const result = await api.actionInboxItem(recId, action, edits);
      console.log('Pipeline resumed:', result.pipeline?.message, result.health_check?.summary);
      await reloadData();
      if (currentDealId) {
        await agentTimelinePanel.load(currentDealId);
      }
    },
    async (alertId, payload) => {
      const result = await api.actOnAlert(alertId, payload);
      console.log('Alert action:', result.action, result.health_check?.summary || result.pipeline?.message);
      await reloadData();
      if (currentDealId) {
        await agentTimelinePanel.load(currentDealId);
      }
    },
  );

  const agentTimelinePanel = new AgentTimelinePanel(document.getElementById('mc-agent-timeline-root'), {
    onOpenRecommendation: (item, alertContext) => {
      composeDrawer.open(item, alertContext || null);
    },
  });

  const liveLanePanel = new LiveLanePanel(document.getElementById('mc-live-lane-root'), {
    onOpenRecommendation: (item, alertContext) => {
      composeDrawer.open(item, alertContext || null);
    },
    onReload: () => reloadData(),
  });

  const demoRunLabelEl = document.getElementById('mc-demo-run-label');

  function updateDemoRunLabel(result) {
    if (!demoRunLabelEl) return;
    let label = result?.portfolio_label || result?.deal_names?.map((d) => d.deal_name).join(' · ');
    if (result?.mode === 'random' && result?.scenarios?.[0]?.label) {
      label = `${label} · ${result.scenarios[0].label}`;
    }
    if (result?.mode === 'custom') {
      const src = result.custom_build_source === 'llm_custom' ? 'custom LLM' : 'custom (template)';
      label = `${label} · ${src}`;
    }
    if (label) {
      demoRunLabelEl.textContent = `Demo: ${label}`;
      demoRunLabelEl.hidden = false;
    } else {
      demoRunLabelEl.hidden = true;
    }
  }

  async function refreshLiveLaneDeals() {
    try {
      const runInfo = await api.getDemoRunInfo();
      const deals = runInfo.active ? runInfo.deals : await api.getDemoDeals();
      liveLanePanel.loadDeals(deals || []);
    } catch (err) {
      console.warn('Failed to load live lane deals:', err);
    }
  }

  const demoWizard = new DemoSetupWizard({
    onStarted: async (result) => {
      updateDemoRunLabel(result);
      teamInbox.clear();
      dealInbox.clear();
      workspace.close();
      await timeline.reinit();
      await refreshLiveLaneDeals();
      await reloadData();
      await openPrimaryDemoDeal();
    },
  });

  document.getElementById('mc-demo-setup-btn')?.addEventListener('click', () => demoWizard.show());

  const timeline = new TimelineSlider(
    nextBtnEl,
    markersEl,
    dateEl,
    rangeEl,
    progressEl,
    async (toTs) => {
      if (!toTs) return null;
      agentRibbon.showIngesting();
      console.log(`Advancing to ${toTs}`);
      try {
        const result = await api.advance(toTs);
        timeline.simNow = result.sim_now || toTs;
        agentRibbon.finishAdvance({
          agentsSynced: result.agents_synced,
          agentRuns: result.agent_runs,
        });
        const agentNote = result.agent_runs?.length
          ? `, ${result.agent_runs.length} agent run(s)`
          : '';
        console.log(
          `Ingested ${result.events_ingested} events${agentNote}, ${result.newly_fired_alerts?.length || 0} alerts`
        );
        if (result.events_ingested === 0) {
          console.warn('Timeline advance ingested 0 events — check demo run is active');
        }
        await reloadData();
        if (result.final_eval) {
          evalReportModal.show(result.final_eval);
        } else if (result.agent_runs?.length && currentDealId && currentView === 'deal') {
          setDealTab('agent_timeline');
        }
        return result;
      } catch (err) {
        agentRibbon.hide();
        if (String(err.message || '').includes('No active demo run')) {
          await api.startDemo(['techflow_exec_ghost']);
          await timeline.reinit();
          await openPrimaryDemoDeal();
        }
        alert(err.message || 'Timeline advance failed — is the API server running?');
        throw err;
      }
    },
    async () => {
      console.log('New demo run');
      await demoWizard.show();
    }
  );

  async function handleInboxItemClick(item) {
    const inbox = currentView === 'team' ? teamInbox : dealInbox;

    if (item.item_type === 'alert' || item.item_type === 'recommendation') {
      if (!inbox.isItemActionable(item)) return;
    }

    if (item.item_type === 'alert') {
      composeDrawer.openForAlert(item).catch((err) => {
        console.error('Failed to open alert modal:', err);
      });
      return;
    }

    if (item.item_type === 'recommendation') {
      const alertItem = inbox.items.find((i) =>
        i.item_type === 'alert' && i.ref_id === item.payload?.alert_id,
      );
      composeDrawer.open(item, alertItem?.payload || null);
      if (alertItem?.ref_id) {
        composeDrawer.currentAlertId = alertItem.ref_id;
      }
      return;
    }

    if (item.deal_id) {
      await openDealView(item.deal_id, item.deal_name || item.deal_id, null, null, item.rep_name);
    }
  }

  function showView(view) {
    currentView = view;
    teamViewEl.classList.remove('active');
    dealViewEl.classList.remove('active');
    auditViewEl.classList.remove('active');
    liveLaneViewEl.classList.remove('active');
    
    if (navTeamBtn) navTeamBtn.classList.remove('active');
    if (navLiveLaneBtn) navLiveLaneBtn.classList.remove('active');
    if (navAuditBtn) navAuditBtn.classList.remove('active');
    
    if (view === 'team') {
      teamViewEl.classList.add('active');
      if (navTeamBtn) navTeamBtn.classList.add('active');
      currentDealId = null;
      dealInbox.dealId = null;
    } else if (view === 'deal') {
      dealViewEl.classList.add('active');
      if (navTeamBtn) navTeamBtn.classList.add('active');
    } else if (view === 'live_lane') {
      liveLaneViewEl.classList.add('active');
      if (navLiveLaneBtn) navLiveLaneBtn.classList.add('active');
      currentDealId = null;
    } else if (view === 'audit') {
      auditViewEl.classList.add('active');
      if (navAuditBtn) navAuditBtn.classList.add('active');
      currentDealId = null;
    }
  }

  if (navTeamBtn) navTeamBtn.addEventListener('click', (e) => {
    e.preventDefault();
    openPrimaryDemoDeal().catch((err) => {
      console.warn('Could not open demo deal:', err);
    });
  });
  if (navLiveLaneBtn) navLiveLaneBtn.addEventListener('click', (e) => { e.preventDefault(); showView('live_lane'); });
  if (navAuditBtn) navAuditBtn.addEventListener('click', (e) => { e.preventDefault(); showView('audit'); reloadData(); });

  const dealTimelineListEl = document.getElementById('mc-deal-timeline-list');

  async function updateDealTimeline(ts, dealId) {
    if (!dealId) return;
    try {
      const events = await api.getDealEvents(dealId, ts ? { as_of: ts } : {});
      if (!events || events.length === 0) {
        const hint = ts
          ? 'No ingested events yet at this point in the replay.'
          : 'Day 0 — empty CRM. Drag the timeline to ingest emails, calls, and graph updates.';
        dealTimelineListEl.innerHTML = `
          <div class="ui-empty" style="height:auto;padding:1rem 0">
            <i class="ti ti-clock-hour-3 ui-empty-icon"></i>
            <p class="ui-empty-title">Timeline empty</p>
            <p class="ui-empty-desc">${hint}</p>
          </div>`;
      } else {
        dealTimelineListEl.innerHTML = events.map(e => {
          let icon = 'ti-point';
          if (e.event_type.includes('email')) icon = 'ti-mail';
          else if (e.event_type.includes('call')) icon = 'ti-phone';
          else if (e.event_type.includes('stage')) icon = 'ti-arrow-right-bar';
          else if (e.event_type.includes('alert')) icon = 'ti-alert-triangle';
          
          return `
            <div style="display:flex;gap:0.75rem;margin-bottom:1rem;font-size:0.8125rem">
              <div style="color:hsl(var(--muted-foreground));padding-top:0.125rem">
                <i class="ti ${icon}"></i>
              </div>
              <div>
                <div style="font-weight:600;color:hsl(var(--foreground));margin-bottom:0.125rem">${e.event_type.replace(/_/g, ' ')}</div>
                <div style="color:hsl(var(--muted-foreground));font-size:0.75rem">${new Date(e.ts).toLocaleDateString()} &middot; ${e.actor}</div>
              </div>
            </div>
          `;
        }).join('');
      }
    } catch (err) {
      console.error('Failed to load deal events:', err);
    }
  }

  async function openPrimaryDemoDeal() {
    const params = timeline.getCurrentTs() ? { as_of: timeline.getCurrentTs() } : {};

    const portfolio = await api.getPortfolio(params).catch(() => []);
    if (portfolio.length > 0) {
      const deal = portfolio[0];
      await openDealView(deal.deal_id, deal.deal_name, deal.arr, deal.stage, deal.rep_name);
      return true;
    }

    try {
      const runInfo = await api.getDemoRunInfo();
      if (runInfo.active && runInfo.deals?.length) {
        const d = runInfo.deals[0];
        await openDealView(d.id, d.name, d.arr, d.stage, null);
        return true;
      }
    } catch (err) {
      console.warn('Failed to load demo run info:', err);
    }

    try {
      const deals = await api.getDemoDeals();
      if (deals?.length) {
        const d = deals[0];
        await openDealView(d.id, d.name, d.arr, d.stage, null);
        return true;
      }
    } catch (err) {
      console.warn('Failed to load demo deals:', err);
    }

    return false;
  }

  async function openDealView(dealId, dealName, arr, stage, repName) {
    showView('deal');
    setDealTab('graph');
    currentDealId = dealId;
    dealInbox.dealId = dealId;
    agentTimelinePanel.bindToDeal(dealId);
    await agentTimelinePanel.load(dealId);
    await workspace.openDeal(dealId, dealName, arr, stage, repName);
    requestAnimationFrame(() => workspace.renderGraph());
    const ts = timeline.getCurrentTs();
    await dealInbox.load(ts);
    await updateDealTimeline(ts, dealId);
    await dealEvidencePanel.load(dealId, ts);
    await updateLearnings(ts);
  }

  async function updateSummary() {
    try {
      const ts = timeline.getCurrentTs();
      const params = ts ? { as_of: ts } : {};
      const summary = await api.getSummary(params);
      document.getElementById('mc-deal-count').textContent = summary.deal_count || 0;
      document.getElementById('mc-rep-count').textContent = summary.reps?.length || 0;
      document.getElementById('mc-alert-count').textContent = summary.open_alerts || 0;
      document.getElementById('mc-pending-count').textContent = summary.pending_approvals || 0;
    } catch (err) {
      console.error('Failed to load summary:', err);
    }
  }

  const teamLearningsListEl = document.getElementById('mc-team-learnings-list');
  const dealLearningsListEl = document.getElementById('mc-deal-learnings-list');
  
  async function updateLearnings(ts) {
    try {
      const learningsParams = ts ? { as_of: ts } : {};
      const teamLearnings = await api.getLearnings({ ...learningsParams, scope: 'team' });
      if (!teamLearnings || teamLearnings.length === 0) {
        teamLearningsListEl.innerHTML = `<div class="ui-empty" style="height:auto;padding:2rem 0"><p class="ui-empty-desc">No patterns detected yet</p></div>`;
      } else {
        teamLearningsListEl.innerHTML = teamLearnings.map(l => `
          <div class="ui-card" style="margin-bottom:0.75rem">
            <div class="ui-card-header" style="padding:0.75rem">
              <h4 style="font-size:0.875rem;font-weight:600;margin-bottom:0.25rem">${l.title}</h4>
              <p style="font-size:0.75rem;color:hsl(var(--muted-foreground))">${l.summary}</p>
            </div>
            ${l.evidence?.length ? `
            <div class="ui-card-content" style="padding:0 0.75rem 0.75rem;font-size:0.75rem">
              <ul style="padding-left:1.25rem;margin:0;color:hsl(var(--muted-foreground))">
                ${l.evidence.map(e => `<li>${e}</li>`).join('')}
              </ul>
            </div>` : ''}
          </div>
        `).join('');
      }
      
      if (currentDealId) {
        const dealLearnings = await api.getLearnings({
          ...learningsParams,
          scope: 'deal',
          deal: currentDealId,
        });
        if (!dealLearnings || dealLearnings.length === 0) {
          dealLearningsListEl.innerHTML = `<div class="ui-empty" style="height:auto;padding:1rem 0"><p class="ui-empty-desc">No learnings identified for this deal</p></div>`;
        } else {
          dealLearningsListEl.innerHTML = dealLearnings.map(l => `
            <div class="ui-card" style="margin-bottom:0.75rem">
              <div class="ui-card-header" style="padding:0.75rem">
                <h4 style="font-size:0.875rem;font-weight:600;margin-bottom:0.25rem">${l.title}</h4>
                <p style="font-size:0.75rem;color:hsl(var(--muted-foreground))">${l.summary}</p>
              </div>
              ${l.evidence?.length ? `
              <div class="ui-card-content" style="padding:0 0.75rem 0.75rem;font-size:0.75rem">
                <ul style="padding-left:1.25rem;margin:0;color:hsl(var(--muted-foreground))">
                  ${l.evidence.map(e => `<li>${e}</li>`).join('')}
                </ul>
              </div>` : ''}
            </div>
          `).join('');
        }
      }
    } catch (err) {
      console.error('Failed to load learnings:', err);
    }
  }

  async function reloadData() {
    const ts = timeline.getCurrentTs();
    await updateSummary();
    await updateLearnings(ts);
    if (currentView === 'team') {
      await teamInbox.load(ts);
    } else if (currentView === 'deal') {
      await dealInbox.load(ts);
      if (currentDealId) {
        const params = ts ? { as_of: ts } : {};
        const portfolio = await api.getPortfolio(params).catch(() => []);
        const dealRow = portfolio.find((d) => d.deal_id === currentDealId);
        if (dealRow) {
          workspace.updateDealMeta(dealRow.deal_name, dealRow.arr, dealRow.stage, dealRow.rep_name);
          agentTimelinePanel.bindToDeal(currentDealId);
        }
        workspace.renderGraph();
        await updateDealTimeline(ts, currentDealId);
        await dealEvidencePanel.load(currentDealId, ts);
        if (document.querySelector('[data-deal-panel="agent_timeline"]')?.classList.contains('active')) {
          await agentTimelinePanel.load(currentDealId);
        }
      }
    } else if (currentView === 'audit') {
      await auditFeed.load(ts);
    }
  }

  resetBtn?.addEventListener('click', async () => {
    resetBtn.disabled = true;
    await timeline.reset();
    resetBtn.disabled = false;
  });

  const llmSimBtn = document.getElementById('mc-llm-simulated');
  const llmLiveBtn = document.getElementById('mc-llm-live');

  async function syncLlmToggleFromServer() {
    if (!llmSimBtn || !llmLiveBtn) return;
    try {
      const health = await fetch('/api/health').then((r) => r.json());
      const isLive = health.live_llm_active === true;
      llmSimBtn.classList.toggle('active', !isLive);
      llmLiveBtn.classList.toggle('active', isLive);
      llmLiveBtn.disabled = !health.openai_key_set;
      llmLiveBtn.title = health.openai_key_set
        ? 'Live OpenAI enabled (LLM_MODE=live in .env)'
        : 'Set OPENAI_API_KEY and LLM_MODE=live in server .env to enable';
    } catch (e) {
      console.warn('Could not read LLM mode from /api/health', e);
    }
  }

  syncLlmToggleFromServer().catch((e) => console.warn('LLM toggle sync failed', e));

  console.log('Manager Console initializing...');
  await timeline.init();
  const demoState = await api.getDemoState().catch(() => ({}));
  if (!demoState.total_events) {
    const startResult = await api.startDemo(['techflow_exec_ghost']);
    updateDemoRunLabel(startResult);
    await timeline.reinit();
  }
  await refreshLiveLaneDeals();
  showView('deal');
  await reloadData();
  await openPrimaryDemoDeal();
  hideInitError();

  const sseSource = new EventSource('/api/stream');
  sseSource.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === 'demo_advanced' || data.type === 'hitl_resumed' || data.type === 'demo_reset') {
        console.log('SSE:', data.type, data);
        if (data.type === 'hitl_resumed') {
          liveLanePanel.handleHitlResume(data);
        }
        if (data.type === 'demo_reset') {
          agentRibbon.hide();
          timeline.reinit().then(async () => {
            await refreshLiveLaneDeals();
            await reloadData();
            await openPrimaryDemoDeal();
          });
        } else {
          reloadData();
          if (currentDealId) agentTimelinePanel.load(currentDealId);
        }
      }
      if (data.type === 'live_lane_progress' && data.payload) {
        if (data.payload.source === 'timeline') {
          agentRibbon.handleEvent(data.payload);
          if (currentView === 'deal' && currentDealId && data.payload.deal_id === currentDealId) {
            if (data.payload.type === 'timeline_batch_started' || data.payload.type === 'run_started') {
              setDealTab('agent_timeline');
            }
            agentTimelinePanel.handleStreamEvent(data.payload);
          }
        }
        liveLanePanel.handleStreamEvent(data.payload);
      }
    } catch (e) {
      console.error('SSE parse error:', e);
    }
  };

  demoWizard.show().catch((err) => {
    console.warn('Demo wizard could not open:', err);
  });

  console.log('Manager Console ready.');
  } catch (err) {
    console.error('Manager Console init failed:', err);
    window.__mcBooted = false;
    showInitError(err?.message || 'Unknown error — is the API server running on port 4000?');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootManagerConsole);
} else {
  bootManagerConsole();
}
