import db from './database.js';
import { initDatabase } from './schema.js';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function seedManagerConsole() {
  console.log('Starting Manager Console seeding...');

  initDatabase();

  const now = new Date().toISOString();

  db.exec(`DELETE FROM activity_feed`);
  db.exec(`DELETE FROM recommendations`);
  db.exec(`DELETE FROM events`);
  db.exec(`DELETE FROM sim_state`);
  db.exec(`DELETE FROM reps`);
  db.exec(`DELETE FROM managers`);

  const insertManager = db.prepare(`
    INSERT INTO managers (id, name, email, created_at) VALUES (?, ?, ?, ?)
  `);

  insertManager.run('mgr-jordan', 'Jordan Lee', 'jordan.lee@company.com', now);
  console.log('Seeded manager: Jordan Lee');

  const insertRep = db.prepare(`
    INSERT INTO reps (id, name, email, manager_id, created_at) VALUES (?, ?, ?, ?, ?)
  `);

  const reps = [
    { id: 'rep-alex', name: 'Alex M.', email: 'alex.m@company.com' },
    { id: 'rep-maya', name: 'Maya P.', email: 'maya.p@company.com' },
    { id: 'rep-sam', name: 'Sam W.', email: 'sam.w@company.com' }
  ];

  for (const rep of reps) {
    insertRep.run(rep.id, rep.name, rep.email, 'mgr-jordan', now);
  }
  console.log(`Seeded ${reps.length} reps`);

  const fixturesDir = path.resolve(__dirname, '../../packages/fixtures/deals');
  const dealFiles = ['acme.json', 'cloudsync.json', 'techflow.json'];

  const insertEvent = db.prepare(`
    INSERT INTO events (id, deal_id, source, event_type, ts, actor, payload, derived, ingested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `);

  let totalEvents = 0;

  for (const file of dealFiles) {
    const filePath = path.join(fixturesDir, file);
    const data = JSON.parse(readFileSync(filePath, 'utf-8'));

    for (const evt of data.events) {
      insertEvent.run(
        evt.id,
        data.deal_id,
        evt.source,
        evt.event_type,
        evt.ts,
        evt.actor,
        JSON.stringify(evt.payload || {}),
        JSON.stringify(evt.derived || null)
      );
      totalEvents++;
    }
  }
  console.log(`Seeded ${totalEvents} events from fixtures`);

  const insertSimState = db.prepare(`
    INSERT INTO sim_state (id, sim_now, started_at) VALUES ('global', NULL, ?)
  `);
  insertSimState.run(now);
  console.log('Initialized sim_state (blank - day 0)');

  console.log('Manager Console seeding complete.');
}

if (process.argv[1] && (import.meta.url === `file://${process.argv[1]}` || process.argv[1].endsWith('manager-seed.js'))) {
  seedManagerConsole();
}
