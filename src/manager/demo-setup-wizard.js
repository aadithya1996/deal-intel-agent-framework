import { api } from './api.js';

const DEMO_SCENARIO = 'techflow_exec_ghost';

const AGENT_LABELS = {
  orchestrator: 'Orchestrator',
  ingest_extractor: 'Ingest extractor',
  slippage_detector: 'Slippage detector',
  rep_action_auditor: 'Rep action auditor',
  referee: 'Referee (combined)',
  deal_health_analyzer: 'Deal health analyzer',
  calibration_critic: 'Calibration critic',
  stakeholder_profiler: 'Stakeholder profiler',
  feedback_composer: 'Feedback composer',
  outreach_planner: 'Outreach planner',
  loss_rca: 'Loss RCA',
  learning_synthesizer: 'Learning synthesizer',
  demo_data_builder: 'Demo data builder',
  label_agent: 'Label agent',
  sentiment: 'Sentiment analyzer',
  collateral_recommender: 'Collateral recommender',
  email_drafter: 'Email drafter',
  alert_engine: 'Alert engine',
  comm_planner: 'Comm planner',
  graph_builder: 'Graph builder',
  agent_eval: 'Agent eval (rules)',
  eval_judge: 'Eval judge (LLM verdict)',
};

const AGENT_MODEL_GROUPS = [
  {
    title: 'Live lane pipeline',
    description: 'Runs on each timeline advance (referee → critic → compose → HITL).',
    agents: [
      'slippage_detector',
      'rep_action_auditor',
      'referee',
      'calibration_critic',
      'feedback_composer',
      'deal_health_analyzer',
    ],
  },
  {
    title: 'Retro lane',
    description: 'Fires after deal close for learnings and pattern extraction.',
    agents: ['loss_rca', 'learning_synthesizer'],
  },
  {
    title: 'Ingest & graph',
    description: 'Event extraction, stakeholder profiling, and graph generation.',
    agents: ['ingest_extractor', 'stakeholder_profiler', 'graph_builder', 'orchestrator'],
  },
  {
    title: 'Rep CRM tools',
    description: 'Standalone agents in the rep drawer (email, alerts, sequences).',
    agents: [
      'email_drafter',
      'alert_engine',
      'comm_planner',
      'collateral_recommender',
      'label_agent',
      'sentiment',
    ],
  },
  {
    title: 'Demo authoring',
    agents: ['demo_data_builder', 'outreach_planner'],
  },
  {
    title: 'Post-run eval',
    description: 'Rule-based goldens + pipeline checks, then strong-tier LLM judge verdict — delivered as a PDF report when the demo closes.',
    agents: ['agent_eval', 'eval_judge'],
  },
];

const TIER_BADGE_CLASS = {
  cheap: 'ui-badge-outline',
  standard: 'ui-badge-secondary',
  strong: 'ui-badge-default',
  rule: 'ui-badge-outline',
};

