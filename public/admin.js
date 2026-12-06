'use strict';

const $ = (id) => document.getElementById(id);

function pad5(n) { return '#' + String(n).padStart(5, '0'); }

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (res.status === 401 && !path.endsWith('/login')) {
    showLogin();
    throw new Error('Sesion expirada');
  }
  return res.json();
}

function showLogin() {
  $('win-login').classList.remove('hidden');
  $('panel').classList.add('hidden');
}

function showPanel() {
  $('win-login').classList.add('hidden');
  $('panel').classList.remove('hidden');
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
  $('cfg-date').value = d.draw_date ? d.draw_date.slice(0, 16) : '';
  $('cfg-armed').checked = Boolean(d.armed);

  let estado = 'Sin sorteo configurado';
  if (d.winner_number != null) {
    estado = `🏆 GANADOR: boleto ${pad5(d.winner_number)} (${d.drawn_at || ''})`;
  } else if (d.armed && d.draw_date) {
    estado = `Armado · se sorteara el ${d.draw_date}`;
  } else if (d.draw_date) {
    estado = `Fecha definida (${d.draw_date}) pero SIN armar`;
  }
  $('draw-status').textContent = estado;

  const claimsBody = $('claims-body');
  claimsBody.innerHTML = '';
  if (!data.recentClaims.length) {
    claimsBody.innerHTML = '<tr><td colspan="4">Todavia no hay boletos reclamados</td></tr>';
  } else {
    for (const r of data.recentClaims) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td class="mono">${r.token}</td><td><b>${pad5(r.boleto)}</b></td><td>${r.scanned_at || '-'}</td><td>${r.claimed_at || '-'}</td>`;
      claimsBody.appendChild(tr);
    }
  }
}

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
  const dateVal = $('cfg-date').value;
  const data = await api('/api/admin/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draw_date: dateVal || null, armed: $('cfg-armed').checked }),
  });
  if (data.draw && data.draw.winner_number != null) {
    $('draw-msg').innerHTML = '<span class="status-ok">✓ La fecha ya paso y el sorteo se ejecuto. Ganador: ' + pad5(data.draw.winner_number) + '</span>';
  } else {
    $('draw-msg').innerHTML = '<span class="status-ok">✓ Ajustes de sorteo guardados</span>';
  }
  loadOverview();
});

$('btn-draw-now').addEventListener('click', async () => {
  if (!confirm('¿Sortear al ganador AHORA? Toda la pagina publica cambiara al modo anuncio.')) return;
  const data = await api('/api/admin/draw-now', { method: 'POST' });
  $('draw-msg').innerHTML = '<span class="status-ok">🎲 Ganador: ' + pad5(data.winner) + '</span>';
  loadOverview();
});

$('btn-reset-draw').addEventListener('click', async () => {
  if (!confirm('¿Reiniciar el sorteo? Se borrara el ganador actual.')) return;
  await api('/api/admin/reset-draw', { method: 'POST' });
  $('draw-msg').textContent = 'Sorteo reiniciado';
  loadOverview();
});

/* ---------------- Generar QR ---------------- */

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
      `<td>${b.id}</td><td>${b.name}</td><td class="mono">${b.count}</td>` +
      `<td>${b.scanned}</td><td>${b.claimed}</td><td>${b.created_at}</td>` +
      `<td>
         <a class="btn btn-green" style="font-size:12px; padding:3px 8px; text-decoration:none;"
            href="/api/admin/batches/${b.id}/pdf">⬇ PDF de QR</a>
         <button class="btn" style="font-size:12px; padding:3px 8px;" data-tokens="${b.id}">Ver tokens</button>
       </td>`;
    body.appendChild(tr);
  }
  body.querySelectorAll('button[data-tokens]').forEach((btn) => {
    btn.addEventListener('click', () => viewTokens(btn.dataset.tokens, btn));
  });
}

async function viewTokens(batchId, btn) {
  const data = await api(`/api/admin/batches/${batchId}/tokens`);
  const list = data.tokens.map((t) =>
    `${t.token} · ${t.boleto != null ? 'boleto ' + t.boleto : 'sin reclamar'} · escaneos: ${t.scan_count}`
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
      `<span class="status-ok">✓ Lote #${data.batchId} creado con ${data.count} QR (base: ${data.base_url}). ` +
      `Descarga el PDF multipagina en la tabla de lotes.</span>`;
    loadBatches();
    loadOverview();
  } catch (e) {
    $('gen-msg').innerHTML = '<span class="status-bad">✗ ' + (e.message || 'Error al generar') + '</span>';
  }
});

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
