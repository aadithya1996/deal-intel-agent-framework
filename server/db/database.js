import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Database file path: server/db/nexus_crm.sqlite
const dbPath = path.resolve(__dirname, 'nexus_crm.sqlite');

console.log(`Initializing SQLite database at: ${dbPath}`);
const db = new Database(dbPath, { verbose: console.log });

// Enable foreign key support
db.pragma('foreign_keys = ON');

export default db;
