'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const EMAIL = 'magicventasss@gmail.com';
const themeParam = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

let SELECTED = null;
let CLAIM_TARGET = null;
let MULTI = [];

/* ---------------- helpers ---------------- */

function show(id) { $(id).classList.remove('hidden'); }
function hide(id) { $(id).classList.add('hidden'); }

function downloadLink(token, boleto) {
  const a = document.createElement('a');
  a.className = 'btn green btn-link';
  a.style.margin = '4px';
  a.href = `/api/ticket/${encodeURIComponent(token)}?theme=${themeParam}`;
  a.textContent = `⬇ Descargar boleto #${boleto}`;
  return a;
}

async function fetchState(countVisit) {
  const res = await fetch('/api/state', {
    headers: countVisit ? {} : { 'x-no-count': '1' },
  });
  return res.json();
}

/* ---------------- init ---------------- */

async function init() {
  const state = await fetchState(true);
  $('visitors').textContent = state.visitors;

  if (state.winnerMode) {
    enterWinnerMode(state);
  } else {
    startNormalFlow(state);
    setInterval(async () => {
      const s = await fetchState(false);
      if (s.winnerMode) window.location.reload();
    }, 25000);
  }
}

function enterWinnerMode(state) {
  hide('section-normal');
  hide('gear-link');
  show('section-winner');
  $('winner-number').textContent = '#' + String(state.winnerNumber).padStart(5, '0');
  const asunto = `Reclamo de boleto ganador #${state.winnerNumber}`;
  const cuerpo = `Hola, soy el ganador del boleto #${state.winnerNumber}. Adjunto mi boleto en PDF firmado digitalmente.`;
  $('gmail-link').href =
    `https://mail.google.com/mail/?view=cm&fs=1&to=${EMAIL}&su=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
  $('mailto-link').href = `mailto:${EMAIL}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
}

function startNormalFlow(state) {
  if (state.drawMode === 'target' && state.drawTarget > 0) {
    show('progress-box');
    renderProgress(state.claimedCount, state.drawTarget);
  }

  $('btn-canjear').addEventListener('click', openModal);
  $('m-cerrar').addEventListener('click', closeModal);
  $('m-validar').addEventListener('click', () => validateSingle($('m-token').value));
  $('m-token').addEventListener('keydown', (e) => { if (e.key === 'Enter') validateSingle($('m-token').value); });
  $('m-camara').addEventListener('click', startCamera);
  $('m-listo').addEventListener('click', finishMultiScan);
  $('g-cerrar').addEventListener('click', () => hide('modal-grid'));
  $('c-si').addEventListener('click', confirmSi);
  $('c-no').addEventListener('click', () => hide('modal-confirm'));

  let searchTimer = null;
  $('search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadBoletos($('search').value), 250);
  });

  const params = new URLSearchParams(window.location.search);
  const urlToken = params.get('token');
  if (urlToken) {
    const wantsBoletoView = params.get('view') === 'boleto';
    openModal();
    $('m-token').value = urlToken;
    validateSingle(urlToken, { boletoView: wantsBoletoView });
  }
}

function renderProgress(claimed, target) {
  $('progress-text').textContent = `QRs canjeados: ${claimed} · Meta para el sorteo: ${target}`;
  $('progress-fill').style.width = Math.min(100, (claimed / target) * 100) + '%';
}

/* ---------------- modal canjear ---------------- */

function openModal() {
  show('modal');
  $('m-error').textContent = '';
  $('m-token').focus();
}

function closeModal() {
  hide('modal');
  stopCamera();
}

let camStream = null;
let camDetector = null;
let camLoop = null;
let camTokens = new Set();

async function startCamera() {
  const msg = $('m-cam-msg');
  try {
    if (!('BarcodeDetector' in window)) throw new Error('Tu navegador no soporta escaneo directo. Escribe el token manualmente.');
    camDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const video = $('m-video');
    video.srcObject = camStream;
    show('m-cam');
    camTokens = new Set();
    msg.textContent = 'Apunta la camara: puedo detectar hasta 10 QR diferentes a la vez.';
    camLoop = setInterval(async () => {
      try {
        const codes = await camDetector.detect(video);
        for (const c of codes || []) {
          const raw = c.rawValue || '';
          const match = raw.match(/[?&]token=([^&\s]+)/i);
          const token = (match ? decodeURIComponent(match[1]) : raw).trim().toUpperCase();
          if (token && camTokens.size < 10) camTokens.add(token);
        }
        if (camTokens.size) {
          msg.textContent = `Detectados ${camTokens.size} QR(s). Puedes agregar mas o pulsar "Listo".`;
          $('m-chips').innerHTML = [...camTokens].map((t) => `<span class="chip ok mono">${esc(t)}</span>`).join('');
        }
      } catch (e) { /* sigue intentando */ }
    }, 500);
  } catch (e) {
    msg.textContent = e.message || 'No se pudo acceder a la camara.';
    show('m-cam');
  }
}

function stopCamera() {
  if (camLoop) { clearInterval(camLoop); camLoop = null; }
  if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; }
  hide('m-cam');
}

