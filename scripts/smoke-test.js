'use strict';

const BASE = 'http://localhost:' + (process.env.PORT || 3000);
let cookie = '';

async function req(method, path, body, raw) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  if (raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), ct: res.headers.get('content-type') };
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = text; }
  return { status: res.status, json };
}

function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' - ' + name + (extra ? ' :: ' + extra : ''));
  if (!cond) process.exitCode = 1;
}

(async () => {
  let r = await req('GET', '/api/state');
  check('GET /api/state', r.status === 200 && typeof r.json.visitors === 'number');

  r = await req('POST', '/api/admin/login', { password: '0000' });
  check('login con contrasena incorrecta rechazado', r.status === 401);

  r = await req('POST', '/api/admin/login', { password: '1962' });
  check('login con 1962', r.status === 200 && !!cookie);

  r = await req('POST', '/api/admin/config', { total_boletos: 50 });
  check('config total boletos = 50', r.json.totalBoletos === 50);

  r = await req('POST', '/api/admin/generate', { name: 'Lote Test', count: 5, base_url: 'http://localhost:3000' });
  check('generar lote de 5 QR', r.json.ok && r.json.count === 5, 'batchId=' + r.json.batchId);
  const batchId = r.json.batchId;

  r = await req('GET', `/api/admin/batches/${batchId}/tokens`);
  check('listar tokens del lote', r.json.tokens.length === 5);
  const token = r.json.tokens[0].token;

  r = await req('GET', `/api/admin/batches/${batchId}/pdf`, null, true);
  check('PDF del lote es PDF', r.status === 200 && r.buf.slice(0, 4).toString() === '%PDF', r.buf.length + ' bytes');

  r = await req('POST', '/api/validate', { token: 'PROMO-NOPE-NOPE-NOPE' });
  check('token inexistente rechazado', r.json.valid === false);

  r = await req('POST', '/api/validate', { token });
  check('token valido', r.json.valid === true && r.json.status === 'available');

  r = await req('POST', '/api/claim', { token, number: 7 });
  check('reclamar boleto 7', r.json.ok && r.json.boleto === 7);
  const code = r.json.code;

  r = await req('POST', '/api/claim', { token, number: 8 });
  check('reclamar dos veces rechazado', r.status === 409);

  r = await req('GET', '/api/boletos?q=7');
  check('buscador: boleto 7 aparece y esta ocupado',
    r.json.boletos.some((b) => b.n === 7 && b.status === 'occupied'));

  r = await req('GET', '/api/boletos?q=07');
  check('buscador exacto: solo boleto 7', r.json.boletos.length === 1 && r.json.boletos[0].n === 7);

  r = await req('GET', '/api/boletos');
  check('grid: disponibles + ocupados', r.json.available === 49 && r.json.occupied === 1);

  r = await req('GET', `/api/ticket/${encodeURIComponent(token)}`, null, true);
  check('PDF del boleto es PDF', r.status === 200 && r.buf.slice(0, 4).toString() === '%PDF', r.buf.length + ' bytes');
  const pdfB64 = r.buf.toString('base64');

  r = await req('POST', '/api/verify', { token, boleto: 7, code });
  check('verificacion de firma OK', r.json.valid === true);

  r = await req('POST', '/api/verify', { token, boleto: 8, code });
  check('verificacion con boleto incorrecto falla', r.json.valid === false);

  r = await req('POST', '/api/admin/draw-now');
  check('sortear ahora', r.json.ok && r.json.winner >= 1 && r.json.winner <= 50, 'ganador=' + r.json.winner);
  const winner = r.json.winner;

  r = await req('GET', '/api/state');
  check('modo ganador activo en pagina publica', r.json.winnerMode === true && r.json.winnerNumber === winner);

  r = await req('POST', '/api/winner/claim', { pdfBase64: pdfB64 });
  check('boleto del ganador verificado', r.json.valid === true, r.json.reason);

  r = await req('POST', '/api/admin/reset-draw');
  check('reiniciar sorteo', r.json.ok && r.json.draw.winner_number === null);

  r = await req('GET', '/api/admin/overview');
  check('overview admin', r.json.counts.tokens === 5 && r.json.counts.claimed === 1);

  r = await req('GET', '/', null, true);
  check('index.html servido', r.status === 200 && r.ct.includes('text/html'));

  r = await req('GET', '/admin', null, true);
  check('panel admin servido', r.status === 200 && r.ct.includes('text/html'));

  console.log('\nPruebas terminadas.');
})().catch((e) => { console.error('ERROR:', e); process.exit(1); });