const WIZARD_STEPS = [
  {
    id: 'problem',
    title: 'The problem',
    icon: 'ti-alert-triangle',
    content: `
      <p class="mc-demo-wizard-lead">
        Enterprise deals slip when <strong>reps miss early signals</strong> and
        <strong>managers lack visibility</strong> into what is actually happening on the ground.
        By the time a forecast review surfaces the risk, the intervention window has often closed.
      </p>
      <div class="mc-demo-wizard-grid">
        <div class="ui-card mc-demo-wizard-card">
          <div class="mc-demo-wizard-card-icon"><i class="ti ti-eye-off"></i></div>
          <div class="mc-demo-wizard-card-title">Reps miss signals</div>
          <div class="mc-demo-wizard-card-desc">Ghosting sponsors, stalled legal, competitive undercuts — buried in CRM noise until too late.</div>
        </div>
        <div class="ui-card mc-demo-wizard-card">
          <div class="mc-demo-wizard-card-icon"><i class="ti ti-chart-bar-off"></i></div>
          <div class="mc-demo-wizard-card-title">Managers lack visibility</div>
          <div class="mc-demo-wizard-card-desc">Pipeline views show stage and amount, not relationship health or rep action gaps.</div>
        </div>
        <div class="ui-card mc-demo-wizard-card">
          <div class="mc-demo-wizard-card-icon"><i class="ti ti-clock-exclamation"></i></div>
          <div class="mc-demo-wizard-card-title">Late interventions</div>
          <div class="mc-demo-wizard-card-desc">Manual deal reviews happen weekly; slippage compounds daily between touchpoints.</div>
        </div>
      </div>
      <p class="mc-demo-wizard-note">
        This demo walks one deal from discovery through two alert beats to closed-lost — showing how
        agent-assisted intelligence surfaces the right play at the right time.
      </p>
    `,
  },
  {
    id: 'agents',
    title: 'Multi-agent + HITL',
    icon: 'ti-robot',
    content: `
      <p class="mc-demo-wizard-lead">
        On every timeline advance, a <strong>referee pipeline</strong> runs: specialized agents analyze
        the deal, a critic decides whether to alert, and a composer drafts the action — all before
        anything reaches the customer.
      </p>
      <div class="mc-demo-wizard-pipeline">
        <div class="mc-demo-wizard-pipeline-step"><span>1</span> Slippage detector</div>
        <div class="mc-demo-wizard-pipeline-arrow"><i class="ti ti-arrow-right"></i></div>
        <div class="mc-demo-wizard-pipeline-step"><span>2</span> Rep audit</div>
        <div class="mc-demo-wizard-pipeline-arrow"><i class="ti ti-arrow-right"></i></div>
        <div class="mc-demo-wizard-pipeline-step"><span>3</span> Critic</div>
        <div class="mc-demo-wizard-pipeline-arrow"><i class="ti ti-arrow-right"></i></div>
        <div class="mc-demo-wizard-pipeline-step"><span>4</span> Composer</div>
      </div>
      <div class="ui-alert ui-alert-default mc-demo-wizard-callout">
        <div>
          <div class="ui-alert-title">Compose-then-surface</div>
          <div class="ui-alert-description">
            Agents draft first; the manager reviews in the <strong>Compose Drawer</strong> and approves,
            dismisses, or routes to rep. Nothing is sent until you gate the write — human-in-the-loop
            (HITL) at every customer-facing action.
          </div>
        </div>
      </div>
      <ul class="mc-demo-wizard-list">
        <li><strong>Critic</strong> merges referee signals and suppresses false positives</li>
        <li><strong>Composer</strong> produces grounded email drafts tied to real stakeholders</li>
        <li><strong>HITL gate</strong> pauses the graph until manager resolution</li>
      </ul>
    `,
  },
  {
    id: 'memory',
    title: 'Data ingestion & memory',
    icon: 'ti-database',
    content: `
      <p class="mc-demo-wizard-lead">
        The timeline slider ingests CRM events from the demo catalog into the <code>events</code> table.
        Exactly <strong>4 hops</strong> (plus Day 0) — discovery, two alert beats, then close. Each hop adds incremental context.
      </p>
      <div class="mc-demo-wizard-flow">
        <div class="mc-demo-wizard-flow-node">Timeline slider</div>
        <div class="mc-demo-wizard-flow-arrow">→</div>
        <div class="mc-demo-wizard-flow-node">events table</div>
        <div class="mc-demo-wizard-flow-arrow">→</div>
        <div class="mc-demo-wizard-flow-node">Referee run</div>
      </div>
      <div class="ui-card mc-demo-wizard-card mc-demo-wizard-card--wide">
        <div class="mc-demo-wizard-card-title"><code>deal_agent_state</code></div>
        <div class="mc-demo-wizard-card-desc">
          Holds memory between runs — last referee summary, open issues, manager feedback from prior
          resolutions. The next agent run receives this via <code>buildRefereeInput</code>, so your
          Compose Drawer notes ("Approved exec re-engage email") inform subsequent passes.
        </div>
      </div>
      <p class="mc-demo-wizard-note">
        Company and contact names are randomized each run; beat dates and narrative structure stay fixed.
      </p>
    `,
  },
  {
    id: 'storage',
    title: 'Agent run storage',
    icon: 'ti-stack-2',
    content: `
      <p class="mc-demo-wizard-lead">
        Every pipeline execution is persisted in <code>deal_agent_runs</code> with full trace metadata
        for the Agent Timeline tab.
      </p>
      <div class="mc-demo-wizard-stages">
        <span class="ui-badge ui-badge-outline">gather</span>
        <i class="ti ti-chevron-right"></i>
        <span class="ui-badge ui-badge-outline">referee</span>
        <i class="ti ti-chevron-right"></i>
        <span class="ui-badge ui-badge-outline">critic</span>
        <i class="ti ti-chevron-right"></i>
        <span class="ui-badge ui-badge-outline">compose</span>
        <i class="ti ti-chevron-right"></i>
        <span class="ui-badge ui-badge-warning">hitl_gate</span>
        <i class="ti ti-chevron-right"></i>
        <span class="ui-badge ui-badge-outline">gated_write</span>
      </div>
      <ul class="mc-demo-wizard-list">
        <li><strong>Lane & trigger</strong> — which graph lane fired and what event batch triggered it</li>
        <li><strong>agent_trace JSON</strong> — slippage, rep audit, critic decision, composer output</li>
        <li><strong>Stages / nodes</strong> — per-step status visible in Agent Timeline</li>
        <li><strong><code>agent_checkpoints</code></strong> — HITL pause state; graph resumes after manager action</li>
      </ul>
    `,
  },
  {
    id: 'graph',
    title: 'Relationship graph',
    icon: 'ti-affiliate',
    content: `
      <p class="mc-demo-wizard-lead">
        Contacts are positioned on the stakeholder graph by <strong>seniority vs engagement</strong>.
        Edges from <code>relationship_edges</code> show reporting lines, champions, and blockers.
      </p>
      <div class="mc-demo-wizard-graph-diagram">
        <div class="mc-demo-wizard-graph-axis mc-demo-wizard-graph-axis--y">Engagement ↑</div>
        <div class="mc-demo-wizard-graph-plane">
          <div class="mc-demo-wizard-graph-node mc-demo-wizard-graph-node--hot">Champion</div>
          <div class="mc-demo-wizard-graph-node mc-demo-wizard-graph-node--cold">Ghosting VP</div>
          <div class="mc-demo-wizard-graph-edge"></div>
        </div>
        <div class="mc-demo-wizard-graph-axis mc-demo-wizard-graph-axis--x">Seniority →</div>
      </div>
      <p class="mc-demo-wizard-note">
        Graph layout (<code>graph_x</code>, <code>graph_y</code>) is generated and updated from stakeholder
        data as events ingest. Agents use the graph to route multithread nudges through healthy contacts
        instead of emailing people who have already gone quiet.
      </p>
      <div class="ui-card mc-demo-narrative-card">
        <div class="mc-demo-scenario-label">Exec disengagement + competitive pricing → loss</div>
        <div class="mc-demo-scenario-desc">VP sponsor ghosts; CFO has no mandate — then IncumbentCo undercuts 22% with no counter.</div>
      </div>
      <div class="ui-alert ui-alert-default" style="margin-top:1rem">
        <div>
          <div class="ui-alert-title">Fresh data every run</div>
          <div class="ui-alert-description">Company and contact names are randomized on Start — not the same Acme/CloudSync/TechFlow every time.</div>
        </div>
      </div>
    `,
  },
];