async function finishMultiScan() {
  const tokens = [...camTokens];
  stopCamera();
  if (!tokens.length) {
    $('m-error').textContent = 'No se detecto ningun QR. Intenta de nuevo o escribe el token.';
    return;
  }
  closeModal();
  const results = await Promise.all(tokens.map(async (token) => {
    try {
      const res = await fetch('/api/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      return data.valid ? data : { token, valid: false };
    } catch (e) {
      return { token, valid: false };
    }
  }));
  MULTI = results.filter((r) => r.valid);
  const invalid = results.length - MULTI.length;
  if (!results.some((r) => r.valid)) {
    openModal();
    $('m-error').textContent = '✗ Ninguno de los QR escaneados es valido.';
    return;
  }
  renderMulti(invalid);
}

function renderMulti(invalid) {
  hide('win-descarga');
  hide('win-token');
  show('win-multi');
  const disponibles = MULTI.filter((r) => r.status === 'available').length;
  $('multi-msg').innerHTML = `🎉 ¡Felicidades! Puedes obtener hasta <b>${disponibles}</b> boleto(s).` +
    (invalid ? `<br><span class="small">${invalid} QR(s) ya canjeados o no validos.</span>` : '');
  renderMultiList();
  $('win-multi').scrollIntoView({ behavior: 'smooth' });
}

function renderMultiList() {
  const list = $('multi-list');
  list.innerHTML = '';
  let quedan = 0;
  for (const r of MULTI) {
    const card = document.createElement('div');
    card.className = 'multi-card';
    const left = document.createElement('div');
    left.innerHTML = `<span class="mono small">${esc(r.token)}</span>`;
    const right = document.createElement('div');
    if (r.status === 'available') {
      quedan++;
      const b = document.createElement('button');
      b.className = 'btn purple small';
      b.textContent = 'Elegir boleto';
      b.addEventListener('click', () => openGrid(r.token, (boleto) => {
        r.status = 'claimed';
        r.boleto = boleto;
        renderMultiList();
        renderMultiHeader();
      }));
      right.appendChild(b);
    } else {
      right.appendChild(downloadLink(r.token, r.boleto));
    }
    card.appendChild(left);
    card.appendChild(right);
    list.appendChild(card);
  }
  renderMultiHeader();
}

function renderMultiHeader() {
  const disponibles = MULTI.filter((r) => r.status === 'available').length;
  $('multi-msg').innerHTML = `🎉 ¡Felicidades! Puedes obtener hasta <b>${disponibles}</b> boleto(s).`;
}

/* ---------------- validacion individual ---------------- */

async function validateSingle(raw, opts = {}) {
  const token = String(raw || '').trim().toUpperCase();
  const res = await fetch('/api/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  const data = await res.json();
  if (!data.valid) {
    $('m-error').textContent = '✗ ' + (data.error || 'QR no valido');
    return;
  }
  closeModal();
  show('win-token');
  $('token-display').textContent = data.token;

  if (data.status === 'claimed' || opts.boletoView) {
    $('token-status').innerHTML = '<span class="status-ok">✓ Boleto verificado y autentico.</span>';
    showBoletoView(data.token, data.boleto);
    return;
  }
  $('token-status').innerHTML = '<span class="status-ok">✓ QR valido. Ahora elige tu numero de boleto.</span>';
  hide('win-multi');
  openGrid(data.token, (boleto, code) => {
    show('win-descarga');
    $('mi-boleto').textContent = '#' + String(boleto).padStart(5, '0');
    $('mi-codigo').textContent = code;
    const box = $('descargas');
    box.innerHTML = '';
    box.appendChild(downloadLink(data.token, boleto));
    $('win-descarga').scrollIntoView({ behavior: 'smooth' });
  });
}

function showBoletoView(token, boleto) {
  hide('win-multi');
  hide('win-descarga');
  show('win-boleto');
  $('boleto-view-num').textContent = '#' + String(boleto).padStart(5, '0');
  $('boleto-qr').src = `/api/qr/${encodeURIComponent(token)}.png`;
  $('boleto-descargar').href = `/api/ticket/${encodeURIComponent(token)}?theme=${themeParam}`;
  $('win-boleto').scrollIntoView({ behavior: 'smooth' });
}

/* ---------------- grid y reclamo ---------------- */

async function loadBoletos(q) {
  const res = await fetch('/api/boletos?q=' + encodeURIComponent(q || ''));
  const data = await res.json();
  const grid = $('grid-boletos');
  grid.innerHTML = '';
  for (const b of data.boletos) {
    const div = document.createElement('div');
    div.className = 'bol ' + b.status;
    div.textContent = b.n;
    if (b.status === 'available') {
      div.addEventListener('click', (ev) => selectBoleto(b.n, ev));
    }
    grid.appendChild(div);
  }
  $('boletos-resumen').textContent =
    `Total: ${data.total} · Disponibles: ${data.available} · Ocupados: ${data.occupied}` +
    (q ? ` · Resultado de "${q}": ${data.boletos.length}` : '');
}

function openGrid(token, onClaimed) {
  CLAIM_TARGET = { token, onClaimed };
  SELECTED = null;
  $('search').value = '';
  show('modal-grid');
  loadBoletos('');
}

function selectBoleto(n, ev) {
  SELECTED = n;
  document.querySelectorAll('.bol.selected').forEach((el) => el.classList.remove('selected'));
  if (ev && ev.target) ev.target.classList.add('selected');
  $('confirm-num').textContent = '#' + String(n).padStart(5, '0');
  show('modal-confirm');
}

async function confirmSi() {
  hide('modal-confirm');
  hide('modal-grid');
  const { token, onClaimed } = CLAIM_TARGET;
  const res = await fetch('/api/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, number: SELECTED }),
  });
  const data = await res.json();
  if (!res.ok) {
    alert('✗ ' + (data.error || 'No se pudo reclamar el boleto'));
    loadBoletos($('search').value);
    return;
  }
  if (onClaimed) onClaimed(data.boleto, data.code);
  refreshProgress();
}

async function refreshProgress() {
  const s = await fetchState(false);
  if (s.winnerMode) { window.location.reload(); return; }
  if (s.drawMode === 'target' && s.drawTarget > 0) renderProgress(s.claimedCount, s.drawTarget);
}

init();
