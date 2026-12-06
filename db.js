'use strict';

const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  count      INTEGER NOT NULL,
  base_url   TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tokens (
  token       TEXT PRIMARY KEY,
  batch_id    INTEGER NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  scanned_at  TEXT,
  scan_count  INTEGER NOT NULL DEFAULT 0,
  boleto      INTEGER UNIQUE,
  claimed_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_tokens_batch ON tokens(batch_id);

CREATE TABLE IF NOT EXISTS draw_state (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  draw_date     TEXT,
  armed         INTEGER NOT NULL DEFAULT 0,
  winner_number INTEGER,
  drawn_at      TEXT
);

INSERT OR IGNORE INTO draw_state (id) VALUES (1);
`);

function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

let secret = getSetting('secret');
if (!secret) {
  secret = crypto.randomBytes(32).toString('hex');
  setSetting('secret', secret);
}

function getDrawState() {
  return db.prepare('SELECT * FROM draw_state WHERE id = 1').get();
}

function setDrawState(patch) {
  const allowed = ['draw_date', 'armed', 'winner_number', 'drawn_at'];
  const keys = Object.keys(patch).filter((k) => allowed.includes(k));
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = @${k}`).join(', ');
  db.prepare(`UPDATE draw_state SET ${sets} WHERE id = 1`).run({ ...patch, id: 1 });
}

function getTotalBoletos() {
  const n = parseInt(getSetting('total_boletos', '100'), 10);
  return Number.isFinite(n) && n > 0 ? n : 100;
}

function getVisitorCount() {
  return parseInt(getSetting('visitors', '0'), 10) || 0;
}

function bumpVisitors() {
  const next = getVisitorCount() + 1;
  setSetting('visitors', next);
  return next;
}

module.exports = {
  db,
  secret,
  getSetting,
  setSetting,
  getDrawState,
  setDrawState,
  getTotalBoletos,
  getVisitorCount,
  bumpVisitors,
};
