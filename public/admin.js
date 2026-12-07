'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function pad5(n) { return '#' + String(n).padStart(5, '0'); }
function show(id) { $(id).classList.remove('hidden'); }
function hide(id) { $(id).classList.add('hidden'); }

let IS_WINNER_MODE = false;

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (res.status === 401 && !path.endsWith('/login')) {
    showLogin();
    throw new Error('Sesion expirada');
  }
  return res.json();
}

function showLogin() {
  show('win-login');
  hide('panel');
}

function showPanel() {
  hide('win-login');
  show('panel');
  loadOverview();
  loadBatches();
}

/* ---------------- Login ---------------- */

$('btn-login').addEventListener('click', login);
$('login-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });

async function login() {
  $('login-error').textContent = '';
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('login-pass').value }),
    });
    const data = await res.json();
    if (!res.ok) {
      $('login-error').textContent = '✗ ' + (data.error || 'Acceso denegado');
      return;
    }
    $('login-pass').value = '';
    showPanel();
  } catch (e) {
    $('login-error').textContent = '✗ Error de conexion';
  }
}

$('btn-logout').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' });
  showLogin();
});

/* ---------------- Overview ---------------- */

async function loadOverview() {
  const data = await api('/api/admin/overview');
  const c = data.counts;
  $('stats-row').innerHTML =
    `<td>${c.tokens}</td><td>${c.scanned}</td><td>${c.claimed}</td><td>${c.batches}</td><td>${data.visitors}</td>`;

  $('cfg-total').value = data.totalBoletos;

  const d = data.draw || {};
  IS_WINNER_MODE = d.winner_number != null;
  $('cfg-mode').value = data.drawMode || 'date';
  $('cfg-date').value = d.draw_date ? d.draw_date.slice(0, 16) : '';
  $('cfg-target').value = data.drawTarget || '';
  $('cfg-armed').checked = Boolean(d.armed);
  toggleModeBoxes();

  let estado = 'Sin sorteo configurado';
  if (IS_WINNER_MODE) {
    estado = `🏆 GANADOR: boleto ${pad5(d.winner_number)} (${d.drawn_at || ''})`;
  } else if (d.armed) {
    estado = data.drawMode === 'target'
      ? `Armado · sorteo automatico al llegar a ${data.drawTarget} canjes`
      : `Armado · se sorteara el ${d.draw_date}`;
  } else if (data.drawMode === 'target') {
    estado = `Meta de ${data.drawTarget} canjes (SIN armar)`;
  } else if (d.draw_date) {
    estado = `Fecha definida (${d.draw_date}) SIN armar`;
  }
  $('draw-status').textContent = estado;
  $('draw-counter').textContent = `QRs canjeados hasta ahora: ${data.claimedCount}`;
  $('v-mode-note').textContent = IS_WINNER_MODE
    ? 'Modo ganador activo: el PDF que subas se validara contra el numero ganador.'
    : 'Verificacion general: se comprueba firma digital y registro (aun no hay ganador).';

  const claimsBody = $('claims-body');
  claimsBody.innerHTML = '';
  if (!data.recentClaims.length) {
    claimsBody.innerHTML = '<tr><td colspan="4">Todavia no hay boletos canjeados</td></tr>';
  } else {
    for (const r of data.recentClaims) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td class="mono">${esc(r.token)}</td><td><b>${pad5(r.boleto)}</b></td><td>${esc(r.scanned_at || '-')}</td><td>${esc(r.claimed_at || '-')}</td>`;
      claimsBody.appendChild(tr);
    }
  }
}

function toggleModeBoxes() {
  if ($('cfg-mode').value === 'target') { hide('box-date'); show('box-target'); }
  else { show('box-date'); hide('box-target'); }
}

$('cfg-mode').addEventListener('change', toggleModeBoxes);

/* ---------------- Config boletos ---------------- */

$('btn-save-total').addEventListener('click', async () => {
  const data = await api('/api/admin/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ total_boletos: Number($('cfg-total').value) }),
  });
  $('total-msg').innerHTML = '<span class="status-ok">✓ Guardado: ' + data.totalBoletos + ' boletos</span>';
  loadOverview();
});

/* ---------------- Sorteo ---------------- */

$('btn-save-draw').addEventListener('click', async () => {
  const dateVal = $('cfg-mode').value === 'date' ? ($('cfg-date').value || null) : null;
  const body = {
    draw_date: dateVal,
    armed: $('cfg-armed').checked,
    draw_mode: $('cfg-mode').value,
    draw_target: Number($('cfg-target').value) || 0,
  };
  const data = await api('/api/admin/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (data.draw && data.draw.winner_number != null) {
    $('draw-msg').innerHTML = '<span class="status-ok">✓ La condicion ya se cumplio y el sorteo se ejecuto. Ganador: ' + pad5(data.draw.winner_number) + '</span>';
  } else {
    $('draw-msg').innerHTML = '<span class="status-ok">✓ Ajustes de sorteo guardados</span>';
  }
  loadOverview();
});

$('btn-draw-now').addEventListener('click', async () => {
  if (!confirm('¿Sortear al ganador AHORA? El ganador saldra SOLO entre los boletos ya canjeados.')) return;
  if (!confirm('Doble confirmacion: esta accion anunciara al ganador en toda la pagina publica. ¿Continuar?')) return;
  try {
    const data = await api('/api/admin/draw-now', { method: 'POST' });
    $('draw-msg').innerHTML = '<span class="status-ok">🎲 Ganador: ' + pad5(data.winner) + '</span>';
  } catch (e) {
    $('draw-msg').innerHTML = '<span class="status-bad">✗ ' + esc(e.message) + '</span>';
  }
  loadOverview();
});

$('btn-reset-draw').addEventListener('click', async () => {
  if (!confirm('¿Reiniciar el sorteo? Se borrara el ganador actual.')) return;
  if (!confirm('Doble confirmacion: ¿seguro que deseas reiniciar el sorteo?')) return;
  await api('/api/admin/reset-draw', { method: 'POST' });
  $('draw-msg').textContent = 'Sorteo reiniciado';
  loadOverview();
});

/* ---------------- Generar QR ---------------- */

$('gen-base').value = window.location.origin;

async function loadBatches() {
  const data = await api('/api/admin/batches');
  const body = $('batches-body');
  body.innerHTML = '';
  if (!data.batches.length) {
    body.innerHTML = '<tr><td colspan="7">Sin lotes todavia</td></tr>';
    return;
  }
  for (const b of data.batches) {
    const tr = document.createElement('tr');
    tr.innerHTML =
      `<td>${b.id}</td><td>${esc(b.name)}</td><td class="mono">${b.count}</td>` +
      `<td>${b.scanned}</td><td>${b.claimed}</td><td>${esc(b.created_at)}</td>` +
      `<td>
         <a class="btn small green btn-link" href="/api/admin/batches/${b.id}/pdf">⬇ PDF 16/hoja</a>
         <button class="btn small" data-tokens="${b.id}">Ver tokens</button>
       </td>`;
    body.appendChild(tr);
  }
  body.querySelectorAll('button[data-tokens]').forEach((btn) => {
    btn.addEventListener('click', () => viewTokens(btn.dataset.tokens));
  });
}

async function viewTokens(batchId) {
  const data = await api(`/api/admin/batches/${batchId}/tokens`);
  const list = data.tokens.map((t) =>
    `${t.token} · ${t.boleto != null ? 'boleto ' + t.boleto : 'sin canjear'} · escaneos: ${t.scan_count}`
  ).join('\n');
  alert(`Tokens del lote ${batchId}:\n\n${list}`);
}

$('btn-generate').addEventListener('click', async () => {
  $('gen-msg').textContent = 'Generando...';
  try {
    const data = await api('/api/admin/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: $('gen-name').value || undefined,
        count: Number($('gen-count').value),
        base_url: $('gen-base').value || undefined,
      }),
    });
    $('gen-msg').innerHTML =
      `<span class="status-ok">✓ Lote #${data.batchId} creado con ${data.count} QR (base: ${esc(data.base_url)}). Descarga el PDF en la tabla.</span>`;
    loadBatches();
    loadOverview();
  } catch (e) {
    $('gen-msg').innerHTML = '<span class="status-bad">✗ ' + esc(e.message || 'Error al generar') + '</span>';
  }
});