export class DemoSetupWizard {
  constructor({ onStarted } = {}) {
    this.onStarted = onStarted;
    this.overlay = null;
    this.stepIndex = 0;
    this.modelConfig = null;
    this.scenarioOptions = null;
    this.scenarioMode = 'preset';
    this.customPrompt = '';
  }

  async show() {
    this.stepIndex = 0;
    this.scenarioMode = 'preset';
    this.customPrompt = '';
    try {
      const [health, scenarioOptions] = await Promise.all([
        api.getHealth(),
        api.getDemoScenarioOptions(),
      ]);
      this.modelConfig = health;
      this.scenarioOptions = scenarioOptions;
    } catch (err) {
      console.warn('Could not load wizard config:', err);
      this.modelConfig = null;
      this.scenarioOptions = null;
    }
    this.render();
  }

  renderModelRoutingSection() {
    const tiers = this.modelConfig?.agent_models?.tiers || {
      cheap: 'gpt-4o-mini',
      standard: 'gpt-4o-mini',
      strong: 'gpt-4o',
    };
    const agents = this.modelConfig?.agent_models?.agents || {};
    const llmMode = this.modelConfig?.llm_mode || 'simulated';
    const liveActive = this.modelConfig?.live_llm_active;

    const tierLegend = `
      <div class="mc-demo-wizard-tier-legend">
        <span class="ui-badge ui-badge-outline">cheap → <code>${tiers.cheap}</code></span>
        <span class="ui-badge ui-badge-secondary">standard → <code>${tiers.standard}</code></span>
        <span class="ui-badge ui-badge-default">strong → <code>${tiers.strong}</code></span>
        <span class="ui-badge ui-badge-outline">rule → <code>${tiers.rule || 'rule-based (no LLM)'}</code></span>
        <span class="ui-badge ${liveActive ? 'ui-badge-success' : 'ui-badge-outline'}">
          LLM mode: ${llmMode}${liveActive ? ' (live)' : ''}
        </span>
      </div>
    `;

    const groupsHtml = AGENT_MODEL_GROUPS.map((group) => {
      const rows = group.agents.map((agentId) => {
        const meta = agents[agentId] || { tier: 'cheap', model: tiers.cheap };
        const tierClass = TIER_BADGE_CLASS[meta.tier] || 'ui-badge-outline';
        return `
          <tr>
            <td>${AGENT_LABELS[agentId] || agentId}</td>
            <td><span class="ui-badge ${tierClass}">${meta.tier}</span></td>
            <td><code>${meta.model}</code></td>
          </tr>
        `;
      }).join('');

      return `
        <div class="mc-demo-wizard-model-group">
          <div class="mc-demo-wizard-model-group-title">${group.title}</div>
          ${group.description ? `<p class="mc-demo-wizard-model-group-desc">${group.description}</p>` : ''}
          <table class="mc-demo-wizard-model-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Tier</th>
                <th>Model</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }).join('');

    return `
      <div class="ui-card mc-demo-wizard-card mc-demo-wizard-card--wide mc-demo-wizard-models">
        <div class="mc-demo-wizard-card-title">Model routing per agent</div>
        <div class="mc-demo-wizard-card-desc">
          Each agent is assigned a cost-tuned tier. Customer-facing drafts (composer) use the
          <strong>strong</strong> model; detection and classification agents use <strong>standard</strong>
          or <strong>cheap</strong> tiers.
        </div>
        ${tierLegend}
        ${groupsHtml}
        ${!this.modelConfig ? '<p class="mc-demo-wizard-note">Showing default tier mapping — start the API server for live model names from your <code>.env</code>.</p>' : ''}
      </div>
    `;
  }

  renderScenarioPicker() {
    const pool = this.scenarioOptions?.random_pool || [];
    const poolList = pool.length
      ? `<ul class="mc-demo-scenario-pool">${pool.map((s) => `<li><strong>${s.label}</strong> — ${s.description}</li>`).join('')}</ul>`
      : '';

    return `
      <div class="ui-card mc-demo-wizard-card mc-demo-wizard-card--wide mc-demo-scenario-picker">
        <div class="mc-demo-wizard-card-title">Choose your demo scenario</div>
        <div class="mc-demo-wizard-card-desc">
          Pick a guardrailed template, roll a random narrative, or describe a custom story —
          the Demo Data Builder generates the ingestion timeline with the same beats framework
          (discovery → rot → alert beat → close → retro).
        </div>
        <div class="mc-demo-scenario-modes" role="radiogroup" aria-label="Demo scenario mode">
          <label class="mc-demo-scenario-option">
            <input type="radio" name="mc-demo-scenario-mode" value="preset" ${this.scenarioMode === 'preset' ? 'checked' : ''}>
            <span class="mc-demo-scenario-option-body">
              <strong>Default narrative</strong>
              <span>Exec disengagement + competitive pricing → loss (TechFlow template)</span>
            </span>
          </label>
          <label class="mc-demo-scenario-option">
            <input type="radio" name="mc-demo-scenario-mode" value="random" ${this.scenarioMode === 'random' ? 'checked' : ''}>
            <span class="mc-demo-scenario-option-body">
              <strong>Random scenario</strong>
              <span>Pick from guardrailed templates — fresh company names each run</span>
            </span>
          </label>
          ${poolList ? `<div class="mc-demo-scenario-pool-wrap">${poolList}</div>` : ''}
          <label class="mc-demo-scenario-option">
            <input type="radio" name="mc-demo-scenario-mode" value="custom" ${this.scenarioMode === 'custom' ? 'checked' : ''}>
            <span class="mc-demo-scenario-option-body">
              <strong>Custom scenario</strong>
              <span>Describe the deal story — Demo Data Builder authors the catalog (live LLM) or infers closest template (simulated)</span>
            </span>
          </label>
        </div>
        <div class="mc-demo-custom-prompt-wrap" ${this.scenarioMode !== 'custom' ? 'hidden' : ''}>
          <label class="mc-demo-custom-prompt-label" for="mc-demo-custom-prompt">Your scenario</label>
          <textarea
            id="mc-demo-custom-prompt"
            class="ui-textarea mc-demo-custom-prompt"
            rows="4"
            placeholder="e.g. Legal gatekeeper ghosts after MSA redlines; procurement rejects our discount; need multithread through champion before close."
          >${this.customPrompt.replace(/</g, '&lt;')}</textarea>
          <p class="mc-demo-wizard-note">Guardrails: time-decay (no first-touch ghosting), canonical failure modes, no agent-owned events in catalog.</p>
        </div>
      </div>
    `;
  }

  getStepContent(step) {
    if (step.id === 'agents') {
      return `${step.content}${this.renderModelRoutingSection()}`;
    }
    if (step.id === 'graph') {
      return `${step.content}${this.renderScenarioPicker()}`;
    }
    return step.content;
  }

  render() {
    const existing = document.getElementById('mc-demo-wizard');
    if (existing) existing.remove();

    const step = WIZARD_STEPS[this.stepIndex];
    const isFirst = this.stepIndex === 0;
    const isLast = this.stepIndex === WIZARD_STEPS.length - 1;
    const stepNum = this.stepIndex + 1;
    const totalSteps = WIZARD_STEPS.length;

    this.overlay = document.createElement('div');
    this.overlay.id = 'mc-demo-wizard';
    this.overlay.className = 'mc-demo-wizard-overlay';
    this.overlay.innerHTML = `
      <div class="ui-sheet mc-demo-wizard open" role="dialog" aria-labelledby="mc-demo-wizard-title">
        <div class="ui-sheet-header mc-demo-wizard-header">
          <div class="mc-demo-wizard-header-main">
            <h3 class="ui-sheet-title" id="mc-demo-wizard-title">
              <i class="ti ${step.icon}"></i> ${step.title}
            </h3>
            <div class="mc-demo-wizard-step-indicator" aria-live="polite">
              Step ${stepNum} of ${totalSteps}
            </div>
          </div>
          <div class="mc-demo-wizard-dots" role="tablist" aria-label="Wizard steps">
            ${WIZARD_STEPS.map((s, i) => `
              <span
                class="mc-demo-wizard-dot${i === this.stepIndex ? ' mc-demo-wizard-dot--active' : ''}${i < this.stepIndex ? ' mc-demo-wizard-dot--done' : ''}"
                role="tab"
                aria-selected="${i === this.stepIndex}"
                aria-label="Step ${i + 1}: ${s.title}"
              ></span>
            `).join('')}
          </div>
        </div>
        <div class="ui-sheet-body mc-demo-wizard-body">
          ${this.getStepContent(step)}
        </div>
        <div class="ui-sheet-footer mc-demo-wizard-footer">
          <button class="btn btn-outline" id="mc-demo-wizard-cancel" type="button">Cancel</button>
          <div class="mc-demo-wizard-footer-nav">
            ${!isFirst ? '<button class="btn btn-outline" id="mc-demo-wizard-back" type="button"><i class="ti ti-arrow-left"></i> Back</button>' : ''}
            ${isLast
              ? `<button class="btn btn-primary" id="mc-demo-wizard-start" type="button"><i class="ti ti-player-play"></i> Start demo</button>`
              : `<button class="btn btn-primary" id="mc-demo-wizard-next" type="button">Next <i class="ti ti-arrow-right"></i></button>`
            }
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(this.overlay);

    this.overlay.querySelector('#mc-demo-wizard-cancel')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#mc-demo-wizard-back')?.addEventListener('click', () => this.goBack());
    this.overlay.querySelector('#mc-demo-wizard-next')?.addEventListener('click', () => this.goNext());
    this.overlay.querySelector('#mc-demo-wizard-start')?.addEventListener('click', () => this.start());
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) this.close();
    });

