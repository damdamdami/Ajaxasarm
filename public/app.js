'use strict';

const $ = (id) => document.getElementById(id);

let TOKEN = null;
let MI_BOLETO = null;
let SELECTED = null;

/* ---------------- Estado / modo ganador ---------------- */

async function fetchState(countVisit) {
  const res = await fetch('/api/state', {
    headers: countVisit ? {} : { 'x-no-count': '1' },
  });
  return res.json();
}

async function init() {
  const state = await fetchState(true);
  renderCounter(state.visitors);
  if (state.winnerMode) {
    enterWinnerMode(state);
  } else {
    startNormalFlow();
    setInterval(async () => {
      const s = await fetchState(false);
      if (s.winnerMode) window.location.reload();
    }, 25000);
  }
}

function renderCounter(n) {
  $('visitors').textContent = String(n || 0).padStart(6, '0');
}

function enterWinnerMode(state) {
  $('section-normal').classList.add('hidden');
  $('win-verificar').classList.add('hidden');
  $('gear-link').classList.add('hidden');
  $('section-winner').classList.remove('hidden');
  $('winner-number').textContent = '#' + String(state.winnerNumber).padStart(5, '0');

  $('winner-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const b64 = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
    $('winner-result').textContent = 'Validando boleto...';
    const res = await fetch('/api/winner/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pdfBase64: b64 }),
    });
    const data = await res.json();
    const el = $('winner-result');
    if (data.valid) {
      el.innerHTML = '<span class="status-ok">✓ BOLETO GANADOR VERIFICADO. ¡FELICIDADES! Token ' + data.token + '</span>';
    } else {
      el.innerHTML = '<span class="status-bad">✗ ' + (data.reason || data.error || 'Boleto no valido') + '</span>';
    }
  });
}

/* ---------------- Flujo normal ---------------- */

function startNormalFlow() {
  $('btn-canjear').addEventListener('click', openModal);
  $('m-cerrar').addEventListener('click', closeModal);
  $('m-validar').addEventListener('click', () => validateToken($('m-token').value));
  $('m-token').addEventListener('keydown', (e) => { if (e.key === 'Enter') validateToken($('m-token').value); });
  $('btn-verificar').addEventListener('click', verifyBoleto);

  let searchTimer = null;
  $('search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadBoletos($('search').value), 250);
  });

  $('c-si').addEventListener('click', confirmSi);
  $('c-no').addEventListener('click', () => $('modal-confirm').classList.add('hidden'));

  const urlToken = new URLSearchParams(window.location.search).get('token');
  if (urlToken) {
    openModal();
    $('m-token').value = urlToken;
    validateToken(urlToken);
  }
}

/* ---------------- Modal canjear ---------------- */

function openModal() {
  $('modal').classList.remove('hidden');
  $('m-error').textContent = '';
  $('m-token').focus();
}

function closeModal() {
  $('modal').classList.add('hidden');
  stopCamera();
}

let camStream = null;
let camDetector = null;
let camLoop = null;

async function startCamera() {
  const msg = $('m-cam-msg');
  try {
    if (!('BarcodeDetector' in window)) throw new Error('Tu navegador no soporta escaneo directo. Escribe el token manualmente.');
    camDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const video = $('m-video');
    video.srcObject = camStream;
    $('m-cam').classList.remove('hidden');
    msg.textContent = 'Apunta la camara al codigo QR...';
    camLoop = setInterval(async () => {
      try {
        const codes = await camDetector.detect(video);
        if (codes && codes.length) {
          const raw = codes[0].rawValue || '';
          const match = raw.match(/[?&]token=([^&\s]+)/i);
          const token = match ? decodeURIComponent(match[1]) : raw;
          stopCamera();
          $('m-token').value = token;
          validateToken(token);
        }
      } catch (e) { /* sigue intentando */ }
    }, 400);
  } catch (e) {
    msg.textContent = e.message || 'No se pudo acceder a la camara.';
    if (!$('m-cam').classList.contains('hidden')) $('m-cam').classList.add('hidden');
  }
}

