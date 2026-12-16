const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const api = async (url, opts = {}) => {
  const r = await fetch(url, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail || `Error ${r.status}`);
  return data;
};
const fmt = (ts) => new Date(ts * 1000).toLocaleString('es');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const TITLES = {
  monitor: 'Monitoreo en vivo',
  persons: 'Trabajadores de ALCASA',
  events: 'Registros',
  cameras: 'Cámaras',
  settings: 'Ajustes',
  requests: 'Bandeja de peticiones',
  audit: 'Auditoría y Conexiones'
};
let cameras = [];
let currentView = 'monitor';
let camSearchQuery = '';
let camFilterPriority = 'todas';

// ---------- Navegación ----------
$$('.nav-btn').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
function show(view) {
  if (typeof ROLES !== 'undefined' && ROLES[currentRole] && !ROLES[currentRole].allowedViews.includes(view)) {
    view = 'monitor';
  }
  currentView = view;
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  $('#view-title').textContent = TITLES[view] || 'Sentinel';
  if (view === 'persons') { loadPersons(); updateEnrollPreview(); } else { $('#enroll-img').removeAttribute('src'); }
  if (view === 'events') { loadAttendance(); loadEvents(); }
  if (view === 'cameras') renderCamList();
  if (view === 'settings') loadSettings();
  if (view === 'requests') loadPetitions();
  if (view === 'audit') loadAudit();
}

// ---------- Estadísticas ----------
async function loadStats() {
  try {
    const s = await api('/api/stats');
    $('#st-cams').textContent = s.cameras_online;
    $('#st-persons').textContent = s.persons;
    $('#st-events').textContent = s.events_24h;
    $('#st-unknown').textContent = s.unknown_24h;
    if ($('#st-reincident')) $('#st-reincident').textContent = s.reincidents_24h || 0;
  } catch {}
}

// ---------- Modos de Cuadrícula ----------
let gridMode = localStorage.getItem('sentinel_grid_mode') || '2x2';

function initGridControls() {
  $$('.grid-btn').forEach((b) => {
    b.addEventListener('click', () => setGridMode(b.dataset.grid));
  });
}

function setGridMode(mode) {
  gridMode = mode;
  localStorage.setItem('sentinel_grid_mode', mode);
  renderGrid();
}

// ---------- Cámaras ----------
let editingCamId = null;

const PRIORITY_LABELS = {
  recepcion: { text: 'Recepción', colorName: 'Recepción', class: 'recepcion', title: 'Recepción (Control Central Entrada / Salida)' },
  baja: { text: '🟢 Verde', colorName: 'Verde', class: 'baja', title: 'Identificación Verde' },
  media: { text: '🟡 Amarillo', colorName: 'Amarillo', class: 'media', title: 'Identificación Amarillo' },
  alta: { text: '🟠 Naranja', colorName: 'Naranja', class: 'alta', title: 'Identificación Naranja' },
  critica: { text: '🔴 Rojo', colorName: 'Rojo', class: 'critica', title: 'Identificación Rojo' },
};
function getPriorityBadge(p, loc = '') {
  const prio = (p || 'media').toLowerCase();
  const cfg = PRIORITY_LABELS[prio] || PRIORITY_LABELS.media;
  if (prio === 'recepcion') {
    return `<span class="badge-priority ${cfg.class}" title="${cfg.title}">Recepción</span>`;
  }
  const hasLoc = Boolean(loc && loc.trim());
  const label = hasLoc ? esc(loc.trim()) : cfg.colorName;
  const titleAttr = hasLoc ? `${cfg.colorName} · ${esc(loc.trim())}` : cfg.title;
  return `<span class="badge-priority ${cfg.class}" title="${titleAttr}">${label}</span>`;
}

async function loadCameras() {
  cameras = await api('/api/cameras');
  renderGrid();
  renderCamSelect();
  if (currentView === 'cameras' && editingCamId === null) renderCamList();
}

function renderGrid() {
  const grid = $('#cam-grid');
  if (!grid) return;
  const active = cameras.filter((c) => c.enabled);
  grid.className = `cam-grid grid-${gridMode}`;

  const countBadge = $('#grid-cam-count');
  if (countBadge) countBadge.textContent = `${active.length} activa${active.length === 1 ? '' : 's'}`;

  // Actualizar botones de modo
  $$('.grid-btn').forEach((b) => b.classList.toggle('active', b.dataset.grid === gridMode));

  // Limpiar placeholders y cámaras deshabilitadas
  [...grid.children].forEach((el) => {
    if (el.classList.contains('cam-placeholder') || el.classList.contains('cam-empty')) {
      el.remove();
    } else if (!active.find((c) => `cam-${c.id}` === el.id)) {
      el.remove();
    }
  });

  if (!active.length) {
    const canManage = ROLES[currentRole]?.canManageCameras;
    grid.innerHTML = canManage
      ? '<div class="panel cam-empty">No hay cámaras activas. Agregue una en “Cámaras”.</div>'
      : '<div class="panel cam-empty">No hay cámaras activas en este momento.</div>';
    return;
  }

  active.forEach((c, idx) => {
    let card = $(`#cam-${c.id}`);
    if (!card) {
      card = document.createElement('div');
      card.className = 'cam-card';
      card.id = `cam-${c.id}`;
      card.title = 'Doble clic para alternar vista 1×1 / cuadrícula';
      card.innerHTML = `<img src="/stream/${c.id}?t=${Date.now()}" alt="${esc(c.name)}">
        <div class="cam-overlay">
          <span class="cam-name"></span>
          <span class="live"></span>
        </div>`;
      card.addEventListener('dblclick', () => {
        setGridMode(gridMode === '1x1' ? '2x2' : '1x1');
      });
      grid.appendChild(card);
    }
    const nameEl = card.querySelector('.cam-name');
    const prio = (c.priority || 'media').toLowerCase();
    const hasAI = Boolean(c.face_recognition ?? 1);
    const cfg = PRIORITY_LABELS[prio] || PRIORITY_LABELS.media;
    const badgeText = (prio === 'recepcion')
      ? 'RECEPCIÓN'
      : ((c.location && c.location.trim()) ? esc(c.location.trim()).toUpperCase() : cfg.colorName.toUpperCase());
    nameEl.innerHTML = `<span class="badge-priority ${prio}">${badgeText}</span> CH ${idx + 1}: ${esc(c.name)} ${hasAI ? '' : '<span class="cam-rec-badge inactive" style="font-size:.65rem;" title="Reconocimiento facial desactivado">Sin IA</span>'}`;

    const liveEl = card.querySelector('.live');
    const isOnline = c.status === 'en línea';
    liveEl.className = isOnline ? 'live' : 'live warning';
    liveEl.textContent = `${c.status.toUpperCase()} · ${c.fps} FPS · ${c.faces.length} rostro(s)`;
  });

  // En modo 2x2, si hay entre 1 y 3 cámaras, rellenar los canales vacíos hasta completar los 4 cuadrantes
  if (gridMode === '2x2' && active.length > 0 && active.length < 4) {
    const canManage = ROLES[currentRole]?.canManageCameras;
    for (let i = active.length + 1; i <= 4; i++) {
      const ph = document.createElement('div');
      ph.className = 'cam-card cam-placeholder';
      ph.innerHTML = `<div class="ph-icon">📹</div>
        <div class="ph-title">CANAL ${i} · DISPONIBLE</div>
        <div class="ph-sub">${canManage ? '+ Clic para agregar cámara' : 'Sin cámara asignada'}</div>`;
      if (canManage) ph.addEventListener('click', () => show('cameras'));
      grid.appendChild(ph);
    }
  }
}

function renderCamSelect() {
  const sel = $('#p-cam'); const prev = sel.value;
  sel.innerHTML = cameras.filter((c) => c.enabled).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  if (prev) sel.value = prev;
}

function renderCamList() {
  const filtered = cameras.filter((c) => {
    if (camSearchQuery) {
      const q = camSearchQuery.toLowerCase();
      const name = (c.name || '').toLowerCase();
      const source = (c.source || '').toLowerCase();
      const location = (c.location || '').toLowerCase();
      if (!name.includes(q) && !source.includes(q) && !location.includes(q)) return false;
    }
    if (camFilterPriority !== 'todas') {
      const prio = (c.priority || 'media').toLowerCase();
      if (prio !== camFilterPriority) return false;
    }
    return true;
  });

  const countBadge = $('#cam-count-badge');
  if (countBadge) {
    if (!cameras.length) {
      countBadge.textContent = '0 cámaras';
    } else if (filtered.length === cameras.length) {
      countBadge.textContent = `${cameras.length} ${cameras.length === 1 ? 'cámara' : 'cámaras'}`;
    } else {
      countBadge.textContent = `${filtered.length} de ${cameras.length} cámaras`;
    }
  }

  const emptyBox = $('#cam-empty-filter');
  if (emptyBox) {
    emptyBox.style.display = (cameras.length > 0 && filtered.length === 0) ? 'block' : 'none';
  }

  const canManageCams = Boolean(ROLES[currentRole]?.canManageCameras);

  $('#cam-list').innerHTML = filtered.map((c) => {
    const hasAI = Boolean(c.face_recognition ?? 1);
    const prio = (c.priority || 'media').toLowerCase();
    if (canManageCams && editingCamId === c.id) {
      return `
      <li class="cam-item-editing">
        <div class="cam-edit-form">
          <label>Nombre de la cámara
            <input type="text" id="edit-cam-name-${c.id}" value="${esc(c.name)}" placeholder="Ej. Entrada principal">
          </label>
          <label>Dirección / Fuente (IP, RTSP, HTTP o índice USB)
            <input type="text" id="edit-cam-src-${c.id}" value="${esc(c.source)}" placeholder="0 · http://IP:8081 · rtsp://...">
          </label>
          <div class="field-grid">
            <label>Identificación por color
              <select id="edit-cam-prio-${c.id}">
                <option value="recepcion" ${prio === 'recepcion' ? 'selected' : ''}>Recepción (Central Entrada/Salida)</option>
                <option value="baja" ${prio === 'baja' ? 'selected' : ''}>🟢 Verde</option>
                <option value="media" ${prio === 'media' ? 'selected' : ''}>🟡 Amarillo</option>
                <option value="alta" ${prio === 'alta' ? 'selected' : ''}>🟠 Naranja</option>
                <option value="critica" ${prio === 'critica' ? 'selected' : ''}>🔴 Rojo</option>
              </select>
            </label>
            <label>Ubicación / Instalación (Referencia)
              <input type="text" id="edit-cam-loc-${c.id}" value="${esc(c.location || '')}" placeholder="Ej. Portón 1, Pasillo Central, Almacén...">
            </label>
          </div>
          <div class="cam-edit-actions">
            <button class="btn sm primary-inline" id="cam-save-${c.id}" onclick="saveEditCam(${c.id})">Guardar cambios</button>
            <button class="btn sm" id="cam-cancel-${c.id}" onclick="cancelEditCam()">Cancelar</button>
          </div>
        </div>
      </li>`;
    }
    const recBadgeHtml = canManageCams
      ? `<button type="button" class="cam-rec-badge ${hasAI ? 'active' : 'inactive'}" onclick="toggleCamRec(${c.id})" title="${hasAI ? 'Reconocimiento Facial ACTIVO. Clic para desactivar' : 'Solo Video (Sin IA). Clic para activar Reconocimiento Facial'}">
              ${hasAI ? 'Reconocimiento' : 'Solo Video'}
            </button>`
      : `<span class="cam-rec-badge ${hasAI ? 'active' : 'inactive'}" style="cursor:default;" title="${hasAI ? 'Reconocimiento Facial ACTIVO (Solo Administrador)' : 'Solo Video (Sin IA) (Solo Administrador)'}">
              ${hasAI ? 'Reconocimiento' : 'Solo Video'}
            </span>`;
    const adminActionsHtml = canManageCams
      ? `<button class="btn sm" id="cam-edit-${c.id}" onclick="startEditCam(${c.id})">Editar</button>
        <button class="btn sm" id="cam-toggle-${c.id}" onclick="toggleCam(${c.id})">${c.enabled ? 'Pausar' : 'Activar'}</button>
        <button class="btn sm danger" id="cam-del-${c.id}" onclick="deleteCam(${c.id})">Eliminar</button>`
      : '';
    return `
      <li><span class="dot ${c.status === 'en línea' ? 'on' : ''}"></span>
        <div class="grow">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:3px;">
            <strong>${esc(c.name)}</strong>
            ${getPriorityBadge(c.priority, c.location)}
            ${recBadgeHtml}
            ${(prio === 'recepcion' && c.location) ? `<span class="badge-cam-loc" title="Ubicación de instalación">📍 ${esc(c.location)}</span>` : ''}
          </div>
          <code>${esc(c.source)}</code><br><small>${esc(c.status)} · ${c.fps} FPS</small>
        </div>
        <button class="btn sm" id="cam-act-${c.id}" onclick="viewCameraActivity(${c.id})" title="Ver registro de actividad independiente de esta cámara">Actividad</button>
        ${adminActionsHtml}
      </li>`;
  }).join('');
}

window.startEditCam = (id) => {
  if (!ROLES[currentRole]?.canManageCameras) return;
  editingCamId = id;
  renderCamList();
  $(`#edit-cam-name-${id}`)?.focus();
};

window.cancelEditCam = () => {
  editingCamId = null;
  renderCamList();
};

window.saveEditCam = async (id) => {
  if (!ROLES[currentRole]?.canManageCameras) return;
  const name = $(`#edit-cam-name-${id}`)?.value.trim();
  const source = $(`#edit-cam-src-${id}`)?.value.trim();
  const priority = $(`#edit-cam-prio-${id}`)?.value || 'media';
  const location = $(`#edit-cam-loc-${id}`)?.value.trim() || '';
  if (!name || !source) return alert('Complete el nombre y la dirección de la cámara');
  try {
    await api(`/api/cameras/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, source, priority, location }),
    });
    editingCamId = null;
    $(`#cam-${id}`)?.remove();
    await loadCameras();
  } catch (e) {
    alert(e.message);
  }
};

window.toggleCam = async (id) => {
  if (!ROLES[currentRole]?.canManageCameras) return;
  await api(`/api/cameras/${id}/toggle`, { method: 'POST' });
  const c = cameras.find((x) => x.id === id);
  logAudit('Estado de cámara', `Cámara ${c ? c.name : id} alternada (activar/pausar)`);
  $(`#cam-${id}`)?.remove();
  loadCameras();
};
window.toggleCamRec = async (id) => {
  if (!ROLES[currentRole]?.canManageCameras) return;
  try {
    await api(`/api/cameras/${id}/toggle_rec`, { method: 'POST' });
    await loadCameras();
    if (currentActivityCamId === id) {
      const updated = cameras.find((c) => c.id === id);
      if (updated) {
        const hasAI = Boolean(updated.face_recognition ?? 1);
        const rBadge = $('#ca-rec-badge');
        if (rBadge) {
          rBadge.className = `cam-rec-badge ${hasAI ? 'active' : 'inactive'}`;
          rBadge.textContent = hasAI ? 'Reconocimiento' : 'Solo Video';
          rBadge.title = hasAI ? 'Reconocimiento Facial ACTIVO. Clic para desactivar' : 'Solo Video (Sin IA). Clic para activar';
        }
      }
    }
  } catch (err) {
    alert('Error al alternar reconocimiento: ' + err.message);
  }
};
window.deleteCam = async (id) => {
  if (!ROLES[currentRole]?.canManageCameras) return;
  if (!confirm('¿Eliminar esta cámara?')) return;
  const c = cameras.find((x) => x.id === id);
  await api(`/api/cameras/${id}`, { method: 'DELETE' });
  logAudit('Cámara eliminada', `Se eliminó la cámara ${c ? c.name : id}`);
  $(`#cam-${id}`)?.remove(); loadCameras();
};
$('#btn-add-cam').onclick = async () => {
  if (!ROLES[currentRole]?.canManageCameras) return;
  const name = $('#c-name').value.trim(), source = $('#c-src').value.trim();
  const priority = $('#c-priority')?.value || 'media';
  const location = $('#c-location')?.value.trim() || '';
  if (!name || !source) return alert('Complete nombre y fuente');
  await api('/api/cameras', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, source, priority, location }),
  });
  logAudit('Cámara agregada', `Nueva cámara "${name}" (${location || 'Sin ubicación'})`);
  $('#c-name').value = $('#c-src').value = '';
  if ($('#c-location')) $('#c-location').value = '';
  setTimeout(loadCameras, 800);
};

