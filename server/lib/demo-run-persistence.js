import db from '../db/database.js';
import { setActiveDemoRun } from './demo-run-context.js';
import { ensureCatalogHopsForRun } from './demo-catalog.js';

function seedDealShell(deal) {
  const now = new Date().toISOString();

  db.prepare(`
    INSERT OR REPLACE INTO deals (id, name, arr, stage, close_date, lead_source, competitors, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    deal.id,
    deal.name,
    deal.arr,
    'Not Started',
    deal.close_date,
    deal.lead_source,
    deal.competitors,
    deal.notes,
    now,
    now,
  );

  db.prepare(`DELETE FROM contacts WHERE deal_id = ?`).run(deal.id);
  db.prepare(`DELETE FROM relationship_edges WHERE deal_id = ?`).run(deal.id);
  db.prepare(`DELETE FROM communications WHERE deal_id = ?`).run(deal.id);
}

export function rehydrateDealShellsFromRun(run) {
  if (!run?.deals) return;
  const activeIds = Object.keys(run.deals);
  if (!activeIds.length) return;

  const placeholders = activeIds.map(() => '?').join(', ');
  db.prepare(`DELETE FROM deals WHERE id NOT IN (${placeholders})`).run(...activeIds);

  for (const dealId of activeIds) {
    seedDealShell(run.deals[dealId]);
  }
}

export function persistActiveDemoRun(run) {
  if (!run?.runId) return;
  db.prepare(`
    INSERT OR REPLACE INTO demo_run_snapshot (id, run_id, snapshot_json, updated_at)
    VALUES ('active', ?, ?, ?)
  `).run(
    run.runId,
    JSON.stringify({
      runId: run.runId,
      createdAt: run.createdAt,
      repMap: run.repMap,
      deals: run.deals,
      agentFixtures: run.agentFixtures,
      portfolioLabel: run.portfolioLabel,
      seededDeals: run.seededDeals,
    }),
    new Date().toISOString(),
  );
}

export function restoreActiveDemoRun() {
  const row = db.prepare(`
    SELECT run_id, snapshot_json FROM demo_run_snapshot WHERE id = 'active'
  `).get();
  if (!row) return false;

  const catalogCount = db.prepare(`
    SELECT COUNT(*) as c FROM demo_catalog_events WHERE run_id = ?
  `).get(row.run_id)?.c;
  if (!catalogCount) return false;

  try {
    const run = JSON.parse(row.snapshot_json);
    if (run.runId !== row.run_id) return false;
    setActiveDemoRun(run);
    rehydrateDealShellsFromRun(run);
    ensureCatalogHopsForRun(run.runId);
    console.log(`[DemoSession] Restored active run ${run.runId} (${run.portfolioLabel})`);
    return true;
  } catch (err) {
    console.warn('[DemoSession] Failed to restore demo run snapshot:', err.message);
    return false;
  }
}
