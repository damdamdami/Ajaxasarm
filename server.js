'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { PDFDocument } = require('pdf-lib');

const {
  db, secret, getSetting, setSetting,
  getDrawState, setDrawState,
  getTotalBoletos, getVisitorCount, bumpVisitors,
} = require('./db');
const { verifyCode, signatureCode } = require('./lib/signature');
const { buildTicketPdf, buildQrBatchPdf } = require('./lib/pdf');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '1962';
const PORT = process.env.PORT || 3000;
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function baseUrlFromReq(req) {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/+$/, '');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function hmacSign(value) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

function makeSession(expMs) {
  const exp = Date.now() + expMs;
  return `${exp}.${hmacSign(`admin|${exp}`)}`;
}

function checkSession(value) {
  if (!value) return false;
  const [expStr, sig] = String(value).split('.');
  const exp = parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = hmacSign(`admin|${exp}`);
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

function requireAdmin(req, res, next) {
  if (checkSession(readCookie(req, 'admin_auth'))) return next();
  res.status(401).json({ error: 'No autorizado' });
}

function normalizeToken(raw) {
  return String(raw || '').trim().toUpperCase();
}

function generateToken() {
  const group = () => Array.from(crypto.randomBytes(4))
    .map((b) => TOKEN_ALPHABET[b % TOKEN_ALPHABET.length]).join('');
  return `PROMO-${group()}-${group()}-${group()}`;
}

function checkDraw() {
  const state = getDrawState();
  if (state.armed && state.draw_date && !state.winner_number) {
    const when = new Date(state.draw_date);
    if (!Number.isNaN(when.getTime()) && when.getTime() <= Date.now()) {
      runDraw();
    }
  }
}

function runDraw() {
  const total = getTotalBoletos();
  const claimed = db.prepare('SELECT boleto FROM tokens WHERE boleto IS NOT NULL').all().map((r) => r.boleto);
  const pool = claimed.length ? claimed : Array.from({ length: total }, (_, i) => i + 1);
  const winner = pool[crypto.randomInt(0, pool.length)];
  setDrawState({ winner_number: winner, drawn_at: new Date().toISOString() });
  return winner;
}

function publicState() {
  checkDraw();
  const s = getDrawState();
  const winnerMode = Boolean(s.winner_number);
  return {
    winnerMode,
    winnerNumber: s.winner_number,
    drawnAt: s.drawn_at,
    drawDate: s.draw_date,
    visitors: getVisitorCount(),
  };
}

/* ---------------- Public API ---------------- */

app.get('/api/state', (req, res) => {
  const state = publicState();
  if (!req.headers['x-no-count']) state.visitors = bumpVisitors();
  res.json(state);
});

app.post('/api/validate', (req, res) => {
  const token = normalizeToken(req.body && req.body.token);
  if (!token) return res.status(400).json({ valid: false, error: 'Falta el token' });
  const row = db.prepare('SELECT * FROM tokens WHERE token = ?').get(token);
  if (!row) return res.json({ valid: false, error: 'QR no valido o no registrado' });
  db.prepare(`UPDATE tokens
              SET scan_count = scan_count + 1,
                  scanned_at = COALESCE(scanned_at, datetime('now'))
              WHERE token = ?`).run(token);
  res.json({ valid: true, token, status: row.boleto != null ? 'claimed' : 'available', boleto: row.boleto });
});

app.get('/api/boletos', (req, res) => {
  const total = getTotalBoletos();
  const taken = new Set(db.prepare('SELECT boleto FROM tokens WHERE boleto IS NOT NULL').all().map((r) => r.boleto));
  const q = String(req.query.q || '').trim().replace(/^#/, '').replace(/^0+(?=\d)/, '');
  const boletos = [];
  for (let n = 1; n <= total; n++) {
    boletos.push({ n, status: taken.has(n) ? 'occupied' : 'available' });
  }
  const filtered = q
    ? boletos.filter((b) => String(b.n) === q)
    : boletos;
  res.json({ total, available: total - taken.size, occupied: taken.size, boletos: filtered });
});

app.post('/api/claim', (req, res) => {
  const token = normalizeToken(req.body && req.body.token);
  const number = Number(req.body && req.body.number);
  if (!token) return res.status(400).json({ error: 'Falta el token' });
  if (!Number.isInteger(number) || number < 1) return res.status(400).json({ error: 'Numero de boleto invalido' });

  const total = getTotalBoletos();
  if (number > total) return res.status(400).json({ error: `Solo hay ${total} boletos` });

  const row = db.prepare('SELECT * FROM tokens WHERE token = ?').get(token);
  if (!row) return res.status(400).json({ error: 'QR no valido' });
  if (row.boleto != null) return res.status(409).json({ error: `Este QR ya reclamo el boleto #${row.boleto}` });

  const state = publicState();
  if (state.winnerMode) return res.status(403).json({ error: 'El sorteo ya se realizo. Ya no se pueden reclamar boletos.' });

  try {
    db.prepare('UPDATE tokens SET boleto = ?, claimed_at = datetime(\'now\') WHERE token = ? AND boleto IS NULL')
      .run(number, token);
  } catch (e) {
    return res.status(409).json({ error: 'Ese boleto acaba de ser ocupado por otra persona' });
  }
  const updated = db.prepare('SELECT * FROM tokens WHERE token = ?').get(token);
  if (updated.boleto !== number) return res.status(409).json({ error: 'Ese boleto acaba de ser ocupado por otra persona' });

  res.json({
    ok: true,
    token,
    boleto: number,
    code: signatureCode(token, number),
    downloadUrl: `/api/ticket/${encodeURIComponent(token)}`,
  });
});

app.get('/api/ticket/:token', async (req, res) => {
  const token = normalizeToken(req.params.token);
  const row = db.prepare('SELECT * FROM tokens WHERE token = ?').get(token);
  if (!row) return res.status(404).json({ error: 'QR no valido' });
  if (row.boleto == null) return res.status(400).json({ error: 'Este QR aun no ha reclamado boleto' });
  try {
    const bytes = await buildTicketPdf({
      token,
      boleto: row.boleto,
      baseUrl: baseUrlFromReq(req),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="boleto-${row.boleto}.pdf"`);
    res.send(Buffer.from(bytes));
  } catch (e) {
    res.status(500).json({ error: 'No se pudo generar el PDF' });
  }
});

app.post('/api/verify', (req, res) => {
  const token = normalizeToken(req.body && req.body.token);
  const boleto = Number(req.body && req.body.boleto);
  const code = String((req.body && req.body.code) || '').trim();
  const row = db.prepare('SELECT * FROM tokens WHERE token = ?').get(token);
  const sigOk = verifyCode(token, boleto, code);
  const dbOk = Boolean(row && row.boleto === boleto);
  res.json({ valid: sigOk && dbOk, sigOk, dbOk });
});

app.post('/api/winner/claim', async (req, res) => {
  const state = publicState();
  if (!state.winnerMode) return res.status(400).json({ error: 'Todavia no hay ganador' });
  const b64 = String((req.body && req.body.pdfBase64) || '').replace(/^data:[^,]*,/, '');
  if (!b64 || b64.length > 15 * 1024 * 1024) return res.status(400).json({ error: 'PDF no recibido o demasiado grande' });

  let keywords = '';
  try {
    const pdf = await PDFDocument.load(Buffer.from(b64, 'base64'));
    keywords = pdf.getKeywords() || '';
  } catch (e) {
    return res.status(400).json({ error: 'No se pudo leer el PDF. Sube el boleto original.' });
  }
  const get = (k) => {
    const m = keywords.match(new RegExp(`${k}=([^;\\s]+)`));
    return m ? m[1] : null;
  };
  const token = get('token');
  const boletoStr = get('boleto');
  const sig = get('sig');
  if (!token || !boletoStr || !sig) return res.json({ valid: false, reason: 'El PDF no contiene firma digital valida' });

  const row = db.prepare('SELECT * FROM tokens WHERE token = ?').get(normalizeToken(token));
  const sigOk = sig.toUpperCase() === signatureCode(normalizeToken(token), Number(boletoStr));
  const winnerOk = Boolean(row && row.boleto === Number(boletoStr) && Number(boletoStr) === state.winnerNumber);
  res.json({
    valid: sigOk && winnerOk,
    token,
    boleto: Number(boletoStr),
    winnerNumber: state.winnerNumber,
    reason: winnerOk ? 'Boleto ganador verificado' : (sigOk ? 'El boleto es autentico pero no es el numero ganador' : 'Firma digital invalida: posible falsificacion'),
  });
});

/* ---------------- Admin API ---------------- */

app.post('/api/admin/login', (req, res) => {
  const given = String((req.body && req.body.password) || '');
  const a = Buffer.from(given);
  const b = Buffer.from(ADMIN_PASSWORD);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) return res.status(401).json({ error: 'Contrasena incorrecta' });
  res.setHeader('Set-Cookie', `admin_auth=${encodeURIComponent(makeSession(1000 * 60 * 60 * 8))}; HttpOnly; Path=/; SameSite=Lax; Max-Age=28800`);
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'admin_auth=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/admin/session', (req, res) => {
  res.json({ authed: checkSession(readCookie(req, 'admin_auth')) });
});

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const state = getDrawState();
  const counts = {
    tokens: db.prepare('SELECT COUNT(*) c FROM tokens').get().c,
    scanned: db.prepare('SELECT COUNT(*) c FROM tokens WHERE scanned_at IS NOT NULL').get().c,
    claimed: db.prepare('SELECT COUNT(*) c FROM tokens WHERE boleto IS NOT NULL').get().c,
    batches: db.prepare('SELECT COUNT(*) c FROM batches').get().c,
  };
  res.json({
    counts,
    totalBoletos: getTotalBoletos(),
    visitors: getVisitorCount(),
    draw: state,
    recentClaims: db.prepare(`SELECT token, boleto, claimed_at, scanned_at FROM tokens
                              WHERE boleto IS NOT NULL ORDER BY claimed_at DESC LIMIT 15`).all(),
  });
});

app.post('/api/admin/config', requireAdmin, (req, res) => {
  const body = req.body || {};
  if (body.total_boletos !== undefined) {
    const n = parseInt(body.total_boletos, 10);
    if (!Number.isFinite(n) || n < 1 || n > 100000) return res.status(400).json({ error: 'Cantidad de boletos invalida (1-100000)' });
    setSetting('total_boletos', n);
  }
  if (body.draw_date !== undefined) {
    const when = body.draw_date ? new Date(body.draw_date) : null;
    if (body.draw_date && (Number.isNaN(when.getTime()))) return res.status(400).json({ error: 'Fecha de sorteo invalida' });
    setDrawState({ draw_date: body.draw_date ? when.toISOString() : null });
  }
  if (body.armed !== undefined) {
    setDrawState({ armed: body.armed ? 1 : 0 });
  }
  res.json({ ok: true, draw: getDrawState(), totalBoletos: getTotalBoletos() });
});

app.post('/api/admin/draw-now', requireAdmin, (req, res) => {
  const winner = runDraw();
  res.json({ ok: true, winner, draw: getDrawState() });
});

app.post('/api/admin/reset-draw', requireAdmin, (req, res) => {
  setDrawState({ winner_number: null, drawn_at: null });
  res.json({ ok: true, draw: getDrawState() });
});

app.post('/api/admin/generate', requireAdmin, async (req, res) => {
  const count = parseInt((req.body && req.body.count) || 0, 10);
  const name = String((req.body && req.body.name) || `Lote ${new Date().toISOString().slice(0, 10)}`).slice(0, 80);
  const base = String((req.body && req.body.base_url) || baseUrlFromReq(req)).replace(/\/+$/, '');
  if (!Number.isFinite(count) || count < 1 || count > 5000) return res.status(400).json({ error: 'Cantidad invalida (1-5000 por lote)' });

  const info = db.prepare('INSERT INTO batches (name, count, base_url) VALUES (?, ?, ?)').run(name, count, base);
  const batchId = info.lastInsertRowid;
  const insert = db.prepare('INSERT OR IGNORE INTO tokens (token, batch_id) VALUES (?, ?)');
  const insertAll = db.transaction((tokens) => {
    for (const t of tokens) insert.run(t, batchId);
  });
  const tokens = new Set();
  while (tokens.size < count) tokens.add(generateToken());
  insertAll([...tokens]);

  res.json({ ok: true, batchId, count: tokens.size, name, base_url: base });
});

app.get('/api/admin/batches', requireAdmin, (req, res) => {
  const rows = db.prepare(`SELECT b.*, 
      (SELECT COUNT(*) FROM tokens t WHERE t.batch_id = b.id AND t.scanned_at IS NOT NULL) AS scanned,
      (SELECT COUNT(*) FROM tokens t WHERE t.batch_id = b.id AND t.boleto IS NOT NULL) AS claimed
    FROM batches b ORDER BY b.id DESC`).all();
  res.json({ batches: rows });
});

app.get('/api/admin/batches/:id/pdf', requireAdmin, async (req, res) => {
  const batch = db.prepare('SELECT * FROM batches WHERE id = ?').get(req.params.id);
  if (!batch) return res.status(404).json({ error: 'Lote no encontrado' });
  const tokens = db.prepare('SELECT token FROM tokens WHERE batch_id = ? ORDER BY rowid').all(batch.id);
  try {
    const bytes = await buildQrBatchPdf({ batch, tokens, baseUrl: batch.base_url });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="qr-lote-${batch.id}.pdf"`);
    res.send(Buffer.from(bytes));
  } catch (e) {
    res.status(500).json({ error: 'No se pudo generar el PDF del lote' });
  }
});

app.get('/api/admin/batches/:id/tokens', requireAdmin, (req, res) => {
  const batchId = Number(req.params.id);
  const tokens = db.prepare(`SELECT token, scanned_at, scan_count, boleto, claimed_at
    FROM tokens WHERE batch_id = ? ORDER BY rowid LIMIT 2000`).all(batchId);
  res.json({ tokens });
});

app.get('/api/admin/qr/:token.png', requireAdmin, async (req, res) => {
  const token = normalizeToken(req.params.token);
  const row = db.prepare('SELECT * FROM tokens WHERE token = ?').get(token);
  if (!row) return res.status(404).end();
  const batch = db.prepare('SELECT base_url FROM batches WHERE id = ?').get(row.batch_id);
  const png = await QRCode.toBuffer(`${batch.base_url}/?token=${token}`, { width: 400, margin: 1 });
  res.setHeader('Content-Type', 'image/png');
  res.send(png);
});

/* ---------------- Static ---------------- */

app.use(express.static(path.join(__dirname, 'public')));

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'No encontrado' });
  res.status(404).sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Servidor retro escuchando en http://localhost:${PORT}`);
});