// Pestañas del panel de cámaras (Cámaras configuradas | Detectar en red)
if ($('#tab-cam-list') && $('#tab-cam-discover')) {
  $('#tab-cam-list').onclick = () => {
    $('#tab-cam-list').classList.add('active');
    $('#tab-cam-discover').classList.remove('active');
    $('#cam-panel-list').style.display = 'block';
    $('#cam-panel-discover').style.display = 'none';
  };
  $('#tab-cam-discover').onclick = () => {
    $('#tab-cam-discover').classList.add('active');
    $('#tab-cam-list').classList.remove('active');
    $('#cam-panel-list').style.display = 'none';
    $('#cam-panel-discover').style.display = 'block';
  };
}

// Detección de cámaras IP en red (SADP / ONVIF / TCP)
window.selectDiscoveredCam = (ip, model, rtspUrl) => {
  if ($('#c-name')) $('#c-name').value = model || `Cámara ${ip}`;
  if ($('#c-src')) {
    $('#c-src').value = rtspUrl || `rtsp://admin:CLAVE@${ip}:554/stream1`;
    $('#c-src').focus();
    $('#c-src').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
};

if ($('#btn-discover-cams')) {
  $('#btn-discover-cams').onclick = async () => {
    const btn = $('#btn-discover-cams');
    const body = $('#discover-cam-body');
    const status = $('#discover-status');
    const subnetScan = $('#chk-discover-subnet')?.checked ?? true;

    btn.disabled = true;
    btn.textContent = 'Escaneando red…';
    if (body) body.innerHTML = '<tr><td colspan="6" class="hint">Buscando cámaras IP por SADP, ONVIF y puertos RTSP…</td></tr>';

    try {
      const res = await api(`/api/cameras/discover?subnet_scan=${subnetScan}`);
      const devs = res.devices || [];
      if (status) {
        const localStr = (res.local_ips || []).join(', ') || 'red local';
        status.textContent = `Escaneo completado en ${res.elapsed_ms} ms (${localStr}) · ${devs.length} dispositivo(s) encontrado(s).`;
      }
      if (!devs.length) {
        body.innerHTML = '<tr><td colspan="6" class="hint">No se detectaron cámaras IP en esta red. Verifique que estén en la misma VLAN o que el firewall permita UDP multicast.</td></tr>';
      } else {
        body.innerHTML = devs.map((d) => {
          const protos = (d.protocols || [d.protocol]).join(' / ');
          const macSer = [d.mac ? `MAC: ${esc(d.mac)}` : '', d.serial ? `S/N: ${esc(d.serial)}` : ''].filter(Boolean).join('<br>') || '—';
          const ports = [
            d.rtsp_port ? `RTSP:${d.rtsp_port}` : '',
            d.http_port ? `HTTP:${d.http_port}` : '',
            d.sdk_port ? `SDK:${d.sdk_port}` : '',
            d.activated === 'true' ? 'Activada' : (d.activated === 'false' ? 'Inactiva' : '')
          ].filter(Boolean).join(' · ') || '—';
          const modelLabel = [d.vendor, d.model].filter(Boolean).join(' · ');
          const safeModel = esc(d.model || d.vendor || `Cámara ${d.ip}`).replace(/'/g, "\\'");
          const safeUrl = esc(d.rtsp_template || '').replace(/'/g, "\\'");
          return `<tr>
            <td><code>${esc(d.ip)}</code>${d.mask ? `<br><small class="hint">${esc(d.mask)}</small>` : ''}</td>
            <td><span class="badge">${esc(protos)}</span></td>
            <td>${esc(modelLabel)}</td>
            <td><small>${macSer}</small></td>
            <td><small>${esc(ports)}</small></td>
            <td><button type="button" class="btn sm" onclick="selectDiscoveredCam('${esc(d.ip)}', '${safeModel}', '${safeUrl}')">Seleccionar</button></td>
          </tr>`;
        }).join('');
      }
    } catch (err) {
      if (body) body.innerHTML = `<tr><td colspan="6" class="hint">Error al escanear la red: ${esc(err.message)}</td></tr>`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Buscar cámaras en red';
    }
  };
}

// Buscador de cámaras por nombre o IP/fuente
const camSearchInput = $('#cam-search-input');
const camSearchClear = $('#cam-search-clear');
if (camSearchInput) {
  camSearchInput.addEventListener('input', (e) => {
    camSearchQuery = e.target.value.trim().toLowerCase();
    if (camSearchClear) {
      camSearchClear.style.display = camSearchQuery ? 'block' : 'none';
    }
    renderCamList();
  });
}
if (camSearchClear) {
  camSearchClear.addEventListener('click', () => {
    if (camSearchInput) {
      camSearchInput.value = '';
      camSearchInput.focus();
    }
    camSearchQuery = '';
    camSearchClear.style.display = 'none';
    renderCamList();
  });
}

// Filtro rápido de prioridades de cámaras
$$('.prio-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.prio-chip').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    camFilterPriority = btn.dataset.prio || 'todas';
    renderCamList();
  });
});

// ---------- Personas ----------
$$('.tab').forEach((t) => t.addEventListener('click', () => {
  $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
  $('#tb-cam').classList.toggle('hidden', t.dataset.tab !== 'cam');
  $('#tb-file').classList.toggle('hidden', t.dataset.tab !== 'file');
}));
$('#p-cam').onchange = updateEnrollPreview;
function updateEnrollPreview() {
  const id = $('#p-cam').value;
  if (id) $('#enroll-img').src = `/stream/${id}?t=${Date.now()}`;
}

function pMsg(text, ok) { const m = $('#p-msg'); m.textContent = text; m.className = `msg ${ok ? 'ok' : 'err'}`; }

const SHIFT_HOURS = {
  'Turno A': 'Turno A (07:00 AM - 03:00 PM)',
  'Turno B': 'Turno B (03:05 PM - 11:00 PM)',
  'Turno C': 'Turno C (11:05 PM - 07:00 AM)'
};

const WORKER_FIELDS = ['ficha', 'cedula', 'gerencia', 'departamento', 'cargo', 'turno'];
function appendWorkerFields(fd) {
  WORKER_FIELDS.forEach((k) => { const el = $(`#p-${k}`); if (el) fd.append(k, el.value.trim()); });
  const tVal = $('#p-turno') ? $('#p-turno').value.trim() : 'Turno A';
  fd.append('turno_entrada', tVal);
  fd.append('turno_salida', tVal);
}
function clearWorkerForm() {
  ['name', 'ficha', 'cedula', 'gerencia', 'departamento', 'cargo'].forEach((k) => { const el = $(`#p-${k}`); if (el) el.value = ''; });
  if ($('#p-turno')) $('#p-turno').value = 'Turno A';
}

$('#btn-capture').onclick = async () => {
  const name = $('#p-name').value.trim();
  if (!name) return pMsg('Ingrese el nombre del trabajador', false);
  const btn = $('#btn-capture'); btn.disabled = true; btn.textContent = 'Capturando… gire levemente la cabeza';
  try {
    const fd = new FormData(); fd.append('name', name); fd.append('camera_id', $('#p-cam').value); fd.append('samples', 8);
    appendWorkerFields(fd);
    const r = await api('/api/persons/capture', { method: 'POST', body: fd });
    logAudit('Registro de trabajador', `Registrado desde cámara: ${name} (${r.samples} muestras)`);
    pMsg(`✔ ${name} registrado con ${r.samples} muestras`, true); clearWorkerForm(); loadPersons(); loadStats();
  } catch (e) { pMsg(e.message, false); }
  btn.disabled = false; btn.textContent = 'Capturar y registrar';
};

$('#btn-upload').onclick = async () => {
  const name = $('#p-name').value.trim(); const files = $('#p-files').files;
  if (!name || !files.length) return pMsg('Ingrese el nombre y seleccione fotos', false);
  const fd = new FormData(); fd.append('name', name); [...files].forEach((f) => fd.append('files', f));
  appendWorkerFields(fd);
  try {
    const r = await api('/api/persons/upload', { method: 'POST', body: fd });
    logAudit('Registro de trabajador', `Registrado con fotos subidas: ${name} (${r.samples} muestras)`);
    pMsg(`✔ ${name} registrado con ${r.samples} muestras`, true); clearWorkerForm(); $('#p-files').value = ''; loadPersons(); loadStats();
  } catch (e) { pMsg(e.message, false); }
};

let personsCache = [];
let personSearchQuery = '';

function renderPersonGrid() {
  const q = personSearchQuery.trim().toLowerCase();
  const filtered = q
    ? personsCache.filter((p) =>
        (p.name || '').toLowerCase().includes(q) ||
        String(p.ficha || '').toLowerCase().includes(q)
      )
    : personsCache;

  const badge = $('#person-count-badge');
  if (badge) badge.textContent = `${filtered.length} ${filtered.length === 1 ? 'trabajador' : 'trabajadores'}`;

  $('#person-grid').innerHTML = filtered.length ? filtered.map((p) => {
    let actionsHtml = '';
    if (currentRole === 'admin') {
      actionsHtml = `
        <div class="person-actions">
          <button class="btn sm" id="person-edit-${p.id}" onclick="editPerson(${p.id})">Modificar</button>
          <button class="btn sm danger" id="person-del-${p.id}" onclick="deletePerson(${p.id})">Eliminar</button>
        </div>`;
    } else if (currentRole === 'analista') {
      actionsHtml = `
        <div class="person-actions">
          <button class="btn sm" id="person-edit-${p.id}" onclick="openAnalystRequestModal(${p.id})" title="Enviar solicitud de modificación al Administrador">Petición Modificar</button>
          <button class="btn sm danger" id="person-del-${p.id}" onclick="openAnalystDeleteModal(${p.id})" title="Enviar solicitud de baja al Administrador">Petición Eliminar</button>
        </div>`;
    }
    return `
    <div class="person">
      <img src="/faces/${esc(p.photo)}" alt="${esc(p.name)}" onclick="viewWorkerDetail(${p.id})" style="cursor: pointer;" title="Clic para ver ficha detallada">
      <div>
        <strong onclick="viewWorkerDetail(${p.id})" style="cursor: pointer;" title="Clic para ver ficha detallada">${esc(p.name)}</strong>
        ${p.ficha ? `<small>Ficha: ${esc(p.ficha)}</small>` : ''}
        ${p.cedula ? `<small>C.I.: ${esc(p.cedula)}</small>` : ''}
        ${p.cargo ? `<small>${esc(p.cargo)}</small>` : ''}
        ${p.departamento || p.gerencia ? `<small>${esc([p.departamento, p.gerencia].filter(Boolean).join(' · '))}</small>` : ''}
        <small style="color:var(--accent); font-weight:600;">🕒 ${esc(SHIFT_HOURS[p.turno || p.turno_entrada] || p.turno || p.turno_entrada || 'Turno A')}</small>
        ${!p.ficha && !p.cedula ? '<small class="missing">⚠ Faltan datos de trabajador</small>' : ''}
        <small>${p.samples} muestras</small>
        ${actionsHtml}
      </div>
    </div>`;
  }).join('')
  : `<p class="hint">${q ? 'No se encontraron trabajadores con ese nombre o ficha.' : 'Aún no hay trabajadores registrados.'}</p>`;
}

const personSearchInput = $('#person-search-input');
const personSearchClear = $('#person-search-clear');
if (personSearchInput) {
  personSearchInput.addEventListener('input', (e) => {
    personSearchQuery = e.target.value;
    if (personSearchClear) personSearchClear.style.display = personSearchQuery.trim() ? 'block' : 'none';
    renderPersonGrid();
  });
}
if (personSearchClear) {
  personSearchClear.addEventListener('click', () => {
    if (personSearchInput) {
      personSearchInput.value = '';
      personSearchQuery = '';
      personSearchClear.style.display = 'none';
      renderPersonGrid();
      personSearchInput.focus();
    }
  });
}

async function loadPersons() {
  personsCache = await api('/api/persons');
  renderPersonGrid();
}
window.deletePerson = async (id) => {
  if (!confirm('¿Eliminar este trabajador?')) return;
  await api(`/api/persons/${id}`, { method: 'DELETE' });
  logAudit('Eliminación de trabajador', `Trabajador ID ${id} eliminado de nómina`);
  loadPersons(); loadStats();
};

// ---------- Control de Bloqueo de Scroll del Fondo para Modales ----------
function lockBodyScroll(lock) {
  if (lock) {
    document.body.style.overflow = 'hidden';
  } else {
    setTimeout(() => {
      const open = document.querySelectorAll('.modal-backdrop:not(.hidden)');
      if (!open.length) document.body.style.overflow = '';
    }, 20);
  }
}

// ---------- Modificar trabajador ----------
window.editPerson = async (id) => {
  try {
    const p = await api(`/api/persons/${id}`);
    $('#w-id').value = p.id;
    $('#w-name').value = p.name || '';
    WORKER_FIELDS.forEach((k) => {
      const el = $(`#w-${k}`);
      if (el) el.value = p[k] || (k === 'turno' ? (p.turno || p.turno_entrada || 'Turno A') : '');
    });
    $('#w-msg').textContent = ''; $('#w-msg').className = 'msg';
    $('#worker-modal').classList.remove('hidden');
    lockBodyScroll(true);
    $('#w-name').focus();
  } catch (e) { alert(e.message); }
};
function closeWorkerModal() { $('#worker-modal').classList.add('hidden'); lockBodyScroll(false); }
$('#btn-w-cancel').onclick = closeWorkerModal;
$('#worker-modal').addEventListener('click', (e) => { if (e.target.id === 'worker-modal') closeWorkerModal(); });

// ---------- Ver detalles del trabajador ----------
let currentDetailPersonId = null;

window.viewWorkerDetail = async (pid) => {
  if (!pid) return;
  try {
    const p = await api(`/api/persons/${pid}`);
    currentDetailPersonId = p.id;
    $('#wd-name').textContent = p.name || 'Sin nombre';
    $('#wd-cargo-subtitle').textContent = p.cargo || (p.gerencia ? `${p.gerencia}` : 'Trabajador ALCASA');
    $('#wd-ficha').textContent = p.ficha || 'No registrada';
    $('#wd-cedula').textContent = p.cedula || 'No registrada';
    $('#wd-gerencia').textContent = p.gerencia || 'No asignada';
    $('#wd-departamento').textContent = p.departamento || 'No asignado';
    $('#wd-cargo').textContent = p.cargo || 'No asignado';
    if ($('#wd-turno')) {
      const t = p.turno || p.turno_entrada || 'Turno A';
      $('#wd-turno').textContent = SHIFT_HOURS[t] || t;
    }

    const photoEl = $('#wd-photo');
    const phPlaceholder = $('#wd-avatar-placeholder');
    if (p.photo) {
      photoEl.src = `/faces/${esc(p.photo)}`;
      photoEl.classList.remove('hidden');
      phPlaceholder.classList.add('hidden');
    } else {
      photoEl.removeAttribute('src');
      photoEl.classList.add('hidden');
      phPlaceholder.classList.remove('hidden');
    }

    const btnWdEdit = $('#btn-wd-edit');
    if (btnWdEdit) {
      if (currentRole === 'operador') {
        btnWdEdit.style.display = 'none';
      } else if (currentRole === 'analista') {
        btnWdEdit.style.display = '';
        btnWdEdit.textContent = '📝 Petición Modificar';
      } else {
        btnWdEdit.style.display = '';
        btnWdEdit.textContent = 'Modificar';
      }
    }

    $('#worker-detail-modal').classList.remove('hidden');
    lockBodyScroll(true);
  } catch (err) {
    alert('No se pudo cargar la información del trabajador: ' + err.message);
  }
};

function closeWorkerDetailModal() {
  $('#worker-detail-modal').classList.add('hidden');
  lockBodyScroll(false);
  currentDetailPersonId = null;
}
$('#btn-wd-close').onclick = closeWorkerDetailModal;
$('#btn-wd-edit').onclick = () => {
  const pid = currentDetailPersonId;
  closeWorkerDetailModal();
  if (pid) {
    if (currentRole === 'analista') openAnalystRequestModal(pid);
    else editPerson(pid);
  }
};
$('#worker-detail-modal').addEventListener('click', (e) => {
  if (e.target.id === 'worker-detail-modal') closeWorkerDetailModal();
});

// ---------- Actividad independiente de la cámara ----------
let currentActivityCamId = null;