    this.bindScenarioPickerEvents();
  }

  bindScenarioPickerEvents() {
    const modeInputs = this.overlay?.querySelectorAll('input[name="mc-demo-scenario-mode"]');
    const promptWrap = this.overlay?.querySelector('.mc-demo-custom-prompt-wrap');
    const promptEl = this.overlay?.querySelector('#mc-demo-custom-prompt');

    modeInputs?.forEach((input) => {
      input.addEventListener('change', () => {
        this.scenarioMode = input.value;
        if (promptWrap) promptWrap.hidden = this.scenarioMode !== 'custom';
      });
    });

    promptEl?.addEventListener('input', () => {
      this.customPrompt = promptEl.value;
    });
  }

  goBack() {
    if (this.stepIndex > 0) {
      this.stepIndex -= 1;
      this.render();
    }
  }

  goNext() {
    if (this.stepIndex < WIZARD_STEPS.length - 1) {
      this.stepIndex += 1;
      this.render();
    }
  }

  async start() {
    const btn = this.overlay.querySelector('#mc-demo-wizard-start');
    btn.disabled = true;

    const customPrompt = this.overlay.querySelector('#mc-demo-custom-prompt')?.value?.trim() || this.customPrompt.trim();

    if (this.scenarioMode === 'custom' && !customPrompt) {
      alert('Describe your custom scenario, or choose Random / Default.');
      btn.disabled = false;
      return;
    }

    const loadingLabel = this.scenarioMode === 'custom'
      ? 'Building scenario…'
      : 'Loading…';
    btn.innerHTML = `<i class="ti ti-loader mc-spin"></i> ${loadingLabel}`;

    try {
      const result = await api.startDemo({
        scenarios: [DEMO_SCENARIO],
        mode: this.scenarioMode,
        customPrompt: this.scenarioMode === 'custom' ? customPrompt : null,
      });
      this.close();
      await this.onStarted?.(result);
    } catch (err) {
      console.error('Demo start failed', err);
      btn.disabled = false;
      btn.innerHTML = '<i class="ti ti-player-play"></i> Start demo';
      alert(err.message || 'Failed to start demo');
    }
  }

  close() {
    this.overlay?.remove();
    this.overlay = null;
  }
}