/* ---------------- Verificador ---------------- */

$('btn-verificar').addEventListener('click', async () => {
  const res = await fetch('/api/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: $('v-token').value,
      boleto: Number($('v-boleto').value),
      code: $('v-codigo').value,
    }),
  });
  const data = await res.json();
  renderVerify($('v-result'), data);
});

function renderVerify(el, data) {
  if (data.valid) {
    el.innerHTML = '<span class="status-ok">✓ Boleto AUTENTICO y registrado en la base de datos</span>';
  } else if (data.sigOk && !data.dbOk) {
    el.innerHTML = '<span class="status-bad">✗ La firma es valida pero el boleto NO esta registrado: sospechoso</span>';
  } else {
    el.innerHTML = '<span class="status-bad">✗ FALSA: firma o registro invalido</span>';
  }
}

async function fileToB64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

$('v-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const el = $('v-pdf-result');
  el.textContent = 'Analizando PDF...';
  const pdfBase64 = await fileToB64(file);
  const path = IS_WINNER_MODE ? '/api/winner/claim' : '/api/admin/verify-pdf';
  const data = await api(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pdfBase64 }),
  });
  if (IS_WINNER_MODE) {
    el.innerHTML = data.valid
      ? '<span class="status-ok">✓ BOLETO GANADOR VERIFICADO: ' + esc(data.token) + ' · boleto #' + esc(data.boleto) + '</span>'
      : '<span class="status-bad">✗ ' + esc(data.reason || 'Boleto no valido') + '</span>';
  } else {
    el.innerHTML = data.sigOk && data.dbOk
      ? '<span class="status-ok">✓ PDF autentico: token ' + esc(data.token) + ' · boleto #' + esc(data.boleto) + ' registrado</span>'
      : '<span class="status-bad">✗ ' + esc(data.reason || 'PDF con firma o registro invalido') + '</span>';
  }
  e.target.value = '';
});