window.viewCameraActivity = async (cid) => {
  const cam = cameras.find((c) => c.id === cid);
  if (!cam) return;
  currentActivityCamId = cid;

  $('#ca-cam-name').textContent = cam.name;
  const prio = (cam.priority || 'media').toLowerCase();
  const pCfg = PRIORITY_LABELS[prio] || PRIORITY_LABELS.media;
  const pBadge = $('#ca-priority-badge');
  pBadge.className = `badge-priority ${pCfg.class}`;
  if (prio === 'recepcion') {
    pBadge.textContent = 'Recepción';
  } else {
    pBadge.textContent = (cam.location && cam.location.trim()) ? cam.location.trim() : pCfg.colorName;
  }

  const locBadge = $('#ca-location-badge');
  if (locBadge) {
    if (prio === 'recepcion' && cam.location) {
      locBadge.textContent = `📍 ${cam.location}`;
      locBadge.style.display = 'inline-flex';
    } else {
      locBadge.style.display = 'none';
    }
  }

  const canManageCams = Boolean(ROLES[currentRole]?.canManageCameras);
  const hasAI = Boolean(cam.face_recognition ?? 1);
  const rBadge = $('#ca-rec-badge');
  rBadge.className = `cam-rec-badge ${hasAI ? 'active' : 'inactive'}`;
  rBadge.textContent = hasAI ? 'Reconocimiento' : 'Solo Video';
  if (canManageCams) {
    rBadge.style.cursor = 'pointer';
    rBadge.title = hasAI ? 'Reconocimiento Facial ACTIVO. Clic para desactivar' : 'Solo Video (Sin IA). Clic para activar Reconocimiento Facial';
    rBadge.onclick = () => toggleCamRec(cid);
  } else {
    rBadge.style.cursor = 'default';
    rBadge.title = hasAI ? 'Reconocimiento Facial ACTIVO (Solo Administrador)' : 'Solo Video (Sin IA) (Solo Administrador)';
    rBadge.onclick = null;
  }

  const sBadge = $('#ca-status-badge');
  sBadge.className = `dot ${cam.status === 'en línea' ? 'on' : ''}`;
  $('#ca-status-text').textContent = `${cam.status.toUpperCase()} · ${cam.source}`;

  const preview = $('#ca-preview-img');
  if (cam.enabled && cam.status === 'en línea') {
    preview.src = `/stream/${cam.id}?t=${Date.now()}`;
    preview.style.display = 'block';
  } else {
    preview.removeAttribute('src');
    preview.style.display = 'none';
  }

  $('#ca-filter-unknown').checked = false;
  $('#cam-activity-modal').classList.remove('hidden');
  lockBodyScroll(true);
  await loadCameraActivityEvents();
};

