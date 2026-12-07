'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { PDFDocument } = require('pdf-lib');

const {
  db, init, getSecret,
  getSetting, setSetting,
  getDrawState, setDrawState,
  getTotalBoletos, getVisitorCount, bumpVisitors,
} = require('./db');
const { verifyCode, signatureCode } = require('./lib/signature');
const { buildTicketPdf, buildQrBatchPdf } = require('./lib/pdf');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

const GLOBAL_RATE = { windowMs: 60 * 1000, max: 300 };
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || '?';
}

function rateLimit({ windowMs, max, keyFn }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
  }, windowMs);
  timer.unref();
  return (req, res, next) => {
    const key = keyFn(req);
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) {
      entry = { start: now, count: 0 };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) return res.status(429).json({ error: 'Demasiadas peticiones. Espera un momento.' });
    next();
  };
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; " +
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  next();
});

app.use('/api/', rateLimit({ ...GLOBAL_RATE, keyFn: clientIp }));

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '1962';
const PORT = process.env.PORT || 3000;
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function baseUrlFromReq(req) {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/+$/, '');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function hmacSign(value) {
  return crypto.createHmac('sha256', getSecret()).update(value).digest('hex');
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
  if (checkSession(readCookie(req, 'admin_auth'))) {
    res.setHeader('Cache-Control', 'no-store');
    return next();
  }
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

async function getTokenRow(token) {
  const rs = await db.execute({
    sql: 'SELECT * FROM tokens WHERE token = ?',
    args: [token],
  });
  return rs.rows[0] || null;
}

async function claimedCount() {
  const rs = await db.execute('SELECT COUNT(*) AS c FROM tokens WHERE boleto IS NOT NULL');
  return Number(rs.rows[0].c);
}

async function runDraw() {
  const rs = await db.execute('SELECT boleto FROM tokens WHERE boleto IS NOT NULL');
  const claimed = rs.rows.map((r) => Number(r.boleto));
  if (!claimed.length) return null;
  const winner = claimed[crypto.randomInt(0, claimed.length)];
  await setDrawState({ winner_number: winner, drawn_at: new Date().toISOString() });
  return winner;
}

async function checkDraw() {
  const state = await getDrawState();
  if (!state || !state.armed || state.winner_number != null) return;
  const mode = await getSetting('draw_mode', 'date');
  if (mode === 'target') {
    const target = parseInt(await getSetting('draw_target', '0'), 10) || 0;
    if (target > 0 && (await claimedCount()) >= target) await runDraw();
  } else if (state.draw_date) {
    const when = new Date(state.draw_date);
    if (!Number.isNaN(when.getTime()) && when.getTime() <= Date.now()) await runDraw();
  }
}

async function publicState() {
  await checkDraw();
  const s = await getDrawState();
  const winnerMode = Boolean(s && s.winner_number != null);
  return {
    winnerMode,
    winnerNumber: s && s.winner_number != null ? Number(s.winner_number) : null,
    drawnAt: s ? s.drawn_at : null,
    drawDate: s ? s.draw_date : null,
    visitors: await getVisitorCount(),
    drawMode: await getSetting('draw_mode', 'date'),
    drawTarget: parseInt(await getSetting('draw_target', '0'), 10) || 0,
    claimedCount: await claimedCount(),
  };
}

/* ---------------- Public API ---------------- */

app.get('/api/state', ah(async (req, res) => {
  const state = await publicState();
  if (!req.headers['x-no-count']) state.visitors = await bumpVisitors();
  res.json(state);
}));

app.post('/api/validate', ah(async (req, res) => {
  const token = normalizeToken(req.body && req.body.token);
  if (!token) return res.status(400).json({ valid: false, error: 'Falta el token' });
  const row = await getTokenRow(token);
  if (!row) return res.json({ valid: false, error: 'QR no valido o no registrado' });
  await db.execute({
    sql: `UPDATE tokens
          SET scan_count = scan_count + 1,
              scanned_at = COALESCE(scanned_at, datetime('now'))
          WHERE token = ?`,
    args: [token],
  });
  res.json({
    valid: true,
    token,
    status: row.boleto != null ? 'claimed' : 'available',
    boleto: row.boleto != null ? Number(row.boleto) : null,
  });
}));

app.get('/api/boletos', ah(async (req, res) => {
  const total = await getTotalBoletos();
  const takenRs = await db.execute('SELECT boleto FROM tokens WHERE boleto IS NOT NULL');
  const taken = new Set(takenRs.rows.map((r) => Number(r.boleto)));
  const q = String(req.query.q || '').trim().replace(/^#/, '').replace(/^0+(?=\d)/, '');
  const boletos = [];
  for (let n = 1; n <= total; n++) {
    boletos.push({ n, status: taken.has(n) ? 'occupied' : 'available' });
  }
  const filtered = q
    ? boletos.filter((b) => String(b.n) === q)
    : boletos;
  res.json({ total, available: total - taken.size, occupied: taken.size, boletos: filtered });
}));

app.post('/api/claim', ah(async (req, res) => {
  const token = normalizeToken(req.body && req.body.token);
  const number = Number(req.body && req.body.number);
  if (!token) return res.status(400).json({ error: 'Falta el token' });
  if (!Number.isInteger(number) || number < 1) return res.status(400).json({ error: 'Numero de boleto invalido' });

  const total = await getTotalBoletos();
  if (number > total) return res.status(400).json({ error: `Solo hay ${total} boletos` });

  const row = await getTokenRow(token);
  if (!row) return res.status(400).json({ error: 'QR no valido' });
  if (row.boleto != null) return res.status(409).json({ error: `Este QR ya reclamo el boleto #${Number(row.boleto)}` });

  const state = await publicState();
  if (state.winnerMode) return res.status(403).json({ error: 'El sorteo ya se realizo. Ya no se pueden reclamar boletos.' });

  try {
    await db.execute({
      sql: `UPDATE tokens SET boleto = ?, claimed_at = datetime('now') WHERE token = ? AND boleto IS NULL`,
      args: [number, token],
    });
  } catch (e) {
    if (String(e.message).includes('UNIQUE constraint')) {
      return res.status(409).json({ error: 'Ese boleto acaba de ser ocupado por otra persona' });
    }
    throw e;
  }
  const updated = await getTokenRow(token);
  if (!updated || Number(updated.boleto) !== number) {
    return res.status(409).json({ error: 'Ese boleto acaba de ser ocupado por otra persona' });
  }

  res.json({
    ok: true,
    token,
    boleto: number,
    code: signatureCode(token, number),
    downloadUrl: `/api/ticket/${encodeURIComponent(token)}`,
  });
}));

app.get('/api/ticket/:token', ah(async (req, res) => {
  const token = normalizeToken(req.params.token);
  const row = await getTokenRow(token);
  if (!row) return res.status(404).json({ error: 'QR no valido' });
  if (row.boleto == null) return res.status(400).json({ error: 'Este QR aun no ha reclamado boleto' });
  const bytes = await buildTicketPdf({
    token,
    boleto: Number(row.boleto),
    baseUrl: baseUrlFromReq(req),
    theme: req.query.theme === 'dark' ? 'dark' : 'light',
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="boleto-${row.boleto}.pdf"`);
  res.send(Buffer.from(bytes));
}));

app.get('/api/qr/:token.png', ah(async (req, res) => {
  const token = normalizeToken(req.params.token);
  const row = await getTokenRow(token);
  if (!row) return res.status(404).end();
  const png = await QRCode.toBuffer(`${baseUrlFromReq(req)}/?token=${token}`, { width: 420, margin: 1 });
  res.setHeader('Content-Type', 'image/png');
  res.send(png);
}));

app.post('/api/verify', requireAdmin, ah(async (req, res) => {
  const token = normalizeToken(req.body && req.body.token);
  const boleto = Number(req.body && req.body.boleto);
  const code = String((req.body && req.body.code) || '').trim();
  const row = await getTokenRow(token);
  const sigOk = verifyCode(token, boleto, code);
  const dbOk = Boolean(row && Number(row.boleto) === boleto);
  res.json({ valid: sigOk && dbOk, sigOk, dbOk });
}));

app.post('/api/winner/claim', requireAdmin, ah(async (req, res) => {
  const state = await publicState();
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
  const parsed = parsePdfKeywords(keywords);
  if (!parsed) return res.json({ valid: false, reason: 'El PDF no contiene firma digital valida' });
  const { token, boleto: boletoStr, sig } = parsed;

  const row = await getTokenRow(normalizeToken(token));
  const sigOk = sig.toUpperCase() === signatureCode(normalizeToken(token), Number(boletoStr));
  const winnerOk = Boolean(row && Number(row.boleto) === Number(boletoStr) && Number(boletoStr) === state.winnerNumber);
  res.json({
    valid: sigOk && winnerOk,
    token,
    boleto: Number(boletoStr),
    winnerNumber: state.winnerNumber,
    reason: winnerOk ? 'Boleto ganador verificado' : (sigOk ? 'El boleto es autentico pero no es el numero ganador' : 'Firma digital invalida: posible falsificacion'),
  });
}));

function parsePdfKeywords(keywords) {
  const get = (k) => {
    const m = keywords.match(new RegExp(`${k}=([^;\\s]+)`));
    return m ? m[1] : null;
  };
  const token = get('token');
  const boleto = get('boleto');
  const sig = get('sig');
  if (!token || !boleto || !sig) return null;
  return { token, boleto, sig };
}

/* ---------------- Admin API ---------------- */

const loginFails = new Map();
const loginCleanup = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginFails) if (now - v.start > LOGIN_WINDOW_MS) loginFails.delete(k);
}, LOGIN_WINDOW_MS);
loginCleanup.unref();

app.post('/api/admin/login', (req, res) => {
  const ip = clientIp(req);
  const now = Date.now();
  let entry = loginFails.get(ip);
  if (!entry || now - entry.start > LOGIN_WINDOW_MS) {
    entry = { start: now, fails: 0 };
    loginFails.set(ip, entry);
  }
  if (entry.fails >= LOGIN_MAX_FAILS) {
    return res.status(429).json({ error: 'Demasiados intentos fallidos. Espera 10 minutos e intenta de nuevo.' });
  }
  const given = String((req.body && req.body.password) || '');
  const a = Buffer.from(given);
  const b = Buffer.from(ADMIN_PASSWORD);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) {
    entry.fails += 1;
    return res.status(401).json({ error: 'Contrasena incorrecta' });
  }
  loginFails.delete(ip);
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

app.get('/api/admin/overview', requireAdmin, ah(async (req, res) => {
  const state = await getDrawState();
  const count = async (sql) => {
    const rs = await db.execute(sql);
    return Number(rs.rows[0].c);
  };
  const counts = {
    tokens: await count('SELECT COUNT(*) AS c FROM tokens'),
    scanned: await count('SELECT COUNT(*) AS c FROM tokens WHERE scanned_at IS NOT NULL'),
    claimed: await count('SELECT COUNT(*) AS c FROM tokens WHERE boleto IS NOT NULL'),
    batches: await count('SELECT COUNT(*) AS c FROM batches'),
  };
  const recent = await db.execute(`SELECT token, boleto, claimed_at, scanned_at FROM tokens
                                   WHERE boleto IS NOT NULL ORDER BY claimed_at DESC LIMIT 15`);
  res.json({
    counts,
    totalBoletos: await getTotalBoletos(),
    visitors: await getVisitorCount(),
    draw: state,
    drawMode: await getSetting('draw_mode', 'date'),
    drawTarget: parseInt(await getSetting('draw_target', '0'), 10) || 0,
    claimedCount: await claimedCount(),
    recentClaims: recent.rows.map((r) => ({ ...r, boleto: Number(r.boleto) })),
  });
}));

app.post('/api/admin/config', requireAdmin, ah(async (req, res) => {
  const body = req.body || {};
  if (body.total_boletos !== undefined) {
    const n = parseInt(body.total_boletos, 10);
    if (!Number.isFinite(n) || n < 1 || n > 100000) return res.status(400).json({ error: 'Cantidad de boletos invalida (1-100000)' });
    await setSetting('total_boletos', n);
  }
  if (body.draw_date !== undefined) {
    const when = body.draw_date ? new Date(body.draw_date) : null;
    if (body.draw_date && Number.isNaN(when.getTime())) return res.status(400).json({ error: 'Fecha de sorteo invalida' });
    await setDrawState({ draw_date: body.draw_date ? when.toISOString() : null });
  }
  if (body.armed !== undefined) {
    await setDrawState({ armed: body.armed ? 1 : 0 });
  }
  if (body.draw_mode !== undefined) {
    const mode = String(body.draw_mode);
    if (!['date', 'target'].includes(mode)) return res.status(400).json({ error: 'Modo de sorteo invalido' });
    await setSetting('draw_mode', mode);
  }
  if (body.draw_target !== undefined) {
    const t = parseInt(body.draw_target, 10);
    if (!Number.isFinite(t) || t < 0 || t > 100000) return res.status(400).json({ error: 'Meta de canjes invalida' });
    await setSetting('draw_target', t);
  }
  res.json({ ok: true, draw: await getDrawState(), totalBoletos: await getTotalBoletos() });
}));

app.post('/api/admin/draw-now', requireAdmin, ah(async (req, res) => {
  const winner = await runDraw();
  if (winner == null) return res.status(400).json({ error: 'Todavia no hay QRs canjeados: el ganador saldra solo de boletos con dueno' });
  res.json({ ok: true, winner, draw: await getDrawState() });
}));

app.post('/api/admin/verify-pdf', requireAdmin, ah(async (req, res) => {
  const b64 = String((req.body && req.body.pdfBase64) || '').replace(/^data:[^,]*,/, '');
  if (!b64 || b64.length > 15 * 1024 * 1024) return res.status(400).json({ error: 'PDF no recibido o demasiado grande' });

  let keywords = '';
  try {
    const pdf = await PDFDocument.load(Buffer.from(b64, 'base64'));
    keywords = pdf.getKeywords() || '';
  } catch (e) {
    return res.status(400).json({ error: 'No se pudo leer el PDF. Sube el boleto original.' });
  }
  const parsed = parsePdfKeywords(keywords);
  if (!parsed) return res.json({ valid: false, sigOk: false, dbOk: false, reason: 'El PDF no contiene firma digital valida' });

  const token = normalizeToken(parsed.token);
  const boleto = Number(parsed.boleto);
  const row = await getTokenRow(token);
  const sigOk = parsed.sig.toUpperCase() === signatureCode(token, boleto);
  const dbOk = Boolean(row && Number(row.boleto) === boleto);
  res.json({
    valid: sigOk && dbOk,
    sigOk,
    dbOk,
    token,
    boleto,
    reason: sigOk && dbOk ? 'Boleto autentico y registrado' : (sigOk ? 'Firma valida pero el boleto no coincide con el registro' : 'Firma digital invalida: posible falsificacion'),
  });
}));

/* ---------------- Zona de peligro (admin) ---------------- */

app.post('/api/admin/danger/delete-unclaimed', requireAdmin, ah(async (req, res) => {
  const rs = await db.execute('DELETE FROM tokens WHERE boleto IS NULL');
  res.json({ ok: true, deleted: Number(rs.rowsAffected) });
}));

app.post('/api/admin/danger/reset-claims', requireAdmin, ah(async (req, res) => {
  const rs = await db.execute('UPDATE tokens SET boleto = NULL, claimed_at = NULL');
  res.json({ ok: true, updated: Number(rs.rowsAffected) });
}));

app.post('/api/admin/danger/delete-batches', requireAdmin, ah(async (req, res) => {
  await db.execute('DELETE FROM tokens');
  const rs = await db.execute('DELETE FROM batches');
  res.json({ ok: true, deleted: Number(rs.rowsAffected) });
}));

app.post('/api/admin/danger/full-reset', requireAdmin, ah(async (req, res) => {
  await db.execute('DELETE FROM tokens');
  await db.execute('DELETE FROM batches');
  await setDrawState({ winner_number: null, drawn_at: null, armed: 0, draw_date: null });
  res.json({ ok: true });
}));

app.post('/api/admin/reset-draw', requireAdmin, ah(async (req, res) => {
  await setDrawState({ winner_number: null, drawn_at: null });
  res.json({ ok: true, draw: await getDrawState() });
}));

app.post('/api/admin/generate', requireAdmin, ah(async (req, res) => {
  const count = parseInt((req.body && req.body.count) || 0, 10);
  const name = String((req.body && req.body.name) || `Lote ${new Date().toISOString().slice(0, 10)}`).slice(0, 80);
  const base = String((req.body && req.body.base_url) || baseUrlFromReq(req)).replace(/\/+$/, '');
  if (!Number.isFinite(count) || count < 1 || count > 5000) return res.status(400).json({ error: 'Cantidad invalida (1-5000 por lote)' });

  const info = await db.execute({
    sql: 'INSERT INTO batches (name, count, base_url) VALUES (?, ?, ?)',
    args: [name, count, base],
  });
  const batchId = Number(info.lastInsertRowid);

  const tokens = new Set();
  while (tokens.size < count) tokens.add(generateToken());

  const statements = [...tokens].map((t) => ({
    sql: 'INSERT INTO tokens (token, batch_id) VALUES (?, ?)',
    args: [t, batchId],
  }));
  for (let i = 0; i < statements.length; i += 100) {
    await db.batch(statements.slice(i, i + 100), 'write');
  }

  res.json({ ok: true, batchId, count: tokens.size, name, base_url: base });
}));

app.get('/api/admin/batches', requireAdmin, ah(async (req, res) => {
  const rs = await db.execute(`SELECT b.*,
      (SELECT COUNT(*) FROM tokens t WHERE t.batch_id = b.id AND t.scanned_at IS NOT NULL) AS scanned,
      (SELECT COUNT(*) FROM tokens t WHERE t.batch_id = b.id AND t.boleto IS NOT NULL) AS claimed
    FROM batches b ORDER BY b.id DESC`);
  res.json({ batches: rs.rows.map((b) => ({ ...b, id: Number(b.id), count: Number(b.count) })) });
}));

app.get('/api/admin/batches/:id/pdf', requireAdmin, ah(async (req, res) => {
  const rs = await db.execute({ sql: 'SELECT * FROM batches WHERE id = ?', args: [Number(req.params.id)] });
  const batch = rs.rows[0];
  if (!batch) return res.status(404).json({ error: 'Lote no encontrado' });
  const tokensRs = await db.execute({
    sql: 'SELECT token FROM tokens WHERE batch_id = ? ORDER BY rowid',
    args: [Number(batch.id)],
  });
  const bytes = await buildQrBatchPdf({
    batch: { ...batch, id: Number(batch.id), count: Number(batch.count) },
    tokens: tokensRs.rows,
    baseUrl: batch.base_url,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="qr-lote-${batch.id}.pdf"`);
  res.send(Buffer.from(bytes));
}));

app.get('/api/admin/batches/:id/tokens', requireAdmin, ah(async (req, res) => {
  const rs = await db.execute({
    sql: `SELECT token, scanned_at, scan_count, boleto, claimed_at
          FROM tokens WHERE batch_id = ? ORDER BY rowid LIMIT 2000`,
    args: [Number(req.params.id)],
  });
  res.json({
    tokens: rs.rows.map((t) => ({
      ...t,
      scan_count: Number(t.scan_count),
      boleto: t.boleto != null ? Number(t.boleto) : null,
    })),
  });
}));

/* ---------------- Static ---------------- */

app.use(express.static(path.join(__dirname, 'public')));

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'No encontrado' });
  res.status(404).sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Error interno del servidor' });
});

init()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Servidor retro escuchando en http://localhost:${PORT}`);
    });
  })
  .catch((e) => {
    console.error('No se pudo iniciar la base de datos:', e);
    process.exit(1);
  });