let vCamStream = null;
let vCamLoop = null;

$('btn-v-camara').addEventListener('click', async () => {
  const msg = $('v-cam-msg');
  try {
    if (!('BarcodeDetector' in window)) throw new Error('Tu navegador no soporta escaneo directo.');
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    vCamStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const video = $('v-video');
    video.srcObject = vCamStream;
    show('v-cam');
    msg.textContent = 'Apunta al QR del boleto impreso o del PDF.';
    vCamLoop = setInterval(async () => {
      try {
        const codes = await detector.detect(video);
        if (codes && codes.length) {
          const raw = codes[0].rawValue || '';
          const match = raw.match(/[?&]token=([^&\s]+)/i);
          const token = (match ? decodeURIComponent(match[1]) : raw).trim().toUpperCase();
          $('v-token').value = token;
          stopVCam();
          msg.textContent = 'Token capturado: ' + token;
        }
      } catch (e) { /* sigue */ }
    }, 400);
  } catch (e) {
    msg.textContent = e.message;
    show('v-cam');
  }
});

function stopVCam() {
  if (vCamLoop) { clearInterval(vCamLoop); vCamLoop = null; }
  if (vCamStream) { vCamStream.getTracks().forEach((t) => t.stop()); vCamStream = null; }
  hide('v-cam');
}

/* ---------------- Zona de peligro ---------------- */

async function dangerAction(path, confirmMsgs, okMsg) {
  for (const m of confirmMsgs) {
    if (!confirm(m)) return;
  }
  try {
    const data = await api(path, { method: 'POST' });
    $('danger-msg').innerHTML = '<span class="status-ok">✓ ' + okMsg(data) + '</span>';
    loadOverview();
    loadBatches();
  } catch (e) {
    $('danger-msg').innerHTML = '<span class="status-bad">✗ ' + esc(e.message) + '</span>';
  }
}

$('btn-del-unclaimed').addEventListener('click', () => dangerAction(
  '/api/admin/danger/delete-unclaimed',
  ['⚠ Vas a ELIMINAR todos los QR generados que aun NO han sido canjeados. Los boletos reclamados se conservan. ¿Continuar?',
   '⚠ DOBLE CONFIRMACION: esta accion es IRREVERSIBLE. Los QR eliminados impresos en productos dejarian de funcionar. ¿Confirmas?'],
  (d) => `Eliminados ${d.deleted} QR sin canjear.`
));

$('btn-reset-claims').addEventListener('click', () => dangerAction(
  '/api/admin/danger/reset-claims',
  ['⚠ Vas a RESTABLECER el registro de QRs canjeados: todos los boletos volveran a estar disponibles y los tokens quedaran sin dueño. ¿Continuar?',
   '⚠ DOBLE CONFIRMACION: esta accion es IRREVERSIBLE. Los boletos PDF ya descargados dejaran de coincidir con el registro. ¿Confirmas?'],
  (d) => `Registro restablecido: ${d.updated} tokens volvieron a estar disponibles.`
));

$('btn-del-batches').addEventListener('click', () => dangerAction(
  '/api/admin/danger/delete-batches',
  ['⚠ Vas a ELIMINAR TODOS los lotes de QR generados y TODOS los tokens (incluidos los canjeados). ¿Continuar?',
   '⚠ DOBLE CONFIRMACION: esta accion es IRREVERSIBLE y borra todo el registro de canjes. ¿Confirmas?'],
  (d) => `Eliminados ${d.deleted} lotes y todos sus QR.`
));

$('btn-full-reset').addEventListener('click', () => dangerAction(
  '/api/admin/danger/full-reset',
  ['⚠ RESTABLECIMIENTO TOTAL: ejecuta las 3 acciones (eliminar QRs generados, restablecer canjes y eliminar lotes) para registrar datos nuevos. ¿Continuar?',
   '⚠ DOBLE CONFIRMACION FINAL: se borraran TODOS los QR, lotes y canjes. La pagina quedara lista para una promocion nueva. ¿Confirmas?'],
  () => 'Sistema restablecido por completo: listo para registrar datos nuevos.'
));

/* ---------------- Init ---------------- */

(async function init() {
  try {
    const data = await api('/api/admin/session');
    if (data.authed) showPanel();
    else showLogin();
  } catch (e) {
    showLogin();
  }
})();