function stopCamera() {
  if (camLoop) { clearInterval(camLoop); camLoop = null; }
  if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; }
  $('m-cam').classList.add('hidden');
}

$('m-camara').addEventListener('click', startCamera);

/* ---------------- Validar token ---------------- */

async function validateToken(raw) {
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
  TOKEN = data.token;
  MI_BOLETO = data.boleto;
  closeModal();
  $('win-token').classList.remove('hidden');
  $('token-display').textContent = TOKEN;
  if (data.status === 'claimed') {
    $('token-status').innerHTML = '<span class="status-ok">✓ QR valido. Este token ya reclamo el boleto #' + data.boleto + '.</span>';
    showDownload(TOKEN, data.boleto);
  } else {
    $('token-status').innerHTML = '<span class="status-ok">✓ QR valido y registrado. Ahora elige tu numero de boleto.</span>';
    $('win-boletos').classList.remove('hidden');
    $('win-descarga').classList.add('hidden');
    loadBoletos('');
    $('win-boletos').scrollIntoView({ behavior: 'smooth' });
  }
}

/* ---------------- Boletos ---------------- */

async function loadBoletos(q) {
  const res = await fetch('/api/boletos?q=' + encodeURIComponent(q || ''));
  const data = await res.json();
  const grid = $('grid-boletos');
  grid.innerHTML = '';
  for (const b of data.boletos) {
    const div = document.createElement('div');
    div.className = 'bol ' + b.status;
    div.textContent = b.n;
    if (MI_BOLETO === b.n) div.textContent = b.n + ' ✓';
    if (b.status === 'available') {
      div.addEventListener('click', (ev) => selectBoleto(b.n, ev));
    } else {
      div.title = 'Ocupado';
    }
    grid.appendChild(div);
  }
  $('boletos-resumen').textContent =
    'Total: ' + data.total + ' · Disponibles: ' + data.available + ' · Ocupados: ' + data.occupied +
    (q ? ' · Resultados de la busqueda "' + q + '": ' + data.boletos.length : '');
}

function selectBoleto(n, ev) {
  SELECTED = n;
  document.querySelectorAll('.bol.selected').forEach((el) => el.classList.remove('selected'));
  if (ev && ev.target) ev.target.classList.add('selected');
  $('confirm-num').textContent = '#' + String(n).padStart(5, '0');
  $('modal-confirm').classList.remove('hidden');
}

async function confirmSi() {
  $('modal-confirm').classList.add('hidden');
  const res = await fetch('/api/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: TOKEN, number: SELECTED }),
  });
  const data = await res.json();
  if (!res.ok) {
    alert('✗ ' + (data.error || 'No se pudo reclamar el boleto'));
    loadBoletos($('search').value);
    return;
  }
  MI_BOLETO = data.boleto;
  $('token-status').innerHTML = '<span class="status-ok">✓ Boleto #' + data.boleto + ' reclamado con exito.</span>';
  showDownload(TOKEN, data.boleto, data.code);
  loadBoletos($('search').value);
  $('win-descarga').scrollIntoView({ behavior: 'smooth' });
}

function showDownload(token, boleto, code) {
  $('win-descarga').classList.remove('hidden');
  $('mi-boleto').textContent = '#' + String(boleto).padStart(5, '0');
  if (code) $('mi-codigo').textContent = code;
  $('btn-descargar').href = '/api/ticket/' + encodeURIComponent(token);
}

/* ---------------- Verificador ---------------- */

async function verifyBoleto() {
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
  const el = $('v-result');
  if (data.valid) {
    el.innerHTML = '<span class="status-ok">✓ Boleto AUTENTICO y registrado en la base de datos</span>';
  } else if (data.sigOk && !data.dbOk) {
    el.innerHTML = '<span class="status-bad">✗ La firma es valida pero el boleto NO esta registrado: sospechoso</span>';
  } else {
    el.innerHTML = '<span class="status-bad">✗ FALSA: firma o registro invalido</span>';
  }
}

init();