async function loadCameraActivityEvents() {
  if (!currentActivityCamId) return;
  const unknownOnly = $('#ca-filter-unknown')?.checked || false;
  const tbody = $('#ca-table-body');
  try {
    tbody.innerHTML = '<tr><td colspan="5" class="hint">Cargando actividad...</td></tr>';
    const list = await api(`/api/events?camera_id=${currentActivityCamId}&limit=100&unknown_only=${unknownOnly}`);
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="hint">No hay capturas registradas para esta cámara.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map((e) => {
      const isRecognized = !e.is_unknown && e.person_id;
      const badgeHtml = isRecognized
        ? `<span class="badge clickable" onclick="viewWorkerDetail(${e.person_id})" title="Ver ficha del trabajador">${esc(e.name)}</span>`
        : `<span class="badge ${e.is_unknown ? 'unknown' : ''}">${esc(e.name)}</span>`;
      const regHtml = isRecognized
        ? `<span class="badge-registered-ok" title="Trabajador registrado en nómina">✔ Registrado</span>`
        : (currentRole === 'operador'
          ? `<button type="button" class="btn-review-unknown" onclick="openOperatorReviewModal('${esc(e.snapshot)}', ${e.id}, '${esc(e.camera_name || '')}', '${esc(fmt(e.ts))}')" title="Solicitar revisión de este desconocido al Administrador">📬 Pedir Revisión</button>`
          : `<button type="button" class="btn-enroll-unknown" onclick="openEnrollUnknown('${esc(e.snapshot)}', ${e.id}, '${esc(e.camera_name || '')}', '${esc(fmt(e.ts))}')" title="Registrar trabajador en nómina">Registrar</button>`);
      return `<tr>
        <td><a href="/snapshots/${esc(e.snapshot)}" target="_blank"><img src="/snapshots/${esc(e.snapshot)}" alt=""></a></td>
        <td>${fmt(e.ts)}</td>
        <td>${badgeHtml}</td>
        <td>${regHtml}</td>
        <td>${(e.score * 100).toFixed(1)}%</td>
      </tr>`;
    }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="msg err">Error al cargar actividad: ${esc(err.message)}</td></tr>`;
  }
}

$('#ca-filter-unknown').onchange = loadCameraActivityEvents;

function closeCameraActivityModal() {
  $('#cam-activity-modal').classList.add('hidden');
  lockBodyScroll(false);
  $('#ca-preview-img').removeAttribute('src');
  currentActivityCamId = null;
}
$('#btn-ca-close').onclick = closeCameraActivityModal;
$('#cam-activity-modal').addEventListener('click', (e) => {
  if (e.target.id === 'cam-activity-modal') closeCameraActivityModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeWorkerModal();
    closeWorkerDetailModal();
    closeCameraActivityModal();
    closeEnrollUnknownModal();
  }
});

// ---------- Modal Registrar Trabajador desde Captura ----------
let currentEuPhotoTab = 'snap';

function setEuPhotoTab(tab) {
  currentEuPhotoTab = tab;
  $('#tab-eu-snap')?.classList.toggle('active', tab === 'snap');
  $('#tab-eu-file')?.classList.toggle('active', tab === 'file');
  if ($('#eu-panel-snap')) $('#eu-panel-snap').style.display = tab === 'snap' ? 'flex' : 'none';
  if ($('#eu-panel-file')) $('#eu-panel-file').style.display = tab === 'file' ? 'block' : 'none';
}
if ($('#tab-eu-snap')) $('#tab-eu-snap').onclick = () => setEuPhotoTab('snap');
if ($('#tab-eu-file')) $('#tab-eu-file').onclick = () => setEuPhotoTab('file');

if ($('#eu-photo-file')) {
  $('#eu-photo-file').onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        $('#eu-file-preview-img').src = ev.target.result;
        $('#eu-file-preview-wrap').style.display = 'block';
      };
      reader.readAsDataURL(file);
    } else {
      $('#eu-file-preview-wrap').style.display = 'none';
      $('#eu-file-preview-img').removeAttribute('src');
    }
  };
}

window.openEnrollUnknown = (snapshot, eventId, camName = '', tsStr = '', camPriority = 'media', camLocation = '') => {
  $('#eu-snapshot').value = snapshot || '';
  $('#eu-event-id').value = eventId || '';
  $('#eu-preview-img').src = `/snapshots/${snapshot}`;
  const badgeHtml = getPriorityBadge(camPriority, camLocation);
  const recepLoc = (camPriority.toLowerCase() === 'recepcion' && camLocation) ? ` <span class="badge-cam-loc" style="font-size:.68rem;">📍 ${esc(camLocation)}</span>` : '';
  $('#eu-meta-text').innerHTML = `📍 Cámara: <strong>${esc(camName || 'Cámara')}</strong> ${badgeHtml}${recepLoc}<br>🕒 Fecha: ${esc(tsStr || 'Reciente')}`;

  setEuPhotoTab('snap');
  if ($('#eu-photo-file')) $('#eu-photo-file').value = '';
  if ($('#eu-file-preview-wrap')) $('#eu-file-preview-wrap').style.display = 'none';
  if ($('#eu-file-preview-img')) $('#eu-file-preview-img').removeAttribute('src');

  $('#eu-name').value = '';
  $('#eu-ficha').value = '';
  $('#eu-cedula').value = '';
  $('#eu-gerencia').value = '';
  $('#eu-departamento').value = '';
  $('#eu-cargo').value = '';
  $('#eu-turno').value = 'Turno A';
  $('#eu-msg').textContent = '';
  $('#eu-msg').className = 'msg';
  $('#enroll-unknown-modal').classList.remove('hidden');
  lockBodyScroll(true);
  setTimeout(() => $('#eu-name')?.focus(), 100);
};

function closeEnrollUnknownModal() {
  $('#enroll-unknown-modal').classList.add('hidden');
  lockBodyScroll(false);
  $('#eu-preview-img').removeAttribute('src');
  if ($('#eu-file-preview-img')) $('#eu-file-preview-img').removeAttribute('src');
  if ($('#eu-file-preview-wrap')) $('#eu-file-preview-wrap').style.display = 'none';
  if ($('#eu-photo-file')) $('#eu-photo-file').value = '';
  $('#eu-msg').textContent = '';
  $('#eu-msg').className = 'msg';
}
$('#btn-eu-close').onclick = closeEnrollUnknownModal;
$('#btn-eu-cancel').onclick = closeEnrollUnknownModal;
$('#enroll-unknown-modal').addEventListener('click', (e) => {
  if (e.target.id === 'enroll-unknown-modal') closeEnrollUnknownModal();
});

$('#btn-eu-save').onclick = async () => {
  const name = $('#eu-name').value.trim();
  if (!name) {
    $('#eu-msg').textContent = 'El nombre y apellido son obligatorios';
    $('#eu-msg').className = 'msg err';
    $('#eu-name').focus();
    return;
  }

  const fd = new FormData();
  fd.append('name', name);
  fd.append('snapshot', $('#eu-snapshot').value);
  if ($('#eu-event-id').value) fd.append('event_id', $('#eu-event-id').value);
  fd.append('ficha', $('#eu-ficha').value.trim());
  fd.append('cedula', $('#eu-cedula').value.trim());
  fd.append('gerencia', $('#eu-gerencia').value.trim());
  fd.append('departamento', $('#eu-departamento').value.trim());
  fd.append('cargo', $('#eu-cargo').value.trim());
  fd.append('turno', $('#eu-turno').value);

  if (currentEuPhotoTab === 'file') {
    const file = $('#eu-photo-file')?.files?.[0];
    if (file) {
      fd.append('photo', file);
    } else {
      $('#eu-msg').textContent = 'Por favor seleccione un archivo de imagen o use la captura de cámara';
      $('#eu-msg').className = 'msg err';
      return;
    }
  }

  try {
    $('#eu-msg').textContent = 'Analizando biometría facial y registrando...';
    $('#eu-msg').className = 'msg hint';
    const res = await api('/api/persons/from_snapshot', {
      method: 'POST',
      body: fd,
    });
    logAudit('Registro de trabajador', `Registrado desde captura/archivo: ${res.name}`);
    $('#eu-msg').textContent = `✔ ${res.name} registrado en nómina con éxito`;
    $('#eu-msg').className = 'msg ok';
    setTimeout(() => {
      closeEnrollUnknownModal();
      loadEvents();
      loadAttendance();
      loadPersons();
      loadStats();
      if (currentActivityCamId) loadCameraActivityEvents();
    }, 700);
  } catch (err) {
    $('#eu-msg').textContent = err.message;
    $('#eu-msg').className = 'msg err';
  }
};

$('#btn-w-save').onclick = async () => {
  const id = $('#w-id').value;
  const body = { name: $('#w-name').value.trim() };
  WORKER_FIELDS.forEach((k) => { body[k] = $(`#w-${k}`).value.trim(); });
  const tVal = body.turno || 'Turno A';
  body.turno_entrada = tVal;
  body.turno_salida = tVal;
  if (!body.name) { $('#w-msg').textContent = 'El nombre es obligatorio'; $('#w-msg').className = 'msg err'; return; }
  try {
    await api(`/api/persons/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    logAudit('Modificación de trabajador', `Actualizados datos de ${body.name} (ID ${id})`);
    closeWorkerModal(); loadPersons();
  } catch (e) { $('#w-msg').textContent = e.message; $('#w-msg').className = 'msg err'; }
};

// ---------- Eventos ----------
$('#ev-unknown').onchange = () => {
  if ($('#ev-unknown').checked && $('#ev-reincident')) $('#ev-reincident').checked = false;
  loadEvents();
};
if ($('#ev-reincident')) {
  $('#ev-reincident').onchange = () => {
    if ($('#ev-reincident').checked && $('#ev-unknown')) $('#ev-unknown').checked = false;
    loadEvents();
  };
}

const evRow = (e) => {
  const isRecognized = !e.is_unknown && e.person_id;
  const cam = cameras.find((c) => c.id === e.camera_id) || cameras.find((c) => c.name === e.camera_name);
  const prio = e.camera_priority || cam?.priority || 'media';
  const loc = (e.camera_location !== undefined && e.camera_location !== null) ? e.camera_location : (cam?.location || '');
  const camBadge = getPriorityBadge(prio, loc);
  const recepLocBadge = (prio.toLowerCase() === 'recepcion' && loc) ? `<small class="badge-cam-loc" style="font-size:.68rem;">📍 ${esc(loc)}</small>` : '';

  let badgeHtml;
  let regHtml;
  if (isRecognized) {
    badgeHtml = `<span class="badge clickable" onclick="viewWorkerDetail(${e.person_id})" title="Clic para ver ficha detallada de ${esc(e.name)}">${esc(e.name)}</span>`;
    regHtml = `<span class="badge-registered-ok" title="Trabajador registrado en nómina">✔ Registrado</span>`;
  } else if (typeof currentRole !== 'undefined' && currentRole === 'operador') {
    badgeHtml = e.is_reincident
      ? `<span class="badge reincident" title="${esc(e.notes || 'Sujeto desconocido reincidente')}">Reincidente</span><br><small style="color:#fb923c; font-size:.72rem;">${esc(e.notes || '')}</small>`
      : `<span class="badge ${e.is_unknown ? 'unknown' : ''}">${esc(e.name)}</span>`;
    regHtml = `<button type="button" class="btn-review-unknown" onclick="openOperatorReviewModal('${esc(e.snapshot)}', ${e.id}, '${esc(e.camera_name || '')}', '${esc(fmt(e.ts))}')" title="Solicitar revisión de este desconocido al Administrador">📬 Pedir Revisión</button>`;
  } else if (e.is_reincident) {
    badgeHtml = `<span class="badge reincident" title="${esc(e.notes || 'Sujeto desconocido reincidente')}">Reincidente</span><br><small style="color:#fb923c; font-size:.72rem;">${esc(e.notes || '')}</small>`;
    regHtml = `<button type="button" class="btn-enroll-unknown" onclick="openEnrollUnknown('${esc(e.snapshot)}', ${e.id}, '${esc(e.camera_name || '')}', '${esc(fmt(e.ts))}', '${esc(prio)}', '${esc(loc)}')" title="Registrar trabajador en el sistema">Registrar</button>`;
  } else {
    badgeHtml = `<span class="badge ${e.is_unknown ? 'unknown' : ''}">${esc(e.name)}</span>`;
    regHtml = `<button type="button" class="btn-enroll-unknown" onclick="openEnrollUnknown('${esc(e.snapshot)}', ${e.id}, '${esc(e.camera_name || '')}', '${esc(fmt(e.ts))}', '${esc(prio)}', '${esc(loc)}')" title="Registrar trabajador en el sistema">Registrar</button>`;
  }
  const shiftVal = e.shift || 'Turno A';
  const shiftCls = shiftVal.includes('B') ? 'shift-b' : (shiftVal.includes('C') ? 'shift-c' : 'shift-a');
  const shiftBadge = `<span class="badge-shift ${shiftCls}">${esc(shiftVal)}</span>`;

  return `<tr>
    <td><a href="/snapshots/${esc(e.snapshot)}" target="_blank"><img src="/snapshots/${esc(e.snapshot)}" alt=""></a></td>
    <td>${fmt(e.ts)}</td>
    <td>${shiftBadge}</td>
    <td>${esc(e.camera_name)}</td>
    <td>${badgeHtml}</td>
    <td><div style="display:inline-flex; align-items:center; gap:4px; flex-wrap:wrap;">${camBadge}${recepLocBadge}</div></td>
    <td>${regHtml}</td>
    <td>${(e.score * 100).toFixed(1)}%</td></tr>`;
};
async function loadEvents() {
  const unk = $('#ev-unknown')?.checked || false;
  const reinc = $('#ev-reincident')?.checked || false;
  const list = await api(`/api/events?limit=200&unknown_only=${unk}&reincident_only=${reinc}`);
  $('#ev-body').innerHTML = list.map(evRow).join('') || '<tr><td colspan="8" class="hint">Sin registros</td></tr>';
}

// ---------- Control de Asistencia y Turnos Dinámicos ----------
async function loadAttendance() {
  const dateInput = $('#att-date-picker');
  if (dateInput && !dateInput.value) {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    dateInput.value = `${yyyy}-${mm}-${dd}`;
  }
  const date = dateInput ? dateInput.value : '';
  try {
    const list = await api(`/api/attendance${date ? `?date=${date}` : ''}`);
    if ($('#st-att-total')) $('#st-att-total').textContent = list.length;
    if ($('#st-att-extended')) {
      const extCount = list.filter((a) => (a.shifts_summary || '').includes('➔') || (a.status || '').includes('extendido')).length;
      $('#st-att-extended').textContent = extCount;
    }
    if ($('#st-att-salidos')) {
      const salidosCount = list.filter((a) => (a.status || '').includes('Ha salido') || a.exit_reception === 1).length;
      $('#st-att-salidos').textContent = salidosCount;
    }
    const tbody = $('#att-table-body');
    if (!tbody) return;
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="hint">No hay asistencias registradas para esta fecha.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map((a) => {
      const isExt = (a.shifts_summary || '').includes('➔');
      const isExit = (a.status || '').includes('Ha salido') || a.exit_reception === 1;
      const shiftClass = isExt ? 'extended' : (a.first_shift === 'Turno B' ? 'shift-b' : (a.first_shift === 'Turno C' ? 'shift-c' : 'shift-a'));
      const turnoAsignado = a.turno || a.turno_asignado_entrada || 'Turno A';
      const shiftAsignadoClass = turnoAsignado.includes('B') ? 'shift-b' : (turnoAsignado.includes('C') ? 'shift-c' : 'shift-a');
      const hours = Math.floor((a.duration_minutes || 0) / 60);
      const mins = Math.round((a.duration_minutes || 0) % 60);
      const durationStr = hours > 0 ? `${hours}h ${mins}m` : `${mins} min`;

      let statusBadge;
      if (isExit) {
        statusBadge = `<span class="badge" style="background:rgba(56,189,248,.18); color:#38bdf8; border:1px solid rgba(56,189,248,.45); font-weight:600;">🚪 Ha salido del área de trabajo</span>`;
      } else if (isExt || (a.status || '').includes('extendido')) {
        statusBadge = `<span class="badge" style="background:rgba(249,115,22,.22); color:#fb923c; border:1px solid rgba(249,115,22,.45); font-weight:600;">⚡ En planta (Turno extendido)</span>`;
      } else {
        statusBadge = `<span class="badge" style="background:rgba(34,197,94,.15); color:#4ade80; border:1px solid rgba(74,222,128,.3); font-weight:600;">🟢 En planta</span>`;
      }

      const isRecepLast = (a.last_camera_priority === 'recepcion');

      return `<tr>
        <td>
          <strong class="clickable" style="color:var(--ok); text-decoration:underline dotted;" onclick="viewWorkerDetail(${a.person_id})" title="Ver detalles de ${esc(a.person_name)}">
            ${esc(a.person_name)}
          </strong>
          ${a.cargo ? `<br><small style="color:var(--muted); font-size:.86rem;">${esc(a.cargo)}</small>` : ''}
        </td>
        <td>
          <small>Ficha: <strong>${esc(a.ficha || '-')}</strong></small><br>
          <small>CI: <strong>${esc(a.cedula || '-')}</strong></small>
        </td>
        <td>
          <span class="badge-shift ${shiftAsignadoClass}" title="Turno Asignado: ${esc(SHIFT_HOURS[turnoAsignado] || turnoAsignado)}">
            ${esc(turnoAsignado)}
          </span>
        </td>
        <td>
          <strong style="color:var(--text);">${esc(a.first_time || '-')}</strong><br>
          <small style="color:var(--muted); font-size:.72rem;">📍 ${esc(a.first_camera || 'Cámara')}</small>
          ${(() => {
            const cam = cameras.find((c) => c.name === a.first_camera);
            if (!cam) return '';
            return `<div style="margin-top:2px;">${getPriorityBadge(cam.priority, cam.location)}</div>`;
          })()}
        </td>
        <td>
          <strong style="color:var(--text);">${esc(a.last_time || '-')}</strong><br>
          <small style="color:var(--muted); font-size:.72rem;">📍 ${esc(a.last_camera || 'Cámara')}</small>
          ${(() => {
            const cam = cameras.find((c) => c.name === a.last_camera);
            const prio = a.last_camera_priority || cam?.priority || (isRecepLast ? 'recepcion' : 'media');
            const loc = cam?.location || '';
            return `<div style="margin-top:2px;">${getPriorityBadge(prio, loc)}</div>`;
          })()}
        </td>
        <td>
          <span class="badge-shift ${shiftClass}">
            ${isExt ? '⚡ ' : ''}${esc(a.shifts_summary || a.first_shift || 'Turno A')}
          </span>
        </td>
        <td>
          <span style="font-weight:600; color:${isExt ? '#fb923c' : (isExit ? '#38bdf8' : 'var(--text)')};">${durationStr}</span>
        </td>
        <td>
          ${statusBadge}
        </td>
      </tr>`;
    }).join('');
  } catch (err) {
    console.error('Error cargando asistencia:', err);
  }
}

function initEventTabs() {
  const tabAtt = $('#tab-ev-att');
  const tabCap = $('#tab-ev-cap');
  const attWrap = $('#ev-body-att-wrap');
  const capWrap = $('#ev-body-cap-wrap');
  const attFilters = $('#ev-att-filters');
  const capFilters = $('#ev-cap-filters');

  if (tabAtt && tabCap) {
    tabAtt.onclick = () => {
      tabAtt.classList.add('active');
      tabCap.classList.remove('active');
      if (attWrap) attWrap.style.display = 'block';
      if (capWrap) capWrap.style.display = 'none';
      if (attFilters) attFilters.style.display = 'flex';
      if (capFilters) capFilters.style.display = 'none';
      loadAttendance();
    };
    tabCap.onclick = () => {
      tabCap.classList.add('active');
      tabAtt.classList.remove('active');
      if (attWrap) attWrap.style.display = 'none';
      if (capWrap) capWrap.style.display = 'block';
      if (attFilters) attFilters.style.display = 'none';
      if (capFilters) capFilters.style.display = 'flex';
      loadEvents();
    };
  }

  const datePicker = $('#att-date-picker');
  if (datePicker) {
    datePicker.onchange = () => loadAttendance();
  }
  const btnRefreshAtt = $('#btn-refresh-att');
  if (btnRefreshAtt) {
    let refreshTimer = null;
    btnRefreshAtt.onclick = async () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      btnRefreshAtt.disabled = true;
      btnRefreshAtt.textContent = 'Actualizando…';
      try {
        await loadAttendance();
        btnRefreshAtt.textContent = '✔ Actualizado';
      } finally {
        btnRefreshAtt.disabled = false;
        refreshTimer = setTimeout(() => {
          btnRefreshAtt.textContent = '🔄 Actualizar';
        }, 1800);
      }
    };
  }
}

function addFeed(e) {
  const li = document.createElement('li');
  const isReincident = Boolean(e.is_reincident);
  li.className = `feed-item ${e.is_unknown ? 'unknown' : ''} ${isReincident ? 'reincident' : ''}`;
  const isRecognized = !e.is_unknown && e.person_id;
  let nameHtml;
  if (isRecognized) {
    nameHtml = `<strong style="cursor:pointer; text-decoration:underline dotted; color:var(--ok);" onclick="viewWorkerDetail(${e.person_id})" title="Ver ficha del trabajador">${esc(e.name)}</strong>`;
  } else if (isReincident) {
    nameHtml = `<strong style="color:#fb923c;">🚨 Desconocido REINCIDENTE</strong>`;
  } else {
    nameHtml = `<strong>${esc(e.name)}</strong>`;
  }
  const subExtra = isReincident ? `<br><small style="color:#fb923c; font-weight:600;">${esc(e.notes || 'Visto hace 15-20 min')}</small>` : '';
  li.innerHTML = `<img src="/snapshots/${esc(e.snapshot)}" alt=""><div>${nameHtml}
    <small>${esc(e.camera_name)} · ${new Date(e.ts * 1000).toLocaleTimeString('es')}</small>${subExtra}</div>`;
  const feed = $('#live-feed'); feed.prepend(li);
  while (feed.children.length > 40) feed.lastChild.remove();
}

// ---------- Alertas ----------
function beep(reincident = false) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = reincident ? 'sawtooth' : 'square';
    o.frequency.value = reincident ? 1200 : 880;
    g.gain.value = 0.08;
    o.connect(g); g.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (reincident ? 0.45 : 0.25));
  } catch {}
}
function alertUnknown(e) {
  const isReinc = Boolean(e.is_reincident);
  beep(isReinc);
  const t = document.createElement('div');
  t.className = `toast ${isReinc ? 'toast-reincident' : ''}`;
  const title = isReinc ? '🚨 REINCIDENCIA: Desconocido visto de nuevo' : '⚠ Persona desconocida';
  const notesText = e.notes ? `<small style="color:#fdba74; display:block; font-weight:600; margin-top:2px;">${esc(e.notes)}</small>` : '';
  t.innerHTML = `<img src="/snapshots/${esc(e.snapshot)}" alt=""><div><strong>${title}</strong>
    <br><small>${esc(e.camera_name)} · ${new Date(e.ts * 1000).toLocaleTimeString('es')}</small>${notesText}</div>`;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), isReinc ? 10000 : 6000);
  const card = $(`#cam-${e.camera_id}`);
  if (card) { card.classList.remove('alert'); void card.offsetWidth; card.classList.add('alert'); }
}

// ---------- WebSocket ----------
let activeWS = null;
let onlineUsers = new Set();

function sendPresence() {
  if (activeWS && activeWS.readyState === WebSocket.OPEN) {
    const uname = localStorage.getItem('sentinel_username') || '';
    activeWS.send(JSON.stringify({ type: 'presence', username: uname }));
  }
}

function connectWS() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  activeWS = ws;
  ws.onopen = () => {
    $('#ws-dot').classList.add('on');
    $('#ws-label').textContent = 'Conectado';
    sendPresence();
  };
  ws.onclose = () => { $('#ws-dot').classList.remove('on'); $('#ws-label').textContent = 'Reconectando…'; setTimeout(connectWS, 2000); };
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === 'online_users') {
      onlineUsers = new Set((msg.users || []).map((u) => String(u).toLowerCase()));
      if (typeof window.refreshRolesUsersPresence === 'function') window.refreshRolesUsersPresence();
      return;
    }
    if (msg.type === 'new_petition' || msg.type === 'petition_updated') {
      if (msg.type === 'new_petition' && currentRole === 'admin' && msg.data) {
        const p = msg.data;
        const tipoTxt = {
          modificar_trabajador: 'Modificación de trabajador',
          eliminar_trabajador: 'Eliminación de trabajador',
          revisar_desconocido: 'Revisión de desconocido'
        }[p.tipo] || p.tipo || 'Solicitud';
        const who = p.solicitante_usuario ? `${p.solicitante} (${p.solicitante_usuario})` : (p.solicitante || 'Usuario');
        const t = document.createElement('div');
        t.className = 'toast';
        t.style.borderLeftColor = 'var(--accent)';
        t.innerHTML = `<div><strong>Nueva petición de ${esc(who)}</strong>
          <br><small>${esc(tipoTxt)}: ${esc(p.person_name || 'Desconocido')}</small></div>`;
        $('#toasts')?.appendChild(t);
        setTimeout(() => t.remove(), 7000);
      }
      if (msg.type === 'petition_updated' && (currentRole === 'analista' || currentRole === 'operador') && msg.data && isPetitionForRole(msg.data, currentRole)) {
        const p = msg.data;
        const ok = p.estado === 'aprobada';
        const statusTitle = p.tipo === 'revisar_desconocido'
          ? (ok ? 'Revisión Atendida' : 'Solicitud Descartada')
          : (ok ? 'Petición Aprobada' : 'Petición Rechazada');
        const t = document.createElement('div');
        t.className = 'toast';
        t.style.borderLeftColor = ok ? 'var(--ok)' : 'var(--danger)';
        t.innerHTML = `<div><strong>${statusTitle}: ${esc(p.person_name || '')}</strong>
          <br><small>${esc(p.respuesta_notas || `Respondida por ${p.respondido_por || 'Administrador'}`)}</small></div>`;
        $('#toasts')?.appendChild(t);
        setTimeout(() => t.remove(), 7000);
      }
      if (currentView === 'requests') loadPetitions();
      else updatePetitionsBadge();
      return;
    }
    if (msg.type === 'new_audit') {
      if (currentView === 'audit') loadAudit();
      return;
    }
    if (msg.type === 'roles_updated') {
      if (typeof window.loadRolesCatalog === 'function') window.loadRolesCatalog();
      return;
    }
    if (msg.type !== 'event') return;
    const e = msg.data;
    addFeed(e);
    if (e.is_unknown) alertUnknown(e);
    if (currentView === 'events') {
      if (!$('#ev-unknown').checked || e.is_unknown) $('#ev-body').insertAdjacentHTML('afterbegin', evRow(e));
      if (e.person_id) loadAttendance();
    }
    if (currentActivityCamId === e.camera_id && (!$('#ca-filter-unknown')?.checked || e.is_unknown)) {
      const isRecognized = !e.is_unknown && e.person_id;
      const badgeHtml = isRecognized
        ? `<span class="badge clickable" onclick="viewWorkerDetail(${e.person_id})" title="Ver ficha del trabajador">${esc(e.name)}</span>`
        : `<span class="badge ${e.is_unknown ? 'unknown' : ''}">${esc(e.name)}</span>`;
      const regHtml = isRecognized
        ? `<span class="badge-registered-ok" title="Trabajador registrado en nómina">✔ Registrado</span>`
        : (currentRole === 'operador'
          ? `<button type="button" class="btn-review-unknown" onclick="openOperatorReviewModal('${esc(e.snapshot)}', ${e.id}, '${esc(e.camera_name || '')}', '${esc(fmt(e.ts))}')" title="Solicitar revisión de este desconocido al Administrador">📬 Pedir Revisión</button>`
          : `<button type="button" class="btn-enroll-unknown" onclick="openEnrollUnknown('${esc(e.snapshot)}', ${e.id}, '${esc(e.camera_name || '')}', '${esc(fmt(e.ts))}')" title="Registrar trabajador en nómina">Registrar</button>`);
      const rowHtml = `<tr>
        <td><a href="/snapshots/${esc(e.snapshot)}" target="_blank"><img src="/snapshots/${esc(e.snapshot)}" alt=""></a></td>
        <td>${fmt(e.ts)}</td>
        <td>${badgeHtml}</td>
        <td>${regHtml}</td>
        <td>${(e.score * 100).toFixed(1)}%</td>
      </tr>`;
      const tbody = $('#ca-table-body');
      if (tbody && tbody.querySelector('.hint')) tbody.innerHTML = '';
      if (tbody) tbody.insertAdjacentHTML('afterbegin', rowHtml);
    }
    loadStats();
  };
}

// ---------- Ajustes ----------
const SETTING_LABELS = {
  known_cooldown_min: ['Tiempo de re-escaneo personal reconocido / verde (min)', 1, 'Tiempo de espera antes de volver a registrar o escanear a la misma persona reconocida (evita saturar el escaneo)'],
  unknown_cooldown_min: ['Tiempo de espera / reincidencia desconocido (min)', 1, 'Minutos de espera antes de volver a alertar como reincidente al mismo rostro desconocido'],
  det_threshold: ['Umbral de detección de rostros (0–1)', 0.05, 'Confianza mínima del detector (YuNet)'],
  rec_threshold: ['Umbral de reconocimiento (similitud 0–1)', 0.01, 'Similitud coseno mínima para identificación positiva (SFace)'],
  process_width: ['Ancho de procesamiento (px)', 32, 'Resolución escalada para análisis'],
  unknown_cooldown: ['Antirrebote desconocidos sin embedding (segundos)', 1, 'Intervalo mínimo de respaldo si no se pudo extraer vector facial'],
};
async function loadSettings() {
  const s = await api('/api/settings');
  const order = ['known_cooldown_min', 'unknown_cooldown_min', 'det_threshold', 'rec_threshold', 'process_width', 'unknown_cooldown'];
  const keys = [...new Set([...order, ...Object.keys(s)])].filter((k) => k !== 'known_cooldown' && k in s);

  $('#settings-form').innerHTML = keys.map((k) => {
    const v = s[k];
    const cfg = SETTING_LABELS[k] || [k, 1, ''];
    const help = cfg[2] ? `<small style="display:block; color:var(--muted); font-size:.74rem; margin-top:2px;">${cfg[2]}</small>` : '';
    return `<label style="display:block; margin-bottom:12px;">
      <span style="font-weight:600; font-size:.85rem;">${cfg[0]}</span>
      <input type="number" step="${cfg[1] || 1}" id="set-${k}" data-key="${k}" value="${v}" style="width:100%; margin-top:4px;">
      ${help}
    </label>`;
  }).join('');
}
$('#btn-save-settings').onclick = async () => {
  const body = {};
  $$('#settings-form input').forEach((i) => (body[i.dataset.key] = Number(i.value)));
  if (body.known_cooldown_min !== undefined) {
    body.known_cooldown = Math.round(body.known_cooldown_min * 60);
  }
  await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  logAudit('Ajustes actualizados', 'Parámetros de reconocimiento modificados');
  $('#s-msg').textContent = '✔ Ajustes guardados correctamente';
  $('#s-msg').className = 'msg ok';
  setTimeout(() => { if ($('#s-msg')) $('#s-msg').textContent = ''; }, 4000);
};

// ---------- Gestión de Roles y Permisos (RBAC) ----------
const ROLES = {
  admin: {
    name: 'Administrador',
    icon: '🛡️',
    color: '#facc15',
    rank: 0,
    allowedViews: ['monitor', 'persons', 'events', 'cameras', 'settings', 'requests', 'audit'],
    canEnroll: true,
    canDirectEdit: true,
    canDirectDelete: true,
    canPetitions: true,
    canManageCameras: true
  },
  analista: {
    name: 'Analista',
    icon: '📊',
    color: '#a855f7',
    rank: 1,
    allowedViews: ['persons', 'events', 'requests'],
    canEnroll: true,
    canDirectEdit: false,
    canDirectDelete: false,
    canPetitions: false,
    canManageCameras: false
  },
  operador: {
    name: 'Operador',
    icon: '',
    color: '#38bdf8',
    rank: 2,
    allowedViews: ['monitor', 'events', 'cameras', 'requests'],
    canEnroll: false,
    canDirectEdit: false,
    canDirectDelete: false,
    canPetitions: false,
    canManageCameras: false
  }
};
let rolesCatalog = [];
let currentRole = localStorage.getItem('sentinel_user_role') || '';
let appBooted = false;

function setAuthLocked(locked) {
  document.body.classList.toggle('auth-locked', locked);
  const gate = $('#auth-gate');
  if (gate) gate.classList.toggle('hidden', !locked);
  if (locked) {
    if ($('#gate-username')) $('#gate-username').value = '';
    if ($('#gate-password')) $('#gate-password').value = '';
    if ($('#gate-msg')) {
      $('#gate-msg').textContent = '';
      $('#gate-msg').className = 'msg';
    }
    setTimeout(() => $('#gate-username')?.focus(), 50);
  }
}

async function bootAppData() {
  if (appBooted) return;
  appBooted = true;
  initGridControls();
  initEventTabs();
  await loadCameras();
  loadStats();
  connectWS();
  (await api('/api/events?limit=20')).reverse().forEach(addFeed);
  setInterval(loadCameras, 3000);
  setInterval(loadStats, 15000);
  setInterval(updatePetitionsBadge, 20000);
}

function applyRole(role) {
  if (!ROLES[role]) role = 'admin';
  currentRole = role;
  localStorage.setItem('sentinel_user_role', role);

  const r = ROLES[role];
  const savedName = localStorage.getItem('sentinel_user_name');
  if ($('#user-role-label')) $('#user-role-label').textContent = savedName || r.name;
  if ($('#user-role-icon')) $('#user-role-icon').textContent = r.icon;
  const statusEl = $('.user-role-status');
  if (statusEl) {
    statusEl.textContent = 'En línea';
    statusEl.classList.remove('offline');
  }
  if ($('#user-role-selector')) $('#user-role-selector').value = role;
  if ($('#menu-roles')) $('#menu-roles').style.display = role === 'admin' ? '' : 'none';
  if ($('#menu-role-manager')) $('#menu-role-manager').style.display = role === 'admin' ? '' : 'none';

  // Visibilidad de pestañas de navegación según permisos del rol
  const navMonitor = $('#nav-monitor');
  const navPersons = $('#nav-persons');
  const navCameras = $('#nav-cameras');
  const navSettings = $('#nav-settings');
  const navRequests = $('#nav-requests');
  const navAudit = $('#nav-audit');
  if (navMonitor) navMonitor.style.display = r.allowedViews.includes('monitor') ? '' : 'none';
  if (navPersons) navPersons.style.display = r.allowedViews.includes('persons') ? '' : 'none';
  if (navCameras) navCameras.style.display = r.allowedViews.includes('cameras') ? '' : 'none';
  if (navSettings) navSettings.style.display = r.allowedViews.includes('settings') ? '' : 'none';
  if (navRequests) navRequests.style.display = r.allowedViews.includes('requests') ? '' : 'none';
  if (navAudit) navAudit.style.display = r.allowedViews.includes('audit') ? '' : 'none';

  // En la vista de trabajadores, el operador no puede ingresar nuevos trabajadores
  const enrollPanel = document.querySelector('#view-persons .two-col > .panel:first-child');
  const personsCol = document.querySelector('#view-persons .two-col');
  if (enrollPanel && personsCol) {
    if (!r.canEnroll) {
      enrollPanel.style.display = 'none';
      personsCol.style.gridTemplateColumns = '1fr';
    } else {
      enrollPanel.style.display = '';
      personsCol.style.gridTemplateColumns = '';
    }
  }

  // En la vista de cámaras, solo el administrador puede agregar/editar/eliminar/detectar cámaras
  const addCamPanel = document.querySelector('#view-cameras .two-col > .panel:first-child');
  const camerasCol = document.querySelector('#view-cameras .two-col');
  const tabCamDiscover = $('#tab-cam-discover');
  if (addCamPanel && camerasCol) {
    if (!r.canManageCameras) {
      addCamPanel.style.display = 'none';
      camerasCol.style.gridTemplateColumns = '1fr';
      editingCamId = null;
      if (tabCamDiscover) tabCamDiscover.style.display = 'none';
      if ($('#tab-cam-list')) $('#tab-cam-list').classList.add('active');
      if (tabCamDiscover) tabCamDiscover.classList.remove('active');
      if ($('#cam-panel-list')) $('#cam-panel-list').style.display = 'block';
      if ($('#cam-panel-discover')) $('#cam-panel-discover').style.display = 'none';
    } else {
      addCamPanel.style.display = '';
      camerasCol.style.gridTemplateColumns = '';
      if (tabCamDiscover) tabCamDiscover.style.display = '';
    }
  }

  // Si la vista actual no está permitida para este rol, redirigir a la primera vista permitida
  if (!r.allowedViews.includes(currentView)) {
    show(r.allowedViews[0] || 'monitor');
  }

  // Refrescar vistas activas con los permisos correspondientes
  if (currentView === 'persons') loadPersons();
  if (currentView === 'events') loadEvents();
  if (currentView === 'cameras') renderCamList();
  if (currentView === 'requests') loadPetitions();
  if (currentView === 'audit') loadAudit();

  if (r.canPetitions || role === 'analista' || role === 'operador') {
    updatePetitionsBadge();
  }
}

// ---------- Modales de Solicitud de Analista ----------
window.openAnalystRequestModal = async (pid) => {
  try {
    const p = await api(`/api/persons/${pid}`);
    $('#arm-person-id').value = p.id;
    $('#arm-name').value = p.name || '';
    $('#arm-ficha').value = p.ficha || '';
    $('#arm-cedula').value = p.cedula || '';
    $('#arm-gerencia').value = p.gerencia || '';
    $('#arm-departamento').value = p.departamento || '';
    $('#arm-cargo').value = p.cargo || '';
    $('#arm-turno').value = p.turno || p.turno_entrada || 'Turno A';
    $('#arm-motivo').value = '';
    $('#arm-msg').textContent = '';
    $('#arm-msg').className = 'msg';
    $('#analyst-request-modal').classList.remove('hidden');
    lockBodyScroll(true);
    $('#arm-name').focus();
  } catch (err) {
    alert('Error cargando datos del trabajador: ' + err.message);
  }
};
function closeAnalystRequestModal() {
  $('#analyst-request-modal').classList.add('hidden');
  lockBodyScroll(false);
}

window.openAnalystDeleteModal = async (pid) => {
  try {
    const p = await api(`/api/persons/${pid}`);
    $('#adm-person-id').value = p.id;
    $('#adm-person-name').value = p.name || '';
    $('#adm-worker-info').textContent = `Trabajador: ${p.name} (Ficha: ${p.ficha || 'S/F'}, Cédula: ${p.cedula || 'S/C'})`;
    $('#adm-motivo').value = '';
    $('#adm-msg').textContent = '';
    $('#adm-msg').className = 'msg';
    $('#analyst-delete-modal').classList.remove('hidden');
    lockBodyScroll(true);
    $('#adm-motivo').focus();
  } catch (err) {
    alert('Error cargando datos del trabajador: ' + err.message);
  }
};
function closeAnalystDeleteModal() {
  $('#analyst-delete-modal').classList.add('hidden');
  lockBodyScroll(false);
}

// ---------- Modal de Solicitud de Revisión de Desconocido (Operador) ----------
window.openOperatorReviewModal = (snapshot, eventId, cameraName, timeStr) => {
  $('#orm-snapshot').value = snapshot || '';
  $('#orm-event-id').value = eventId || 0;
  $('#orm-cam-name').value = cameraName || '';
  $('#orm-ts').value = timeStr || '';
  $('#orm-preview-img').src = snapshot ? `/snapshots/${snapshot}` : '';
  $('#orm-camera-name').textContent = cameraName || 'Cámara';
  $('#orm-time').textContent = timeStr || new Date().toLocaleTimeString('es');
  $('#orm-motivo').value = '';
  $('#orm-msg').textContent = '';
  $('#orm-msg').className = 'msg';
  $('#operator-review-modal').classList.remove('hidden');
  lockBodyScroll(true);
  $('#orm-motivo').focus();
};
function closeOperatorReviewModal() {
  $('#operator-review-modal').classList.add('hidden');
  lockBodyScroll(false);
}

// Inscribir directamente desde una petición de revisión (Administrador)
window.openEnrollFromPetition = (snapshot, eventId, cameraName, timeStr, petitionId) => {
  openEnrollUnknown(snapshot, eventId, cameraName, timeStr);
  const btnSave = $('#btn-eu-save');
  if (btnSave) {
    const originalSave = btnSave.onclick;
    btnSave.onclick = async () => {
      await originalSave();
      if (petitionId) {
        try {
          await api(`/api/peticiones/${petitionId}/responder`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              estado: 'aprobada',
              respondido_por: 'Administrador',
              respuesta_notas: 'Trabajador registrado formalmente en nómina'
            })
          });
          loadPetitions();
          updatePetitionsBadge();
        } catch {}
      }
    };
  }
};

