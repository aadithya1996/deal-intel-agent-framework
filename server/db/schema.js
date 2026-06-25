import db from './database.js';

export function initDatabase() {
  console.log('Creating tables if they do not exist...');

  // 1. Deals table
  db.exec(`
    CREATE TABLE IF NOT EXISTS deals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      arr REAL,
      stage TEXT,
      close_date TEXT,
      lead_source TEXT,
      competitors TEXT,
      notes TEXT,
      created_at TEXT,
      updated_at TEXT
    )
  `);

  // 2. Contacts table
  db.exec(`
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL,
      name TEXT NOT NULL,
      title TEXT,
      email TEXT,
      department TEXT,
      seniority TEXT,
      status TEXT,
      heat_score REAL DEFAULT 0,
      ib_ratio INTEGER DEFAULT 0,
      ob_ratio INTEGER DEFAULT 0,
      last_touchpoint TEXT,
      note TEXT,
      labels TEXT, -- JSON array of labels
      graph_x REAL,
      graph_y REAL,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
    )
  `);

  // 3. Relationship edges table
  db.exec(`
    CREATE TABLE IF NOT EXISTS relationship_edges (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL,
      source_contact_id TEXT NOT NULL,
      target_contact_id TEXT NOT NULL,
      type TEXT, -- 'reporting' | 'formal' | 'informal'
      strength REAL, -- 1.0 to 5.0
      is_dashed INTEGER, -- 0 or 1
      color TEXT,
      llm_generated INTEGER DEFAULT 1,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE,
      FOREIGN KEY (source_contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
      FOREIGN KEY (target_contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
      UNIQUE(deal_id, source_contact_id, target_contact_id)
    )
  `);

  // 4. Communications table
  db.exec(`
    CREATE TABLE IF NOT EXISTS communications (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      channel TEXT, -- 'email' | 'meeting' | 'slack' | 'call' | 'linkedin'
      direction TEXT, -- 'inbound' | 'outbound'
      timestamp TEXT,
      summary TEXT,
      raw_content TEXT,
      sentiment TEXT,
      sentiment_score REAL,
      llm_analyzed INTEGER DEFAULT 0,
      waiting_on TEXT DEFAULT 'none', -- 'us' | 'them' | 'none'
      next_action TEXT,
      created_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE,
      FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
    )
  `);

  // 5. Collateral library table
  db.exec(`
    CREATE TABLE IF NOT EXISTS collateral_library (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL UNIQUE,
      type TEXT, -- 'case_study' | 'security_brief' | 'whitepaper' | 'compliance_doc' | 'roi_deck' | 'blog_post' | 'pricing_sheet'
      personas TEXT, -- JSON array of target departments
      deal_stages TEXT, -- JSON array of stages
      tags TEXT, -- JSON array of tags
      summary TEXT,
      content_url TEXT,
      published_date TEXT,
      is_active INTEGER DEFAULT 1,
      created_at TEXT,
      updated_at TEXT
    )
  `);

  // 6. Deal collateral sent table
  db.exec(`
    CREATE TABLE IF NOT EXISTS deal_collateral_sent (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL,
      collateral_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      channel TEXT NOT NULL,
      response_status TEXT DEFAULT 'pending',
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE,
      FOREIGN KEY (collateral_id) REFERENCES collateral_library(id) ON DELETE CASCADE,
      FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
      UNIQUE(deal_id, collateral_id, contact_id)
    )
  `);

  // 7. Alerts table
  db.exec(`
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL,
      contact_id TEXT, -- Nullable if deal-wide
      type TEXT, -- 'decay' | 'persona_gap' | 'stale' | 'imbalance' | 'collateral_gap'
      severity TEXT, -- 'critical' | 'warning' | 'info'
      message TEXT NOT NULL,
      suggested_actions TEXT, -- JSON array
      dismissed INTEGER DEFAULT 0,
      created_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE,
      FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
    )
  `);

  // 8. LLM audit log table
  db.exec(`
    CREATE TABLE IF NOT EXISTS llm_audit_log (
      id TEXT PRIMARY KEY,
      deal_id TEXT,
      agent_type TEXT,
      prompt_hash TEXT,
      model TEXT,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cached INTEGER,
      cost_usd REAL,
      response_text TEXT,
      created_at TEXT
    )
  `);

  // 9. Managers table
  db.exec(`
    CREATE TABLE IF NOT EXISTS managers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      created_at TEXT
    )
  `);

  // 10. Reps table
  db.exec(`
    CREATE TABLE IF NOT EXISTS reps (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      manager_id TEXT,
      created_at TEXT,
      FOREIGN KEY (manager_id) REFERENCES managers(id) ON DELETE CASCADE
    )
  `);

  // 11. Events table (append-only event log - source of truth)
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL,
      source TEXT NOT NULL,
      event_type TEXT NOT NULL,
      ts TEXT NOT NULL,
      actor TEXT,
      payload TEXT,
      derived TEXT,
      ingested_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_events_deal_ts ON events(deal_id, ts)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_events_ingested ON events(ingested_at)`);

  // 12. Recommendations table
  db.exec(`
    CREATE TABLE IF NOT EXISTS recommendations (
      id TEXT PRIMARY KEY,
      alert_id TEXT,
      deal_id TEXT NOT NULL,
      rep_id TEXT,
      audience TEXT DEFAULT 'manager',
      text TEXT,
      kind TEXT,
      payload TEXT,
      draft TEXT,
      status TEXT DEFAULT 'drafting',
      created_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE,
      FOREIGN KEY (alert_id) REFERENCES alerts(id) ON DELETE SET NULL
    )
  `);

  // 13. Activity feed table (materialized read model)
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_feed (
      id TEXT PRIMARY KEY,
      manager_id TEXT,
      item_type TEXT NOT NULL,
      deal_id TEXT,
      rep_id TEXT,
      ref_id TEXT,
      ts TEXT NOT NULL,
      payload TEXT,
      status TEXT,
      created_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_feed_manager_ts ON activity_feed(manager_id, ts DESC)`);

  // 14. Sim state table (tracks timeline slider position)
  db.exec(`
    CREATE TABLE IF NOT EXISTS sim_state (
      id TEXT PRIMARY KEY DEFAULT 'global',
      sim_now TEXT,
      started_at TEXT
    )
  `);

  // 15. Pattern Library (Learnings)
  db.exec(`
    CREATE TABLE IF NOT EXISTS pattern_library (
      id TEXT PRIMARY KEY,
      scope TEXT, -- 'team' | 'deal'
      deal_id TEXT,
      kind TEXT, -- 'pattern' | 'anti_pattern' | 'playbook' | 'loss_rca' | 'missed_signal'
      title TEXT,
      summary TEXT,
      evidence TEXT, -- JSON
      source_deal_ids TEXT, -- JSON
      created_ts TEXT
    )
  `);

  // 16. Agent checkpoints (HITL pause/resume simulation)
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_checkpoints (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL,
      recommendation_id TEXT,
      alert_id TEXT,
      graph_lane TEXT DEFAULT 'live',
      paused_at_node TEXT DEFAULT 'compose_interrupt',
      state_json TEXT,
      status TEXT DEFAULT 'awaiting_approval',
      created_ts TEXT,
      resumed_ts TEXT
    )
  `);

  // 17. Demo catalog — narrative templates (NOT live until timeline ingests)
  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_catalog_events (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      deal_id TEXT NOT NULL,
      source TEXT NOT NULL,
      event_type TEXT NOT NULL,
      ts TEXT NOT NULL,
      actor TEXT,
      payload TEXT,
      derived TEXT
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_catalog_run_deal_ts ON demo_catalog_events(run_id, deal_id, ts)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_catalog_edges (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      deal_id TEXT NOT NULL,
      source_stakeholder_id TEXT NOT NULL,
      target_stakeholder_id TEXT NOT NULL,
      type TEXT,
      strength REAL,
      is_dashed INTEGER DEFAULT 0,
      color TEXT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_agent_triggers (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      deal_id TEXT NOT NULL,
      trigger_ts TEXT NOT NULL,
      reason TEXT,
      fired_at TEXT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_catalog_hops (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      deal_id TEXT NOT NULL,
      hop_index INTEGER NOT NULL,
      ingest_through_ts TEXT NOT NULL,
      label TEXT NOT NULL,
      summary TEXT,
      alert_kind TEXT,
      UNIQUE(run_id, deal_id, hop_index)
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_catalog_hops_run ON demo_catalog_hops(run_id, hop_index)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_agent_triggers_run ON demo_agent_triggers(run_id, deal_id, trigger_ts)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_run_snapshot (
      id TEXT PRIMARY KEY DEFAULT 'active',
      run_id TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      updated_at TEXT
    )
  `);

  // 18. Per-deal agent memory (incremental referee context)
  db.exec(`
    CREATE TABLE IF NOT EXISTS deal_agent_state (
      deal_id TEXT PRIMARY KEY,
      last_referee_summary TEXT,
      open_issues TEXT,
      resolved_issues TEXT,
      last_run_ts TEXT,
      prior_sentiment_snapshot TEXT,
      deal_health_status TEXT DEFAULT 'unknown',
      deal_health_summary TEXT,
      updated_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
    )
  `);

  // 19. Agent run timeline (UI + audit)
  db.exec(`
    CREATE TABLE IF NOT EXISTS deal_agent_runs (
      id TEXT PRIMARY KEY,
      deal_id TEXT NOT NULL,
      run_ts TEXT NOT NULL,
      lane TEXT DEFAULT 'live',
      trigger_reason TEXT,
      trigger_event_ids TEXT,
      status TEXT DEFAULT 'running',
      agent_trace TEXT,
      output_summary TEXT,
      recommendation_id TEXT,
      alert_id TEXT,
      langgraph_thread_id TEXT,
      created_at TEXT,
      FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_agent_runs_deal_ts ON deal_agent_runs(deal_id, run_ts DESC)`);

  console.log('Database tables initialized successfully.');
}
