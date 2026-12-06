'use strict';

const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@libsql/client');

const useRemote = Boolean(process.env.TURSO_DATABASE_URL);
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || 'file:' + path.join(__dirname, 'data.sqlite'),
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

let secret = null;

async function getSetting(key, fallback) {
  const rs = await db.execute({
    sql: 'SELECT value FROM settings WHERE key = ?',
    args: [key],
  });
  return rs.rows.length ? rs.rows[0].value : fallback;
}

async function setSetting(key, value) {
  await db.execute({
    sql: `INSERT INTO settings (key, value) VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    args: [key, String(value)],
  });
}

async function init() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS batches (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      count      INTEGER NOT NULL,
      base_url   TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS tokens (
      token       TEXT PRIMARY KEY,
      batch_id    INTEGER NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      scanned_at  TEXT,
      scan_count  INTEGER NOT NULL DEFAULT 0,
      boleto      INTEGER UNIQUE,
      claimed_at  TEXT
    )
  `);
  await db.executeMultiple('CREATE INDEX IF NOT EXISTS idx_tokens_batch ON tokens(batch_id)');
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS draw_state (
      id            INTEGER PRIMARY KEY CHECK (id = 1),
      draw_date     TEXT,
      armed         INTEGER NOT NULL DEFAULT 0,
      winner_number INTEGER,
      drawn_at      TEXT
    )
  `);
  await db.executeMultiple('INSERT OR IGNORE INTO draw_state (id) VALUES (1)');

  let s = await getSetting('secret');
  if (!s) {
    s = crypto.randomBytes(32).toString('hex');
    await setSetting('secret', s);
  }
  secret = s;
}

function getSecret() {
  return secret;
}

async function getDrawState() {
  const rs = await db.execute('SELECT * FROM draw_state WHERE id = 1');
  return rs.rows[0] || null;
}

async function setDrawState(patch) {
  const allowed = ['draw_date', 'armed', 'winner_number', 'drawn_at'];
  const keys = Object.keys(patch).filter((k) => allowed.includes(k));
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(', ');
  await db.execute({
    sql: `UPDATE draw_state SET ${sets} WHERE id = 1`,
    args: keys.map((k) => patch[k]),
  });
}

async function getTotalBoletos() {
  const n = parseInt(await getSetting('total_boletos', '100'), 10);
  return Number.isFinite(n) && n > 0 ? n : 100;
}

async function getVisitorCount() {
  return parseInt(await getSetting('visitors', '0'), 10) || 0;
}

async function bumpVisitors() {
  const next = (await getVisitorCount()) + 1;
  await setSetting('visitors', next);
  return next;
}

module.exports = {
  db,
  init,
  getSecret,
  getSetting,
  setSetting,
  getDrawState,
  setDrawState,
  getTotalBoletos,
  getVisitorCount,
  bumpVisitors,
  useRemote,
};