// ---------- Módulo de Peticiones y Autorizaciones ----------
let currentPetitionFilter = 'todas';

function isPetitionForRole(p, role) {
  if (role === 'analista') return p.tipo === 'modificar_trabajador' || p.tipo === 'eliminar_trabajador';
  if (role === 'operador') return p.tipo === 'revisar_desconocido';
  return true;
}

function getPetitionSeenTs(role) {
  return Number(localStorage.getItem(`sentinel_req_seen_${role}`) || '0');
}

function markPetitionResponsesSeen(list, role) {
  if (role !== 'analista' && role !== 'operador') return;
  let maxTs = getPetitionSeenTs(role);
  for (const p of list) {
    if (p.estado !== 'pendiente' && p.respondido_at && p.respondido_at > maxTs) {
      maxTs = p.respondido_at;
    }
  }
  if (maxTs > 0) {
    localStorage.setItem(`sentinel_req_seen_${role}`, String(maxTs));
  }
}

async function loadPetitions() {
  try {
    const rawList = await api('/api/peticiones');
    const list = rawList.filter((p) => isPetitionForRole(p, currentRole));
    if (currentView === 'requests') {
      markPetitionResponsesSeen(list, currentRole);
      updatePetitionsBadge();
    }
    const reqDate = $('#req-date-filter')?.value || '';
    const filtered = list.filter((p) => {
      if (currentPetitionFilter !== 'todas' && p.estado !== currentPetitionFilter) return false;
      if (reqDate) {
        const dt = new Date(p.created_at * 1000);
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, '0');
        const d = String(dt.getDate()).padStart(2, '0');
        if (`${y}-${m}-${d}` !== reqDate) return false;
      }
      return true;
    });

    const tbody = $('#peticiones-tbody');
    const emptyEl = $('#peticiones-empty');
    if (!tbody) return;

    if (!filtered.length) {
      tbody.innerHTML = '';
      if (emptyEl) emptyEl.style.display = 'block';
    } else {
      if (emptyEl) emptyEl.style.display = 'none';
      tbody.innerHTML = filtered.map((p) => {
        let detHtml = '-';
        let personHtml = `<strong>${esc(p.person_name)}</strong><br><small style="color:var(--muted);">ID: ${p.person_id}</small>`;
        let tipoBadge = '';
        let d = {};
        try { d = JSON.parse(p.detalles_json); } catch {}

        if (p.tipo === 'modificar_trabajador') {
          tipoBadge = `<span style="color:var(--text); font-weight:600;">Modificación</span>`;
          const changes = [];
          if (d.name) changes.push(`Nombre: <b>${esc(d.name)}</b>`);
          if (d.ficha) changes.push(`Ficha: ${esc(d.ficha)}`);
          if (d.cedula) changes.push(`Cédula: ${esc(d.cedula)}`);
          if (d.gerencia) changes.push(`Gerencia: ${esc(d.gerencia)}`);
          if (d.cargo) changes.push(`Cargo: ${esc(d.cargo)}`);
          if (d.turno) changes.push(`Turno: ${esc(d.turno)}`);
          detHtml = `<div style="font-size:0.8rem; line-height:1.4;">${changes.join(' · ')}</div>`;
        } else if (p.tipo === 'eliminar_trabajador') {
          tipoBadge = `<span style="color:var(--text); font-weight:600;">Eliminación</span>`;
          detHtml = `<span style="color:var(--danger); font-size:0.8rem; font-weight:600;">Solicitud de desincorporación y borrado</span>`;
        } else if (p.tipo === 'revisar_desconocido') {
          tipoBadge = `<span style="color:var(--text); font-weight:600;">Desconocido</span>`;
          const imgEl = d.snapshot ? `<a href="/snapshots/${esc(d.snapshot)}" target="_blank" title="Ver captura"><img src="/snapshots/${esc(d.snapshot)}" style="width:38px; height:38px; border-radius:6px; object-fit:cover; vertical-align:middle; margin-right:8px; border:1px solid var(--border);"></a>` : '';
          personHtml = `<div style="display:flex; align-items:center;">${imgEl}<div><strong>Desconocido</strong><br><small style="color:var(--muted);">${esc(d.camera_name || '')}</small></div></div>`;
          detHtml = `<div style="font-size:0.8rem; line-height:1.4;">Cámara: <b>${esc(d.camera_name || '-')}</b><br>Hora: <span style="color:#38bdf8;">${esc(d.time_str || '-')}</span></div>`;
        }

        const statusPill = `<span class="status-pill ${p.estado}">${p.estado}</span>`;

        let actionHtml = '';
        if (p.estado === 'pendiente' && currentRole === 'admin') {
          if (p.tipo === 'revisar_desconocido') {
            actionHtml = `
              <div class="action-btn-group">
                <button type="button" class="btn-req-action btn-req-approve" onclick="responderPeticion(${p.id}, 'aprobada')" title="Marcar como revisado">✔ Atendido</button>
                <button type="button" class="btn-req-action btn-req-enroll" onclick="openEnrollFromPetition('${esc(d.snapshot || '')}', ${d.event_id || 0}, '${esc(d.camera_name || '')}', '${esc(d.time_str || '')}', ${p.id})" title="Registrar trabajador en nómina">➕ Registrar</button>
                <button type="button" class="btn-req-action btn-req-reject" onclick="responderPeticion(${p.id}, 'rechazada')" title="Descartar solicitud">✕ Descartar</button>
              </div>`;
          } else {
            actionHtml = `
              <div class="action-btn-group">
                <button type="button" class="btn-req-action btn-req-approve" onclick="responderPeticion(${p.id}, 'aprobada')">✔ Aprobar</button>
                <button type="button" class="btn-req-action btn-req-reject" onclick="responderPeticion(${p.id}, 'rechazada')">✕ Rechazar</button>
              </div>`;
          }
        } else if (p.respondido_por) {
          actionHtml = `<small style="color:var(--muted); font-size:0.75rem;">Resp: ${esc(p.respondido_por)}</small>`;
        } else {
          actionHtml = `<span style="color:var(--muted); font-size:0.8rem;">-</span>`;
        }

        const solicitanteRole = `<span style="color:var(--text); font-weight:600;">${esc(p.solicitante)}</span>`;
        const solicitanteUser = p.solicitante_usuario
          ? `<div style="color:var(--muted); font-size:0.78rem; margin-top:2px;">${esc(p.solicitante_usuario)}</div>`
          : '';
        const solicitanteBadge = `${solicitanteRole}${solicitanteUser}`;

        return `<tr>
          <td style="white-space:nowrap; font-size:0.8rem;">${fmt(p.created_at)}</td>
          <td>${solicitanteBadge}</td>
          <td>${tipoBadge}</td>
          <td>${personHtml}</td>
          <td>${detHtml}</td>
          <td style="max-width:220px; font-size:0.8rem; color:var(--text);">${esc(p.motivo || 'Sin justificación')}</td>
          <td>${statusPill}</td>
          <td style="text-align:right;">${actionHtml}</td>
        </tr>`;
      }).join('');
    }
  } catch (err) {
    console.error('Error cargando peticiones:', err);
  }
}

