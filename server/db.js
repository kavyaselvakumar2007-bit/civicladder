// Single storage module for CivicLadder.
// All SQL lives here so the engine (sql.js / WebAssembly SQLite) can be swapped later.
// The database is persisted to DB_PATH after every write.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';

const require = createRequire(import.meta.url);

let SQL = null;
let db = null;
let dbFile = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS complaints (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  location_text TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Chennai',
  severity TEXT NOT NULL,
  original_text TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'en',
  summary_en TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  current_level INTEGER NOT NULL DEFAULT 1,
  level_deadline TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT NULL
);
CREATE TABLE IF NOT EXISTS escalations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  complaint_id TEXT NOT NULL,
  from_level INTEGER NOT NULL,
  to_level INTEGER NOT NULL,
  reason TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

// ---------- low-level helpers ----------

function persist() {
  if (!db || !dbFile) return;
  const data = db.export();
  const tmp = `${dbFile}.tmp`;
  fs.writeFileSync(tmp, Buffer.from(data));
  fs.renameSync(tmp, dbFile); // atomic replace: a crash never leaves a half-written DB
}

function persistSoon() {
  // sql.js export is cheap at this app's scale; write synchronously so a crash never loses a write.
  persist();
}

function run(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    stmt.step();
  } finally {
    stmt.free();
  }
  persistSoon();
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  const rows = [];
  try {
    stmt.bind(params);
    while (stmt.step()) rows.push(stmt.getAsObject());
  } finally {
    stmt.free();
  }
  return rows;
}

function get(sql, params = []) {
  const rows = all(sql, params);
  return rows.length ? rows[0] : null;
}

// ---------- settings ----------

function getSetting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, String(value)]
  );
}

// ---------- init ----------

export async function initDb(dbPath = process.env.DB_PATH || './data/civicladder.db') {
  if (db) return api;
  const distDir = path.dirname(require.resolve('sql.js'));
  SQL = await initSqlJs({
    locateFile: (file) => path.join(distDir, file),
  });

  dbFile = path.isAbsolute(dbPath) ? dbPath : path.resolve(process.cwd(), dbPath);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });

  if (fs.existsSync(dbFile)) {
    db = new SQL.Database(fs.readFileSync(dbFile));
    db.run(SCHEMA); // idempotent, keeps older files compatible
  } else {
    db = new SQL.Database();
    db.run(SCHEMA);
    persist();
  }

  // Seed the sequential complaint-id counter (CL-1001 onwards).
  if (!getSetting('next_id')) {
    const row = get(
      `SELECT MAX(CAST(SUBSTR(id, 4) AS INTEGER)) AS maxId FROM complaints WHERE id LIKE 'CL-%'`
    );
    const max = row && row.maxId ? row.maxId : 1000;
    setSetting('next_id', max + 1);
  }
  if (getSetting('clock_offset_ms') === null) {
    setSetting('clock_offset_ms', '0');
  }
  return api;
}

// ---------- complaints ----------

function nextComplaintId() {
  const next = parseInt(getSetting('next_id', '1001'), 10);
  setSetting('next_id', next + 1);
  return `CL-${next}`;
}

export function insertComplaint({ category, location_text, city, severity, original_text, lang, summary_en, createdAtIso, levelDeadlineIso }) {
  const id = nextComplaintId();
  run(
    `INSERT INTO complaints
       (id, category, location_text, city, severity, original_text, lang, summary_en, status, current_level, level_deadline, created_at, updated_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 1, ?, ?, ?, NULL)`,
    [id, category, location_text, city, severity, original_text, lang, summary_en, levelDeadlineIso || createdAtIso, createdAtIso, createdAtIso]
  );
  return getComplaint(id);
}

export function getComplaint(id) {
  return get('SELECT * FROM complaints WHERE id = ?', [id]);
}

export function getComplaintsByIds(ids) {
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(',');
  return all(`SELECT * FROM complaints WHERE id IN (${placeholders}) ORDER BY created_at DESC`, ids);
}

export function getOpenComplaints() {
  return all(`SELECT * FROM complaints WHERE status != 'RESOLVED'`);
}

export function escalateComplaint(id, { fromLevel, toLevel, reason, occurredAt, newDeadline }) {
  run(
    `INSERT INTO escalations (complaint_id, from_level, to_level, reason, occurred_at) VALUES (?, ?, ?, ?, ?)`,
    [id, fromLevel, toLevel, reason, occurredAt]
  );
  run(
    `UPDATE complaints SET current_level = ?, level_deadline = ?, status = 'ESCALATED', updated_at = ? WHERE id = ?`,
    [toLevel, newDeadline, occurredAt, id]
  );
}

export function resolveComplaint(id, atIso) {
  run(
    `UPDATE complaints SET status = 'RESOLVED', resolved_at = ?, updated_at = ? WHERE id = ?`,
    [atIso, atIso, id]
  );
  return getComplaint(id);
}

export function getEscalations(complaintId) {
  return all(
    `SELECT * FROM escalations WHERE complaint_id = ? ORDER BY occurred_at ASC, id ASC`,
    [complaintId]
  );
}

// ---------- clock ----------

export function getClockOffset() {
  return parseInt(getSetting('clock_offset_ms', '0'), 10) || 0;
}

export function setClockOffset(ms) {
  setSetting('clock_offset_ms', String(ms));
}

// ---------- exports ----------

const api = {
  run,
  all,
  get,
  getSetting,
  setSetting,
  insertComplaint,
  getComplaint,
  getComplaintsByIds,
  getOpenComplaints,
  escalateComplaint,
  resolveComplaint,
  getEscalations,
  getClockOffset,
  setClockOffset,
};

export default api;