window.responderPeticion = async (pid, estado) => {
  const accion = estado === 'aprobada' ? 'aprobar y aplicar los cambios de' : 'rechazar';
  if (!confirm(`¿Está seguro de ${accion} esta petición?`)) return;
  try {
    await api(`/api/peticiones/${pid}/responder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        estado,
        respondido_por: localStorage.getItem('sentinel_username') || localStorage.getItem('sentinel_user_name') || 'Administrador'
      })
    });
    loadPetitions();
    updatePetitionsBadge();
    loadPersons();
    loadStats();
  } catch (err) {
    alert('Error al responder petición: ' + err.message);
  }
};

async function updatePetitionsBadge() {
  try {
    const badge = $('#badge-requests-count');
    if (!badge) return;
    let count = 0;
    if (currentRole === 'admin') {
      const list = await api('/api/peticiones?estado=pendiente');
      count = list.length;
    } else if (currentRole === 'analista' || currentRole === 'operador') {
      const rawList = await api('/api/peticiones');
      const seenTs = getPetitionSeenTs(currentRole);
      count = rawList.filter((p) =>
        isPetitionForRole(p, currentRole) &&
        p.estado !== 'pendiente' &&
        (p.respondido_at || 0) > seenTs
      ).length;
    }
    if (count > 0) {
      badge.textContent = count;
      badge.style.display = 'inline-flex';
    } else {
      badge.style.display = 'none';
    }
  } catch {}
}

// ---------- Módulo de Auditoría y Conexiones ----------
async function logAudit(accion, detalles = '', overrideRole = null) {
  try {
    const rKey = overrideRole || currentRole;
    const rName = ROLES[rKey]?.name || rKey;
    const savedUsername = localStorage.getItem('sentinel_username') || localStorage.getItem('sentinel_user_name') || rName;
    await fetch('/api/auditoria', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rol: rName,
        usuario: savedUsername,
        accion,
        detalles
      })
    });
  } catch {}
}

let lastAuditRows = [];
async function loadAudit() {
  try {
    const df = $('#audit-date-from')?.value || '';
    const dt = $('#audit-date-to')?.value || '';
    const rol = $('#audit-role-filter')?.value || 'todos';
    const q = $('#audit-search')?.value.trim() || '';

    const params = new URLSearchParams();
    if (df) params.append('date_from', df);
    if (dt) params.append('date_to', dt);
    if (rol && rol !== 'todos') params.append('rol', rol);
    if (q) params.append('q', q);

    const list = await api(`/api/auditoria?${params.toString()}`);
    lastAuditRows = list;

    const tbody = $('#auditoria-tbody');
    const emptyEl = $('#auditoria-empty');
    if (!tbody) return;

    if (!list.length) {
      tbody.innerHTML = '';
      if (emptyEl) emptyEl.style.display = 'block';
    } else {
      if (emptyEl) emptyEl.style.display = 'none';
      tbody.innerHTML = list.map((a) => {
        let rolBadge = `<span style="font-weight:600;">${esc(a.rol)}</span>`;
        if (a.rol === 'Administrador') {
          rolBadge = `<span style="color:#38bdf8; font-weight:600;">Administrador</span>`;
        } else if (a.rol === 'Analista') {
          rolBadge = `<span style="color:#c084fc; font-weight:600;">Analista</span>`;
        } else if (a.rol === 'Operador') {
          rolBadge = `<span style="color:#fbbf24; font-weight:600;">Operador</span>`;
        }

        const isSession = (a.accion || '').toLowerCase().includes('sesión') || (a.accion || '').toLowerCase().includes('conexión') || (a.accion || '').toLowerCase().includes('rol');
        const accionBadge = isSession
          ? `<span style="color:#4ade80; font-weight:600;">${esc(a.accion)}</span>`
          : `<span style="color:var(--text); font-weight:600;">${esc(a.accion)}</span>`;

        return `<tr>
          <td style="white-space:nowrap; font-size:0.82rem; color:var(--muted);">${fmt(a.created_at)}</td>
          <td style="white-space:nowrap;">${rolBadge}</td>
          <td style="white-space:nowrap;"><strong>${esc(a.usuario)}</strong></td>
          <td style="white-space:nowrap;">${accionBadge}</td>
          <td style="font-size:0.84rem; color:var(--text);">${esc(a.detalles || '-')}</td>
        </tr>`;
      }).join('');
    }
  } catch (err) {
    console.error('Error cargando auditoría:', err);
  }
}

function exportAuditCSV() {
  if (!lastAuditRows.length) return alert('No hay registros para exportar.');
  const headers = ['ID', 'Fecha/Hora', 'Fecha', 'Rol', 'Usuario', 'Accion', 'Detalles'];
  const csvRows = [headers.join(',')];
  lastAuditRows.forEach((r) => {
    const row = [
      r.id,
      `"${fmt(r.created_at).replace(/"/g, '""')}"`,
      `"${(r.date_str || '').replace(/"/g, '""')}"`,
      `"${(r.rol || '').replace(/"/g, '""')}"`,
      `"${(r.usuario || '').replace(/"/g, '""')}"`,
      `"${(r.accion || '').replace(/"/g, '""')}"`,
      `"${(r.detalles || '').replace(/"/g, '""')}"`
    ];
    csvRows.push(row.join(','));
  });
  const blob = new Blob(['\uFEFF' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `auditoria_sentinel_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function initRoleManagement() {
  // Selector rápido de roles para pruebas inmediatas
  const roleSel = $('#user-role-selector');
  if (roleSel) {
    roleSel.addEventListener('change', (e) => {
      const newRole = e.target.value;
      applyRole(newRole);
      logAudit('Cambio / Conexión de rol', `Usuario conectado/cambiado a ${ROLES[newRole]?.name || newRole}`, newRole);
    });
  }

  // Menú desplegable de la llave (Iniciar/Cambiar sesión y Cerrar sesión)
  const keyBtn = $('#btn-open-login');
  const keyMenu = $('#auth-key-menu');
  const closeKeyMenu = () => {
    if (keyMenu) keyMenu.classList.add('hidden');
    if (keyBtn) keyBtn.setAttribute('aria-expanded', 'false');
  };

  function openLoginModal() {
    closeKeyMenu();
    if ($('#login-username')) $('#login-username').value = '';
    $('#login-password').value = '';
    $('#login-msg').textContent = '';
    $('#login-msg').className = 'msg';
    $('#auth-login-modal').classList.remove('hidden');
    lockBodyScroll(true);
    $('#login-username')?.focus();
  }
  function closeLoginModal() {
    $('#auth-login-modal').classList.add('hidden');
    lockBodyScroll(false);
  }
  function logoutSession() {
    closeKeyMenu();
    const prevRole = currentRole;
    logAudit('Cierre de sesión', `Sesión cerrada para el rol ${ROLES[prevRole]?.name || prevRole}`, prevRole);
    localStorage.removeItem('sentinel_user_role');
    localStorage.removeItem('sentinel_user_name');
    localStorage.removeItem('sentinel_username');
    sendPresence();
    currentRole = '';
    setAuthLocked(true);
  }

  // Pantalla de acceso inicial (#auth-gate)
  if ($('#btn-gate-submit')) {
    $('#btn-gate-submit').onclick = async () => {
      const username = $('#gate-username').value.trim();
      const password = $('#gate-password').value.trim();
      const msgEl = $('#gate-msg');
      if (!username || !password) {
        msgEl.textContent = 'Ingrese su nombre de usuario y contraseña';
        msgEl.className = 'msg err';
        return;
      }
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });
        const role = res.role;
        if (res.username) localStorage.setItem('sentinel_username', res.username);
        else localStorage.removeItem('sentinel_username');
        sendPresence();
        if (res.user_name) localStorage.setItem('sentinel_user_name', res.user_name);
        else localStorage.removeItem('sentinel_user_name');
        msgEl.textContent = `✔ Acceso verificado como ${res.user_name || ROLES[role]?.name || role}`;
        msgEl.className = 'msg ok';
        setTimeout(async () => {
          setAuthLocked(false);
          applyRole(role);
          await bootAppData();
        }, 350);
      } catch (err) {
        msgEl.textContent = '✖ ' + err.message;
        msgEl.className = 'msg err';
      }
    };
  }
  $('#gate-username')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#gate-password')?.focus();
  });
  $('#gate-password')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-gate-submit')?.click();
  });

  // Modal de Roles y Usuarios (solo Administrador)
  function evaluatePasswordStrength(pw) {
    if (!pw) return { valid: false, level: '', label: 'Seguridad: — (alfanumérica, mín. 4 caracteres)' };
    if (!/^[A-Za-z0-9]+$/.test(pw)) {
      return { valid: false, level: 'baja', label: '✖ Solo se permiten letras y números (alfanumérica)' };
    }
    if (pw.length < 4) {
      return { valid: false, level: 'baja', label: 'Seguridad: Baja (mínimo 4 caracteres)' };
    }
    const hasLetter = /[A-Za-z]/.test(pw);
    const hasDigit = /[0-9]/.test(pw);
    if (pw.length >= 8 && hasLetter && hasDigit) {
      return { valid: true, level: 'segura', label: 'Seguridad: Segura (8+ caracteres con letras y números)' };
    }
    if (pw.length >= 6 && hasLetter && hasDigit) {
      return { valid: true, level: 'media', label: 'Seguridad: Media (6–7 caracteres alfanuméricos)' };
    }
    return { valid: true, level: 'baja', label: 'Seguridad: Baja (4+ caracteres; usa 8+ letras y números para Segura)' };
  }

  function updatePasswordStrengthUI() {
    const pw = $('#ru-password')?.value || '';
    const info = evaluatePasswordStrength(pw);
    const bar = $('#ru-strength-bar');
    const lbl = $('#ru-strength-label');
    if (bar) {
      bar.className = 'pw-strength-fill' + (info.level ? ` ${info.level}` : '');
    }
    if (lbl) lbl.textContent = info.label;
  }

  let rolesUsersCache = [];

  function resetRoleUserForm() {
    if ($('#ru-edit-id')) $('#ru-edit-id').value = '';
    if ($('#ru-form-title')) $('#ru-form-title').textContent = 'Registrar nuevo usuario';
    if ($('#btn-ru-submit')) $('#btn-ru-submit').textContent = 'Registrar usuario';
    $('#btn-ru-cancel-edit')?.classList.add('hidden');
    if ($('#ru-nombre')) $('#ru-nombre').value = '';
    if ($('#ru-apellido')) $('#ru-apellido').value = '';
    if ($('#ru-username')) $('#ru-username').value = '';
    if ($('#ru-rol')) $('#ru-rol').value = 'operador';
    if ($('#ru-telefono')) $('#ru-telefono').value = '';
    if ($('#ru-correo')) $('#ru-correo').value = '';
    if ($('#ru-password')) {
      $('#ru-password').value = '';
      $('#ru-password').type = 'password';
    }
    if ($('#ru-password-confirm')) {
      $('#ru-password-confirm').value = '';
      $('#ru-password-confirm').type = 'password';
    }
    $$('.toggle-pw-btn').forEach((btn) => { btn.textContent = 'Mostrar'; });
    updatePasswordStrengthUI();
  }

  $$('.toggle-pw-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $(`#${btn.dataset.target}`);
      if (!input) return;
      const showPw = input.type === 'password';
      input.type = showPw ? 'text' : 'password';
      btn.textContent = showPw ? 'Ocultar' : 'Mostrar';
    });
  });

  function renderRolesUsers() {
    const box = $('#roles-users-list');
    if (!box) return;
    if (!rolesUsersCache.length) {
      box.innerHTML = '<p class="hint">Aún no hay usuarios registrados.</p>';
      return;
    }
    const q = ($('#ru-search')?.value || '').trim().toLowerCase();
    const filtered = q
      ? rolesUsersCache.filter((u) => `${u.nombre || ''} ${u.apellido || ''} ${u.username || ''}`.toLowerCase().includes(q))
      : [...rolesUsersCache];
    if (!filtered.length) {
      box.innerHTML = '<p class="hint">No se encontraron usuarios con ese nombre.</p>';
      return;
    }
    const getRoleRank = (slug) => {
      if (slug === 'admin') return -1;
      return ROLES[slug]?.rank ?? 999;
    };
    filtered.sort((a, b) => {
      const ra = getRoleRank(a.rol);
      const rb = getRoleRank(b.rol);
      if (ra !== rb) return ra - rb;
      return `${a.nombre || ''} ${a.apellido || ''}`.localeCompare(`${b.nombre || ''} ${b.apellido || ''}`, 'es');
    });
    box.innerHTML = filtered.map((u) => {
      const roleObj = ROLES[u.rol];
      const roleLabel = roleObj?.name || u.rol;
      const roleColor = roleObj?.color || '#38bdf8';
      const uname = u.username ? ` <span style="color:var(--accent); font-weight:500;">@${esc(u.username)}</span>` : '';
      const contact = [u.telefono ? `Tel: ${esc(u.telefono)}` : '', u.correo ? esc(u.correo) : ''].filter(Boolean).join(' · ');
      const hasPlain = Boolean(u.password_plain);
      const maskedPw = hasPlain ? '*'.repeat(u.password_plain.length) : '';
      const pwHtml = hasPlain
        ? `<span class="pw-reveal-wrap"><span class="pw-mask" id="ru-pw-text-${u.id}" data-masked="${esc(maskedPw)}" data-plain="${esc(u.password_plain)}">${esc(maskedPw)}</span><button type="button" class="btn-pw-hold" data-pw-target="ru-pw-text-${u.id}" title="Mantener presionado para ver contraseña" aria-label="Mantener presionado para ver contraseña">👁️</button></span>`
        : '<span style="opacity:.6;">(sin respaldo)</span>';
      const isOnline = Boolean(u.username && onlineUsers.has(u.username.toLowerCase()));
      return `<div class="role-user-card">
        <div class="role-user-main">
          <span class="dot ${isOnline ? 'on' : ''}" title="${isOnline ? 'Conectado' : 'Desconectado'}"></span>
          <div>
            <strong>${esc(u.nombre)} ${esc(u.apellido)}${uname}</strong>
            <small>Clave ${esc(u.password_level)} - ${pwHtml}</small>
            ${contact ? `<small>${contact}</small>` : ''}
          </div>
        </div>
        <div class="role-user-role-col">
          <span class="role-hierarchy-badge" style="color:${esc(roleColor)}; margin-right:0;">${esc(roleLabel)}</span>
        </div>
        <div class="role-user-actions">
          <button type="button" class="btn sm" onclick="editRoleUser(${u.id})">Modificar</button>
          <button type="button" class="btn danger sm" onclick="deleteRoleUser(${u.id})">Eliminar</button>
        </div>
      </div>`;
    }).join('');

    box.querySelectorAll('.btn-pw-hold').forEach((btn) => {
      const target = document.getElementById(btn.dataset.pwTarget);
      if (!target) return;
      const reveal = () => { target.textContent = target.dataset.plain || ''; };
      const hide = () => { target.textContent = target.dataset.masked || ''; };
      btn.addEventListener('pointerdown', (e) => { e.preventDefault(); reveal(); });
      btn.addEventListener('pointerup', hide);
      btn.addEventListener('pointerleave', hide);
      btn.addEventListener('pointercancel', hide);
      btn.addEventListener('blur', hide);
      btn.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); reveal(); }
      });
      btn.addEventListener('keyup', hide);
    });
  }

  window.refreshRolesUsersPresence = renderRolesUsers;
  $('#ru-search')?.addEventListener('input', renderRolesUsers);

  async function loadRolesUsers() {
    const box = $('#roles-users-list');
    if (!box) return;
    try {
      const [users, onlineRes] = await Promise.all([
        api('/api/usuarios'),
        api('/api/usuarios/online').catch(() => null)
      ]);
      if (onlineRes && Array.isArray(onlineRes.users)) {
        onlineUsers = new Set(onlineRes.users.map((u) => String(u).toLowerCase()));
      }
      rolesUsersCache = users;
      renderRolesUsers();
    } catch (err) {
      box.innerHTML = `<p class="hint">Error cargando usuarios: ${esc(err.message)}</p>`;
    }
  }

  function setRoleFormOpen(open) {
    const panel = $('#roles-form-panel');
    const grid = $('#roles-screen-grid');
    if (panel) panel.classList.toggle('hidden', !open);
    if (grid) grid.classList.toggle('form-collapsed', !open);
  }

  window.editRoleUser = (uid) => {
    const u = rolesUsersCache.find((x) => x.id === uid);
    if (!u) return;
    setRoleFormOpen(true);
    $('#ru-edit-id').value = String(u.id);
    $('#ru-form-title').textContent = `Modificar usuario (@${u.username || u.nombre})`;
    $('#btn-ru-submit').textContent = 'Guardar cambios';
    $('#btn-ru-cancel-edit')?.classList.remove('hidden');
    $('#ru-nombre').value = u.nombre || '';
    $('#ru-apellido').value = u.apellido || '';
    $('#ru-username').value = u.username || '';
    $('#ru-rol').value = u.rol || 'operador';
    $('#ru-telefono').value = u.telefono || '';
    $('#ru-correo').value = u.correo || '';
    $('#ru-password').value = '';
    $('#ru-password-confirm').value = '';
    $('#ru-msg').textContent = 'Deje la contraseña vacía si desea mantener la actual.';
    $('#ru-msg').className = 'msg';
    updatePasswordStrengthUI();
  };

  window.deleteRoleUser = async (uid) => {
    if (!confirm('¿Eliminar este usuario del sistema?')) return;
    await api(`/api/usuarios/${uid}`, { method: 'DELETE' });
    if ($('#ru-edit-id')?.value === String(uid)) {
      resetRoleUserForm();
      setRoleFormOpen(false);
    }
    await loadRolesUsers();
    if (typeof window.loadRolesCatalog === 'function') window.loadRolesCatalog();
  };

  function openRolesScreen() {
    closeKeyMenu();
    if (currentRole !== 'admin') return;
    resetRoleUserForm();
    setRoleFormOpen(false);
    $('#ru-msg').textContent = '';
    $('#ru-msg').className = 'msg';
    if ($('#ru-list-msg')) {
      $('#ru-list-msg').textContent = '';
      $('#ru-list-msg').className = 'msg';
    }
    document.body.classList.add('roles-mode');
    $('#roles-screen')?.classList.remove('hidden');
    loadRolesUsers();
  }
  function closeRolesScreen() {
    document.body.classList.remove('roles-mode');
    $('#roles-screen')?.classList.add('hidden');
  }

  if ($('#menu-roles')) $('#menu-roles').onclick = openRolesScreen;
  if ($('#btn-roles-back')) $('#btn-roles-back').onclick = closeRolesScreen;

  // ---------- Gestión de Roles y Privilegios (Pantalla tipo Discord) ----------
  function syncRoleSelects() {
    const ordered = rolesCatalog.length
      ? rolesCatalog
      : Object.entries(ROLES).map(([slug, r]) => ({ slug, name: r.name }));
    const ruSel = $('#ru-rol');
    if (ruSel) {
      const prev = ruSel.value || 'operador';
      ruSel.innerHTML = ordered.map((r) => `<option value="${esc(r.slug)}">${esc(r.name)}</option>`).join('');
      if ([...ruSel.options].some((o) => o.value === prev)) ruSel.value = prev;
    }
    const topSel = $('#user-role-selector');
    if (topSel) {
      const prevTop = topSel.value || currentRole;
      topSel.innerHTML = ordered.map((r) => `<option value="${esc(r.slug)}">${esc(r.name)}</option>`).join('');
      if ([...topSel.options].some((o) => o.value === prevTop)) topSel.value = prevTop;
    }
  }

  async function loadRolesCatalog() {
    try {
      const list = await api('/api/roles');
      if (!Array.isArray(list) || !list.length) return;
      rolesCatalog = list;
      Object.keys(ROLES).forEach((k) => {
        if (!list.some((r) => r.slug === k)) delete ROLES[k];
      });
      list.forEach((r) => {
        const p = r.permissions || {};
        ROLES[r.slug] = {
          name: r.name,
          icon: r.slug === 'admin' ? '🛡️' : (r.slug === 'analista' ? '📊' : ''),
          color: r.color || '#38bdf8',
          rank: r.rank ?? 99,
          allowedViews: Array.isArray(p.allowedViews) ? p.allowedViews : ['monitor'],
          canEnroll: Boolean(p.canEnroll),
          canDirectEdit: Boolean(p.canDirectEdit),
          canDirectDelete: Boolean(p.canDirectDelete),
          canPetitions: Boolean(p.canPetitions),
          canManageCameras: Boolean(p.canManageCameras),
        };
      });
      syncRoleSelects();
      if (currentRole && ROLES[currentRole]) applyRole(currentRole);
      if (!$('#role-manager-screen')?.classList.contains('hidden')) renderRoleManagerList();
      if (!$('#roles-screen')?.classList.contains('hidden')) renderRolesUsers();
    } catch (err) {
      console.error('Error cargando catálogo de roles:', err);
      try {
        const users = await api('/api/usuarios').catch(() => []);
        const counts = {};
        (users || []).forEach((u) => {
          const key = String(u.rol || '').toLowerCase();
          counts[key] = (counts[key] || 0) + 1;
        });
        rolesCatalog = Object.entries(ROLES).map(([slug, r], idx) => ({
          id: idx + 1,
          slug,
          name: r.name,
          color: r.color || '#38bdf8',
          rank: r.rank ?? idx,
          is_system: true,
          permissions: {
            allowedViews: r.allowedViews || [],
            canEnroll: Boolean(r.canEnroll),
            canDirectEdit: Boolean(r.canDirectEdit),
            canDirectDelete: Boolean(r.canDirectDelete),
            canPetitions: Boolean(r.canPetitions),
            canManageCameras: Boolean(r.canManageCameras),
          },
          member_count: counts[slug] || 0,
        }));
        syncRoleSelects();
        if (!$('#role-manager-screen')?.classList.contains('hidden')) {
          renderRoleManagerList();
          if ($('#rm-msg')) {
            $('#rm-msg').textContent = '⚠ Reinicia el servidor (run.py) para habilitar guardar/crear roles en el backend.';
            $('#rm-msg').className = 'msg err';
          }
        }
      } catch {}
    }
  }
  window.loadRolesCatalog = loadRolesCatalog;

  let draggingRoleId = null;

  function renderRoleManagerList() {
    const listEl = $('#rm-list');
    if (!listEl) return;
    const q = ($('#rm-search')?.value || '').trim().toLowerCase();
    const filtered = q
      ? rolesCatalog.filter((r) => (r.name || '').toLowerCase().includes(q))
      : rolesCatalog;
    if ($('#rm-count')) $('#rm-count').textContent = String(filtered.length);
    if (!filtered.length) {
      listEl.innerHTML = '<p class="hint" style="padding: 16px;">No se encontraron roles con ese nombre.</p>';
      return;
    }
    listEl.innerHTML = filtered.map((r) => {
      const isAdmin = r.slug === 'admin';
      const color = r.color || '#38bdf8';
      const lockHtml = isAdmin ? '<span class="rm-lock" title="Rol principal protegido">🔒</span>' : '';
      const pencilSvg = '<svg class="icon-pencil" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zm17.71-10.21a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';
      const editIcon = isAdmin ? '👁️' : pencilSvg;
      const editTitle = isAdmin ? 'Ver privilegios de Administrador' : 'Editar rol y privilegios';
      const delDisabled = r.is_system ? 'disabled title="Los roles base del sistema no se pueden eliminar"' : 'title="Eliminar rol"';
      return `<div class="rm-role-row" data-role-id="${r.id}" draggable="${isAdmin ? 'false' : 'true'}">
        <div class="rm-role-main">
          <span class="rm-drag-handle ${isAdmin ? 'locked' : ''}" title="${isAdmin ? 'Administrador siempre está en la cima' : 'Arrastra para reordenar jerarquía'}">⋮⋮</span>
          <span class="rm-shield" style="color:${esc(color)}; background:${esc(color)}22;">🛡️</span>
          <span class="rm-role-name">${esc(r.name)} ${lockHtml}</span>
        </div>
        <div class="rm-role-members">
          <button type="button" class="rm-members-btn" onclick="openRoleMembersModal(${r.id})" title="Ver miembros con este rol">
            ${r.member_count || 0} <span aria-hidden="true">👤</span>
          </button>
        </div>
        <div class="rm-role-actions">
          <button type="button" class="rm-icon-btn" onclick="openRoleEditorById(${r.id})" title="${editTitle}">${editIcon}</button>
          <button type="button" class="rm-icon-btn danger" onclick="deleteCustomRole(${r.id})" ${delDisabled}>🗑️</button>
        </div>
      </div>`;
    }).join('');

    listEl.querySelectorAll('.rm-role-row[draggable="true"]').forEach((row) => {
      row.addEventListener('dragstart', () => {
        draggingRoleId = Number(row.dataset.roleId);
        row.classList.add('dragging');
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        listEl.querySelectorAll('.rm-role-row').forEach((x) => x.classList.remove('drag-over'));
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('drag-over');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
      row.addEventListener('drop', async (e) => {
        e.preventDefault();
        row.classList.remove('drag-over');
        const targetId = Number(row.dataset.roleId);
        if (!draggingRoleId || draggingRoleId === targetId) return;
        const ids = rolesCatalog.map((x) => x.id);
        const fromIdx = ids.indexOf(draggingRoleId);
        const toIdx = ids.indexOf(targetId);
        if (fromIdx < 0 || toIdx < 0) return;
        ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, draggingRoleId);
        try {
          const res = await api('/api/roles/reorder', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ordered_ids: ids })
          });
          if (res.roles) rolesCatalog = res.roles;
          await loadRolesCatalog();
        } catch (err) {
          if ($('#rm-msg')) {
            $('#rm-msg').textContent = '✖ ' + err.message;
            $('#rm-msg').className = 'msg err';
          }
        }
      });
    });
  }

  function openRoleEditor(roleObj = null) {
    const modal = $('#role-editor-modal');
    if (!modal) return;
    const isEdit = Boolean(roleObj);
    const isAdmin = roleObj?.slug === 'admin';
    $('#re-edit-id').value = isEdit ? String(roleObj.id) : '';
    $('#re-modal-title').textContent = isEdit
      ? (isAdmin ? `Privilegios de ${roleObj.name}` : `Editar rol: ${roleObj.name}`)
      : 'Crear rol';
    $('#re-name').value = isEdit ? roleObj.name : '';
    $('#re-color').value = isEdit ? (roleObj.color || '#38bdf8') : '#38bdf8';
    $('#re-admin-note')?.classList.toggle('hidden', !isAdmin);

    const perms = isEdit
      ? (roleObj.permissions || {})
      : { allowedViews: ['monitor', 'events'], canEnroll: false, canDirectEdit: false, canDirectDelete: false, canPetitions: false, canManageCameras: false };
    const views = perms.allowedViews || [];
    $$('.re-view-chk').forEach((chk) => {
      chk.checked = views.includes(chk.value);
      chk.disabled = isAdmin;
    });
    const setPerm = (id, val) => {
      const el = $(id);
      if (el) {
        el.checked = Boolean(val);
        el.disabled = isAdmin;
      }
    };
    setPerm('#re-perm-enroll', perms.canEnroll);
    setPerm('#re-perm-edit', perms.canDirectEdit);
    setPerm('#re-perm-delete', perms.canDirectDelete);
    setPerm('#re-perm-petitions', perms.canPetitions);
    setPerm('#re-perm-cameras', perms.canManageCameras);

    $('#re-msg').textContent = '';
    $('#re-msg').className = 'msg';
    modal.classList.remove('hidden');
    if (!isEdit) setTimeout(() => $('#re-name')?.focus(), 50);
  }
  window.openRoleEditorById = (rid) => {
    const r = rolesCatalog.find((x) => x.id === rid);
    if (r) openRoleEditor(r);
  };
  window.deleteCustomRole = async (rid) => {
    const r = rolesCatalog.find((x) => x.id === rid);
    if (!r || r.is_system) return;
    if (!confirm(`¿Eliminar el rol "${r.name}"?`)) return;
    try {
      await api(`/api/roles/${rid}`, { method: 'DELETE' });
      if ($('#rm-msg')) {
        $('#rm-msg').textContent = `✔ Rol "${r.name}" eliminado`;
        $('#rm-msg').className = 'msg ok';
      }
      await loadRolesCatalog();
    } catch (err) {
      if ($('#rm-msg')) {
        $('#rm-msg').textContent = '✖ ' + err.message;
        $('#rm-msg').className = 'msg err';
      }
    }
  };

  function closeRoleEditor() {
    $('#role-editor-modal')?.classList.add('hidden');
  }
  function closeRoleMembersScreen() {
    $('#role-members-screen')?.classList.add('hidden');
    $('#role-manager-screen')?.classList.remove('hidden');
  }
  window.openRoleMembersModal = async (rid) => {
    const r = rolesCatalog.find((x) => x.id === rid);
    if (!r) return;
    const screen = $('#role-members-screen');
    if (!screen) return;
    const color = r.color || '#38bdf8';
    const shield = $('#rmm-shield');
    if (shield) {
      shield.style.color = color;
      shield.style.background = `${color}22`;
    }
    if ($('#rmm-title')) $('#rmm-title').textContent = `Miembros · ${r.name}`;
    if ($('#rmm-subtitle')) $('#rmm-subtitle').textContent = 'Cargando usuarios…';
    if ($('#rmm-list')) $('#rmm-list').innerHTML = '<p class="hint">Cargando…</p>';
    $('#role-manager-screen')?.classList.add('hidden');
    screen.classList.remove('hidden');

    try {
      const [users, onlineRes] = await Promise.all([
        api('/api/usuarios'),
        api('/api/usuarios/online').catch(() => null),
      ]);
      if (onlineRes && Array.isArray(onlineRes.users)) {
        onlineUsers = new Set(onlineRes.users.map((u) => String(u).toLowerCase()));
      }
      const members = (users || []).filter((u) => String(u.rol || '').toLowerCase() === String(r.slug || '').toLowerCase());
      if ($('#rmm-subtitle')) {
        $('#rmm-subtitle').textContent = `${members.length} ${members.length === 1 ? 'usuario asignado' : 'usuarios asignados'}`;
      }
      const listEl = $('#rmm-list');
      if (!listEl) return;
      if (!members.length) {
        listEl.innerHTML = `<p class="hint">No hay usuarios asignados al rol <strong>${esc(r.name)}</strong>.</p>`;
        return;
      }
      listEl.innerHTML = members.map((u) => {
        const isOnline = Boolean(u.username && onlineUsers.has(u.username.toLowerCase()));
        const uname = u.username ? ` <span style="color:var(--accent); font-weight:500;">@${esc(u.username)}</span>` : '';
        const contact = [u.telefono ? `Tel: ${esc(u.telefono)}` : '', u.correo ? esc(u.correo) : ''].filter(Boolean).join(' · ');
        return `<div class="role-user-card" style="grid-template-columns: 1fr auto;">
          <div class="role-user-main">
            <span class="dot ${isOnline ? 'on' : ''}" title="${isOnline ? 'Conectado' : 'Desconectado'}"></span>
            <div>
              <strong>${esc(u.nombre)} ${esc(u.apellido)}${uname}</strong>
              <small>${isOnline ? 'En línea' : 'Desconectado'}${contact ? ` · ${contact}` : ''}</small>
            </div>
          </div>
          <span class="role-hierarchy-badge" style="color:${esc(color)}; margin-right:0;">${esc(r.name)}</span>
        </div>`;
      }).join('');
    } catch (err) {
      if ($('#rmm-subtitle')) $('#rmm-subtitle').textContent = 'Error al cargar';
      if ($('#rmm-list')) $('#rmm-list').innerHTML = `<p class="hint">✖ ${esc(err.message)}</p>`;
    }
  };
  if ($('#btn-rmm-back')) $('#btn-rmm-back').onclick = closeRoleMembersScreen;
  function openRoleManagerScreen() {
    closeKeyMenu();
    if (currentRole !== 'admin') return;
    if ($('#rm-msg')) {
      $('#rm-msg').textContent = '';
      $('#rm-msg').className = 'msg';
    }
    document.body.classList.add('roles-mode');
    $('#role-manager-screen')?.classList.remove('hidden');
    loadRolesCatalog().then(renderRoleManagerList);
  }
  function closeRoleManagerScreen() {
    document.body.classList.remove('roles-mode');
    $('#role-manager-screen')?.classList.add('hidden');
  }

  if ($('#menu-role-manager')) $('#menu-role-manager').onclick = openRoleManagerScreen;
  if ($('#btn-rm-back')) $('#btn-rm-back').onclick = closeRoleManagerScreen;
  if ($('#btn-rm-create')) $('#btn-rm-create').onclick = () => openRoleEditor(null);
  if ($('#rm-search')) $('#rm-search').addEventListener('input', renderRoleManagerList);
  if ($('#btn-re-close')) $('#btn-re-close').onclick = closeRoleEditor;
  if ($('#btn-re-cancel')) $('#btn-re-cancel').onclick = closeRoleEditor;
  $('#role-editor-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'role-editor-modal') closeRoleEditor();
  });
  $$('.re-swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      if ($('#re-color')) $('#re-color').value = sw.dataset.color || '#38bdf8';
    });
  });

  if ($('#btn-re-save')) {
    $('#btn-re-save').onclick = async () => {
      const editId = $('#re-edit-id')?.value.trim();
      const name = ($('#re-name')?.value || '').trim();
      const color = $('#re-color')?.value || '#38bdf8';
      const allowedViews = [...$$('.re-view-chk:checked')].map((c) => c.value);
      const msgEl = $('#re-msg');
      if (name.length < 2) {
        msgEl.textContent = 'El nombre del rol debe tener al menos 2 caracteres';
        msgEl.className = 'msg err';
        return;
      }
      if (!allowedViews.length) {
        msgEl.textContent = 'Seleccione al menos una vista permitida para el rol';
        msgEl.className = 'msg err';
        return;
      }
      const permissions = {
        allowedViews,
        canEnroll: Boolean($('#re-perm-enroll')?.checked),
        canDirectEdit: Boolean($('#re-perm-edit')?.checked),
        canDirectDelete: Boolean($('#re-perm-delete')?.checked),
        canPetitions: Boolean($('#re-perm-petitions')?.checked),
        canManageCameras: Boolean($('#re-perm-cameras')?.checked),
      };
      try {
        const url = editId ? `/api/roles/${editId}` : '/api/roles';
        const method = editId ? 'PUT' : 'POST';
        await api(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, color, permissions })
        });
        closeRoleEditor();
        if ($('#rm-msg')) {
          $('#rm-msg').textContent = editId ? `✔ Rol "${name}" actualizado` : `✔ Rol "${name}" creado`;
          $('#rm-msg').className = 'msg ok';
        }
        await loadRolesCatalog();
      } catch (err) {
        msgEl.textContent = '✖ ' + err.message;
        msgEl.className = 'msg err';
      }
    };
  }

  loadRolesCatalog();
  if ($('#btn-ru-open-form')) {
    $('#btn-ru-open-form').onclick = () => {
      resetRoleUserForm();
      $('#ru-msg').textContent = '';
      $('#ru-msg').className = 'msg';
      if ($('#ru-list-msg')) {
        $('#ru-list-msg').textContent = '';
        $('#ru-list-msg').className = 'msg';
      }
      setRoleFormOpen(true);
      $('#ru-nombre')?.focus();
    };
  }
  if ($('#btn-ru-close-form')) {
    $('#btn-ru-close-form').onclick = () => {
      resetRoleUserForm();
      $('#ru-msg').textContent = '';
      $('#ru-msg').className = 'msg';
      setRoleFormOpen(false);
    };
  }
  if ($('#btn-ru-cancel-edit')) $('#btn-ru-cancel-edit').onclick = () => {
    resetRoleUserForm();
    $('#ru-msg').textContent = '';
    $('#ru-msg').className = 'msg';
    setRoleFormOpen(false);
  };
  $('#ru-password')?.addEventListener('input', updatePasswordStrengthUI);

  if ($('#btn-ru-submit')) {
    $('#btn-ru-submit').onclick = async () => {
      const editId = $('#ru-edit-id')?.value.trim();
      const nombre = $('#ru-nombre').value.trim();
      const apellido = $('#ru-apellido').value.trim();
      const username = $('#ru-username').value.trim();
      const rol = $('#ru-rol').value;
      const telefono = $('#ru-telefono').value.trim();
      const correo = $('#ru-correo').value.trim();
      const password = $('#ru-password').value;
      const password_confirm = $('#ru-password-confirm').value;
      const msgEl = $('#ru-msg');

      if (!nombre || (!editId && !apellido)) {
        msgEl.textContent = editId ? 'El nombre es obligatorio' : 'Nombre y apellido son obligatorios';
        msgEl.className = 'msg err';
        return;
      }
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
        msgEl.textContent = 'El nombre de usuario debe tener 3–32 caracteres (letras, números, . _ -)';
        msgEl.className = 'msg err';
        return;
      }
      if (!editId || password || password_confirm) {
        const pwInfo = evaluatePasswordStrength(password);
        if (!pwInfo.valid) {
          msgEl.textContent = pwInfo.label;
          msgEl.className = 'msg err';
          return;
        }
        if (password !== password_confirm) {
          msgEl.textContent = 'Las contraseñas no coinciden';
          msgEl.className = 'msg err';
          return;
        }
      }

      try {
        const url = editId ? `/api/usuarios/${editId}` : '/api/usuarios';
        const method = editId ? 'PUT' : 'POST';
        await api(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nombre, apellido, username, rol, telefono, correo, password, password_confirm })
        });
        resetRoleUserForm();
        setRoleFormOpen(false);
        const listMsgEl = $('#ru-list-msg');
        if (listMsgEl) {
          listMsgEl.textContent = editId
            ? `✔ Usuario @${username} actualizado correctamente`
            : `✔ Usuario @${username} (${nombre} ${apellido}) registrado`;
          listMsgEl.className = 'msg ok';
        }
        await loadRolesUsers();
        if (typeof window.loadRolesCatalog === 'function') window.loadRolesCatalog();
      } catch (err) {
        msgEl.textContent = '✖ ' + err.message;
        msgEl.className = 'msg err';
      }
    };
  }

  if (keyBtn && keyMenu) {
    keyBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = keyMenu.classList.contains('hidden');
      keyMenu.classList.toggle('hidden', !willOpen);
      keyBtn.setAttribute('aria-expanded', String(willOpen));
    };
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#key-menu-wrap')) closeKeyMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeKeyMenu();
    });
  }
  if ($('#menu-open-login')) $('#menu-open-login').onclick = openLoginModal;
  if ($('#menu-logout')) $('#menu-logout').onclick = logoutSession;
  if ($('#btn-login-close')) $('#btn-login-close').onclick = closeLoginModal;
  if ($('#btn-login-cancel')) $('#btn-login-cancel').onclick = closeLoginModal;
  $('#auth-login-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'auth-login-modal') closeLoginModal();
  });

  if ($('#btn-login-submit')) {
    $('#btn-login-submit').onclick = async () => {
      const username = $('#login-username').value.trim();
      const password = $('#login-password').value.trim();
      const msgEl = $('#login-msg');
      if (!username || !password) {
        msgEl.textContent = 'Ingrese usuario y contraseña';
        msgEl.className = 'msg err';
        return;
      }
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });
        const role = res.role;
        if (res.username) localStorage.setItem('sentinel_username', res.username);
        else localStorage.removeItem('sentinel_username');
        sendPresence();
        if (res.user_name) localStorage.setItem('sentinel_user_name', res.user_name);
        else localStorage.removeItem('sentinel_user_name');
        msgEl.textContent = `✔ Acceso verificado como ${res.user_name || ROLES[role]?.name || role}`;
        msgEl.className = 'msg ok';
        setTimeout(() => {
          closeLoginModal();
          applyRole(role);
        }, 500);
      } catch (err) {
        msgEl.textContent = '✖ ' + err.message;
        msgEl.className = 'msg err';
      }
    };
  }
  $('#login-username')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#login-password')?.focus();
  });
  $('#login-password')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-login-submit')?.click();
  });

  // Modal de solicitud de modificación (Analista)
  if ($('#btn-arm-close')) $('#btn-arm-close').onclick = closeAnalystRequestModal;
  if ($('#btn-arm-cancel')) $('#btn-arm-cancel').onclick = closeAnalystRequestModal;
  $('#analyst-request-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'analyst-request-modal') closeAnalystRequestModal();
  });

  if ($('#btn-arm-submit')) {
    $('#btn-arm-submit').onclick = async () => {
      const pid = Number($('#arm-person-id').value);
      const name = $('#arm-name').value.trim();
      const motivo = $('#arm-motivo').value.trim();
      const msgEl = $('#arm-msg');
      if (!name) {
        msgEl.textContent = 'El nombre es obligatorio';
        msgEl.className = 'msg err';
        return;
      }
      if (!motivo) {
        msgEl.textContent = 'Debe indicar un motivo o justificación para la petición';
        msgEl.className = 'msg err';
        return;
      }
      const detalles = {
        name,
        ficha: $('#arm-ficha').value.trim(),
        cedula: $('#arm-cedula').value.trim(),
        gerencia: $('#arm-gerencia').value.trim(),
        departamento: $('#arm-departamento').value.trim(),
        cargo: $('#arm-cargo').value.trim(),
        turno: $('#arm-turno').value,
        turno_entrada: $('#arm-turno').value,
        turno_salida: $('#arm-turno').value
      };
      try {
        await api('/api/peticiones', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            solicitante: 'Analista',
            solicitante_usuario: localStorage.getItem('sentinel_username') || localStorage.getItem('sentinel_user_name') || '',
            tipo: 'modificar_trabajador',
            person_id: pid,
            person_name: name,
            detalles,
            motivo
          })
        });
        msgEl.textContent = '✔ Petición enviada al Administrador para su autorización';
        msgEl.className = 'msg ok';
        setTimeout(() => {
          closeAnalystRequestModal();
        }, 1200);
      } catch (err) {
        msgEl.textContent = '✖ ' + err.message;
        msgEl.className = 'msg err';
      }
    };
  }

  // Modal de solicitud de eliminación (Analista)
  if ($('#btn-adm-close')) $('#btn-adm-close').onclick = closeAnalystDeleteModal;
  if ($('#btn-adm-cancel')) $('#btn-adm-cancel').onclick = closeAnalystDeleteModal;
  $('#analyst-delete-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'analyst-delete-modal') closeAnalystDeleteModal();
  });

  if ($('#btn-adm-submit')) {
    $('#btn-adm-submit').onclick = async () => {
      const pid = Number($('#adm-person-id').value);
      const name = $('#adm-person-name').value;
      const motivo = $('#adm-motivo').value.trim();
      const msgEl = $('#adm-msg');
      if (!motivo) {
        msgEl.textContent = 'Debe indicar un motivo o justificación para la eliminación';
        msgEl.className = 'msg err';
        return;
      }
      try {
        await api('/api/peticiones', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            solicitante: 'Analista',
            solicitante_usuario: localStorage.getItem('sentinel_username') || localStorage.getItem('sentinel_user_name') || '',
            tipo: 'eliminar_trabajador',
            person_id: pid,
            person_name: name,
            detalles: {},
            motivo
          })
        });
        msgEl.textContent = '✔ Solicitud de baja enviada al Administrador';
        msgEl.className = 'msg ok';
        setTimeout(() => {
          closeAnalystDeleteModal();
        }, 1200);
      } catch (err) {
        msgEl.textContent = '✖ ' + err.message;
        msgEl.className = 'msg err';
      }
    };
  }

  // Modal de solicitud de revisión de desconocido (Operador)
  if ($('#btn-orm-close')) $('#btn-orm-close').onclick = closeOperatorReviewModal;
  if ($('#btn-orm-cancel')) $('#btn-orm-cancel').onclick = closeOperatorReviewModal;
  $('#operator-review-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'operator-review-modal') closeOperatorReviewModal();
  });

  if ($('#btn-orm-submit')) {
    $('#btn-orm-submit').onclick = async () => {
      const snapshot = $('#orm-snapshot').value;
      const eventId = Number($('#orm-event-id').value) || 0;
      const cameraName = $('#orm-cam-name').value;
      const timeStr = $('#orm-ts').value;
      const motivo = $('#orm-motivo').value.trim();
      const msgEl = $('#orm-msg');
      if (!motivo) {
        msgEl.textContent = 'Indique las observaciones o motivo para el Administrador';
        msgEl.className = 'msg err';
        return;
      }
      try {
        await api('/api/peticiones', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            solicitante: 'Operador',
            solicitante_usuario: localStorage.getItem('sentinel_username') || localStorage.getItem('sentinel_user_name') || '',
            tipo: 'revisar_desconocido',
            person_id: eventId,
            person_name: 'Desconocido',
            detalles: {
              snapshot,
              event_id: eventId,
              camera_name: cameraName,
              time_str: timeStr
            },
            motivo
          })
        });
        msgEl.textContent = '✔ Solicitud de revisión enviada al Administrador';
        msgEl.className = 'msg ok';
        setTimeout(() => {
          closeOperatorReviewModal();
        }, 1200);
      } catch (err) {
        msgEl.textContent = '✖ ' + err.message;
        msgEl.className = 'msg err';
      }
    };
  }

  // Filtros de la bandeja de peticiones
  $$('.req-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.req-filter-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentPetitionFilter = btn.dataset.reqFilter || 'todas';
      loadPetitions();
    });
  });
  if ($('#req-date-filter')) $('#req-date-filter').onchange = loadPetitions;
  if ($('#btn-req-date-clear')) {
    $('#btn-req-date-clear').onclick = () => {
      if ($('#req-date-filter')) $('#req-date-filter').value = '';
      loadPetitions();
    };
  }

  // Buscador y filtros de Auditoría
  if ($('#btn-audit-search')) $('#btn-audit-search').onclick = loadAudit;
  if ($('#audit-date-from')) $('#audit-date-from').onchange = loadAudit;
  if ($('#audit-date-to')) $('#audit-date-to').onchange = loadAudit;
  if ($('#audit-role-filter')) $('#audit-role-filter').onchange = loadAudit;
  if ($('#audit-search')) {
    $('#audit-search').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') loadAudit();
    });
  }
  if ($('#btn-audit-clear')) {
    $('#btn-audit-clear').onclick = () => {
      if ($('#audit-date-from')) $('#audit-date-from').value = '';
      if ($('#audit-date-to')) $('#audit-date-to').value = '';
      if ($('#audit-role-filter')) $('#audit-role-filter').value = 'todos';
      if ($('#audit-search')) $('#audit-search').value = '';
      loadAudit();
    };
  }
  if ($('#btn-audit-export')) $('#btn-audit-export').onclick = exportAuditCSV;

  // Aplicar rol inicial solo si hay sesión activa; si no, mostrar pantalla de acceso
  if (currentRole && ROLES[currentRole]) {
    setAuthLocked(false);
    applyRole(currentRole);
    logAudit('Conexión al sistema', `Sesión conectada al panel como ${ROLES[currentRole]?.name || currentRole}`);
  } else {
    setAuthLocked(true);
  }
}

// ---------- Inicio ----------
const THEME_STORAGE_KEY = 'sentinel_theme';

function applyTheme(theme) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', normalized);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, normalized);
  } catch {}
  const isLight = normalized === 'light';
  $$('[data-theme-toggle]').forEach((btn) => {
    const icon = btn.querySelector('.theme-icon');
    const label = btn.querySelector('.theme-label');
    if (icon) icon.textContent = isLight ? '🌙' : '☀️';
    if (label) label.textContent = isLight ? 'Oscuro' : 'Claro';
    btn.title = isLight ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro';
    btn.setAttribute('aria-pressed', String(isLight));
  });
}

function initTheme() {
  let saved = 'dark';
  try {
    saved = localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {}
  applyTheme(saved);
  $$('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      applyTheme(current === 'light' ? 'dark' : 'light');
    });
  });
}

(async () => {
  initTheme();
  initRoleManagement();
  if (currentRole && ROLES[currentRole]) {
    await bootAppData();
  }
})();
