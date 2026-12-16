import { api } from './api.js';
import { ROLES, hooks, state } from './state.js';
import {
  $,
  $$,
  PRIORITY_LABELS,
  esc,
  fmt,
  getPriorityBadge,
  lockBodyScroll,
  renderThumb,
  safeFileUrl,
  showNotice,
} from './utils.js';

let discoveredCache = [];

export function initGridControls() {
  $$('.grid-btn').forEach((b) => {
    b.addEventListener('click', () => setGridMode(b.dataset.grid));
  });
}

export function setGridMode(mode) {
  state.gridMode = mode;
  localStorage.setItem('sentinel_grid_mode', mode);
  renderGrid();
}

export async function loadCameras() {
  try {
    state.cameras = await api('/api/cameras');
    renderGrid();
    renderCamSelect();
    if (state.currentView === 'cameras' && state.editingCamId === null) renderCamList();
  } catch (err) {
    console.error('Error cargando cámaras:', err);
  }
}

export function renderGrid() {
  const grid = $('#cam-grid');
  if (!grid) return;
  const active = state.cameras.filter((c) => c.enabled);
  grid.className = `cam-grid grid-${state.gridMode}`;

  const countBadge = $('#grid-cam-count');
  if (countBadge) countBadge.textContent = `${active.length} ${active.length === 1 ? 'cámara activa' : 'cámaras activas'}`;

  $$('.grid-btn').forEach((b) => b.classList.toggle('active', b.dataset.grid === state.gridMode));

  [...grid.children].forEach((el) => {
    if (el.classList.contains('cam-placeholder') || el.classList.contains('cam-empty')) {
      el.remove();
    } else if (!active.find((c) => `cam-${c.id}` === el.id)) {
      el.querySelector('img')?.removeAttribute('src');
      el.remove();
    }
  });

  if (!active.length) {
    grid.innerHTML = '<div class="panel cam-empty">No hay cámaras activas. Agregue una en “Cámaras”.</div>';
    return;
  }

  active.forEach((c, idx) => {
    let card = $(`#cam-${c.id}`);
    if (!card) {
      card = document.createElement('div');
      card.className = 'cam-card';
      card.id = `cam-${c.id}`;
      card.title = 'Doble clic para alternar vista 1×1 / cuadrícula';
      card.innerHTML = `<img src="/stream/${encodeURIComponent(c.id)}?t=${Date.now()}" alt="${esc(c.name)}">
        <div class="cam-overlay">
          <span class="cam-name"></span>
          <span class="live"></span>
        </div>`;
      card.addEventListener('dblclick', () => {
        setGridMode(state.gridMode === '1x1' ? '2x2' : '1x1');
      });
      grid.appendChild(card);
    }
    const nameEl = card.querySelector('.cam-name');
    const prio = (c.priority || 'media').toLowerCase();
    const hasAI = Boolean(c.face_recognition ?? 1);
    const cfg = PRIORITY_LABELS[prio] || PRIORITY_LABELS.media;
    const badgeText = prio === 'recepcion'
      ? 'RECEPCIÓN'
      : ((c.location && c.location.trim()) ? esc(c.location.trim()).toUpperCase() : cfg.colorName.toUpperCase());
    nameEl.innerHTML = `<span class="cam-ch-pill">CH${idx + 1}</span><span class="badge-priority ${esc(prio)}">${badgeText}</span><span class="cam-title-text" title="${esc(c.name)}">${esc(c.name)}</span>${hasAI ? '' : '<span class="cam-rec-badge inactive" title="Reconocimiento facial desactivado">Sin IA</span>'}`;

    const liveEl = card.querySelector('.live');
    const isOnline = c.status === 'en línea' || (c.status === undefined && Boolean(c.online));
    const fpsNum = Number(c.fps ?? 0);
    const fpsText = Number.isFinite(fpsNum) ? fpsNum.toFixed(1) : '0.0';
    const faceCount = Array.isArray(c.faces) ? c.faces.length : Number(c.faces || 0);
    const statusText = isOnline ? 'EN LÍNEA' : String(c.status || 'OFFLINE').toUpperCase();
    liveEl.className = isOnline ? 'live' : 'live warning';
    liveEl.title = `${statusText} · ${fpsText} FPS · ${faceCount} rostro(s)`;
    liveEl.textContent = isOnline ? `${fpsText} FPS · ${faceCount}` : statusText;
  });

  if (state.gridMode === '2x2' && active.length > 0 && active.length < 4) {
    for (let i = active.length + 1; i <= 4; i++) {
      const ph = document.createElement('div');
      ph.className = 'cam-card cam-placeholder';
      ph.innerHTML = `<div class="ph-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M15 10l4.55-2.27A1 1 0 0 1 21 8.62v6.76a1 1 0 0 1-1.45.89L15 14"/><rect x="3" y="6" width="12" height="12" rx="2"/></svg></div>
        <div class="ph-title">Canal ${i} disponible</div>
        <div class="ph-sub">Clic para agregar cámara</div>`;
      ph.addEventListener('click', () => hooks.show('cameras'));
      grid.appendChild(ph);
    }
  }
}

export function renderCamSelect() {
  const sel = $('#p-cam');
  if (!sel) return;
  const prev = sel.value;
  const active = state.cameras.filter((c) => c.enabled);
  sel.innerHTML = active.length
    ? active.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')
    : '<option value="" disabled selected>Sin cámaras activas</option>';
  if (prev && active.some((c) => String(c.id) === String(prev))) sel.value = prev;
}

export function renderCamList() {
  const filtered = state.cameras.filter((c) => {
    if (state.camSearchQuery) {
      const q = state.camSearchQuery.toLowerCase();
      const name = (c.name || '').toLowerCase();
      const source = (c.source || '').toLowerCase();
      const location = (c.location || '').toLowerCase();
      if (!name.includes(q) && !source.includes(q) && !location.includes(q)) return false;
    }
    if (state.camFilterPriority !== 'todas') {
      const prio = (c.priority || 'media').toLowerCase();
      if (prio !== state.camFilterPriority) return false;
    }
    return true;
  });

  const countBadge = $('#cam-count-badge');
  if (countBadge) {
    if (!state.cameras.length) {
      countBadge.textContent = '0 cámaras';
    } else if (filtered.length === state.cameras.length) {
      countBadge.textContent = `${state.cameras.length} ${state.cameras.length === 1 ? 'cámara' : 'cámaras'}`;
    } else {
      countBadge.textContent = `${filtered.length} de ${state.cameras.length} cámaras`;
    }
  }

  const emptyBox = $('#cam-empty-filter');
  if (emptyBox) {
    emptyBox.style.display = (state.cameras.length > 0 && filtered.length === 0) ? 'block' : 'none';
  }

  const listEl = $('#cam-list');
  if (!listEl) return;

  listEl.innerHTML = filtered.map((c) => {
    const hasAI = Boolean(c.face_recognition ?? 1);
    const prio = (c.priority || 'media').toLowerCase();
    if (state.editingCamId === c.id) {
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
                <option value="baja" ${prio === 'baja' ? 'selected' : ''}>Verde</option>
                <option value="media" ${prio === 'media' ? 'selected' : ''}>Amarillo</option>
                <option value="alta" ${prio === 'alta' ? 'selected' : ''}>Naranja</option>
                <option value="critica" ${prio === 'critica' ? 'selected' : ''}>Rojo</option>
              </select>
            </label>
            <label>Ubicación / Instalación (Referencia)
              <input type="text" id="edit-cam-loc-${c.id}" value="${esc(c.location || '')}" placeholder="Ej. Portón 1, Pasillo Central, Almacén...">
            </label>
          </div>
          <div class="cam-edit-actions">
            <button type="button" class="btn sm primary-inline" data-cam-action="save-edit" data-id="${c.id}">Guardar cambios</button>
            <button type="button" class="btn sm" data-cam-action="cancel-edit">Cancelar</button>
          </div>
        </div>
      </li>`;
    }
    const isOnline = c.status === 'en línea' || (c.status === undefined && Boolean(c.online));
    const statusLabel = c.status || (isOnline ? 'en línea' : 'sin señal');
    const fpsLabel = Number(c.fps ?? 0).toFixed(1);
    const canManage = Boolean(ROLES[state.currentRole]?.canManageCameras);
    const recBadge = canManage
      ? `<button type="button" class="cam-rec-badge ${hasAI ? 'active' : 'inactive'}" data-cam-action="toggle-rec" data-id="${c.id}" title="${hasAI ? 'Reconocimiento Facial ACTIVO. Clic para desactivar' : 'Solo Video (Sin IA). Clic para activar Reconocimiento Facial'}">${hasAI ? 'Reconocimiento' : 'Solo Video'}</button>`
      : `<span class="cam-rec-badge ${hasAI ? 'active' : 'inactive'}" style="cursor:default;">${hasAI ? 'Reconocimiento' : 'Solo Video'}</span>`;
    const adminBtns = canManage
      ? `<button type="button" class="btn sm" data-cam-action="edit" data-id="${c.id}">Editar</button>
         <button type="button" class="btn sm" data-cam-action="toggle" data-id="${c.id}">${c.enabled ? 'Pausar' : 'Activar'}</button>
         <button type="button" class="btn sm danger" data-cam-action="delete" data-id="${c.id}">Eliminar</button>`
      : '';
    return `
      <li><span class="dot ${isOnline ? 'on' : ''}"></span>
        <div class="grow">
          <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-bottom:3px;">
            <strong>${esc(c.name)}</strong>
            ${getPriorityBadge(c.priority, c.location)}
            ${recBadge}
            ${(prio === 'recepcion' && c.location) ? `<span class="badge-cam-loc" title="Ubicación de instalación">${esc(c.location)}</span>` : ''}
          </div>
          <code>${esc(c.source)}</code><br><small style="color:var(--muted);">${esc(statusLabel)} · ${fpsLabel} FPS</small>
        </div>
        <div class="cam-item-actions">
          <button type="button" class="btn sm" data-cam-action="activity" data-id="${c.id}" title="Ver registro de actividad independiente de esta cámara">Actividad</button>
          ${adminBtns}
        </div>
      </li>`;
  }).join('');
}

async function saveEditCam(id) {
  const name = $(`#edit-cam-name-${id}`)?.value.trim();
  const source = $(`#edit-cam-src-${id}`)?.value.trim();
  const priority = $(`#edit-cam-prio-${id}`)?.value || 'media';
  const location = $(`#edit-cam-loc-${id}`)?.value.trim() || '';
  if (!name || !source) return showNotice('Complete el nombre y la dirección de la cámara', true);
  try {
    await api(`/api/cameras/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, source, priority, location }),
    });
    state.editingCamId = null;
    $(`#cam-${id}`)?.remove();
    await loadCameras();
  } catch (e) {
    showNotice(e.message, true);
  }
}

async function toggleCam(id) {
  try {
    await api(`/api/cameras/${id}/toggle`, { method: 'POST' });
    $(`#cam-${id}`)?.remove();
    await loadCameras();
  } catch (err) {
    showNotice(err.message, true);
  }
}

export async function toggleCamRec(id) {
  try {
    await api(`/api/cameras/${id}/toggle_rec`, { method: 'POST' });
    await loadCameras();
    if (state.currentActivityCamId === id) {
      const updated = state.cameras.find((c) => c.id === id);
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
    showNotice(`Error al alternar reconocimiento: ${err.message}`, true);
  }
}

async function deleteCam(id) {
  if (!confirm('¿Eliminar esta cámara?')) return;
  try {
    await api(`/api/cameras/${id}`, { method: 'DELETE' });
    $(`#cam-${id}`)?.remove();
    await loadCameras();
  } catch (err) {
    showNotice(err.message, true);
  }
}

export async function viewCameraActivity(cid) {
  const cam = state.cameras.find((c) => c.id === cid);
  if (!cam) return;
  state.currentActivityCamId = cid;

  $('#ca-cam-name').textContent = cam.name;
  const prio = (cam.priority || 'media').toLowerCase();
  const pCfg = PRIORITY_LABELS[prio] || PRIORITY_LABELS.media;
  const pBadge = $('#ca-priority-badge');
  pBadge.className = `badge-priority ${pCfg.class}`;
  pBadge.textContent = prio === 'recepcion'
    ? 'Recepción'
    : ((cam.location && cam.location.trim()) ? cam.location.trim() : pCfg.colorName);

  const locBadge = $('#ca-location-badge');
  if (locBadge) {
    if (prio === 'recepcion' && cam.location) {
      locBadge.textContent = cam.location;
      locBadge.style.display = 'inline-flex';
    } else {
      locBadge.style.display = 'none';
    }
  }

  const canManage = Boolean(ROLES[state.currentRole]?.canManageCameras);
  const hasAI = Boolean(cam.face_recognition ?? 1);
  const rBadge = $('#ca-rec-badge');
  rBadge.className = `cam-rec-badge ${hasAI ? 'active' : 'inactive'}`;
  rBadge.textContent = hasAI ? 'Reconocimiento' : 'Solo Video';
  rBadge.title = canManage
    ? (hasAI ? 'Reconocimiento Facial ACTIVO. Clic para desactivar' : 'Solo Video (Sin IA). Clic para activar Reconocimiento Facial')
    : 'Modo de la cámara';
  rBadge.onclick = canManage ? () => toggleCamRec(cid) : null;

  $('#ca-status-badge').className = `dot ${cam.status === 'en línea' ? 'on' : ''}`;
  $('#ca-status-text').textContent = `${String(cam.status || '').toUpperCase()} · ${cam.source}`;

  const preview = $('#ca-preview-img');
  if (cam.enabled && cam.status === 'en línea') {
    preview.src = `/stream/${encodeURIComponent(cam.id)}?t=${Date.now()}`;
    preview.style.display = 'block';
  } else {
    preview.removeAttribute('src');
    preview.style.display = 'none';
  }

  $('#ca-filter-unknown').checked = false;
  $('#cam-activity-modal').classList.remove('hidden');
  lockBodyScroll(true);
  await loadCameraActivityEvents();
}

export function buildCameraActivityRow(e) {
  const isRecognized = !e.is_unknown && e.person_id;
  const snapUrl = safeFileUrl('/snapshots', e.snapshot);
  const badgeHtml = isRecognized
    ? `<span class="badge clickable" data-action="view-worker" data-person-id="${esc(e.person_id)}" title="Ver ficha del trabajador">${esc(e.name)}</span>`
    : `<span class="badge ${e.is_unknown ? 'unknown' : ''}">${esc(e.name)}</span>`;
  let regHtml;
  if (isRecognized) {
    regHtml = '<span class="badge-registered-ok" title="Trabajador registrado en nómina">Registrado</span>';
  } else if (state.currentRole === 'operador') {
    regHtml = '<span class="text-secondary" style="font-size:.78rem;">Sin registrar</span>';
  } else {
    regHtml = `<button type="button" class="btn-enroll-unknown" data-action="enroll-unknown" data-snapshot="${esc(e.snapshot || '')}" data-event-id="${esc(e.id)}" data-cam-name="${esc(e.camera_name || '')}" data-ts-str="${esc(fmt(e.ts))}" title="Registrar trabajador en nómina">Registrar</button>`;
  }
  return `<tr>
    <td>${renderThumb(snapUrl, e.name || 'Captura', true)}</td>
    <td>${esc(fmt(e.ts))}</td>
    <td>${badgeHtml}</td>
    <td>${regHtml}</td>
    <td>${(Number(e.score || 0) * 100).toFixed(1)}%</td>
  </tr>`;
}

export async function loadCameraActivityEvents() {
  if (!state.currentActivityCamId) return;
  const unknownOnly = $('#ca-filter-unknown')?.checked || false;
  const tbody = $('#ca-table-body');
  if (!tbody) return;
  try {
    tbody.innerHTML = '<tr><td colspan="5" class="hint">Cargando actividad...</td></tr>';
    const list = await api(`/api/events?camera_id=${encodeURIComponent(state.currentActivityCamId)}&limit=100&unknown_only=${unknownOnly}`);
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="hint">No hay capturas registradas para esta cámara.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map(buildCameraActivityRow).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="msg err">Error al cargar actividad: ${esc(err.message)}</td></tr>`;
  }
}

export function closeCameraActivityModal() {
  $('#cam-activity-modal')?.classList.add('hidden');
  lockBodyScroll(false);
  $('#ca-preview-img')?.removeAttribute('src');
  state.currentActivityCamId = null;
}

export function initCameras() {
  $('#cam-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cam-action]');
    if (!btn) return;
    const action = btn.dataset.camAction;
    const id = Number(btn.dataset.id);
    if (action === 'edit') {
      state.editingCamId = id;
      renderCamList();
      $(`#edit-cam-name-${id}`)?.focus();
    } else if (action === 'cancel-edit') {
      state.editingCamId = null;
      renderCamList();
    } else if (action === 'save-edit') {
      saveEditCam(id);
    } else if (action === 'toggle') {
      toggleCam(id);
    } else if (action === 'toggle-rec') {
      toggleCamRec(id);
    } else if (action === 'delete') {
      deleteCam(id);
    } else if (action === 'activity') {
      viewCameraActivity(id);
    }
  });

  $('#btn-add-cam')?.addEventListener('click', async () => {
    const name = $('#c-name').value.trim();
    const source = $('#c-src').value.trim();
    const priority = $('#c-priority')?.value || 'media';
    const location = $('#c-location')?.value.trim() || '';
    if (!name || !source) return showNotice('Complete nombre y fuente', true);
    try {
      await api('/api/cameras', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, source, priority, location }),
      });
      $('#c-name').value = '';
      $('#c-src').value = '';
      if ($('#c-location')) $('#c-location').value = '';
      setTimeout(loadCameras, 500);
    } catch (err) {
      showNotice(err.message, true);
    }
  });

  if ($('#tab-cam-list') && $('#tab-cam-discover')) {
    $('#tab-cam-list').addEventListener('click', () => {
      $('#tab-cam-list').classList.add('active');
      $('#tab-cam-discover').classList.remove('active');
      $('#cam-panel-list').style.display = 'block';
      $('#cam-panel-discover').style.display = 'none';
    });
    $('#tab-cam-discover').addEventListener('click', () => {
      $('#tab-cam-discover').classList.add('active');
      $('#tab-cam-list').classList.remove('active');
      $('#cam-panel-list').style.display = 'none';
      $('#cam-panel-discover').style.display = 'block';
    });
  }

  $('#discover-cam-body')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-discover-idx]');
    if (!btn) return;
    const dev = discoveredCache[Number(btn.dataset.discoverIdx)];
    if (!dev) return;
    if ($('#c-name')) $('#c-name').value = dev.model || dev.vendor || `Cámara ${dev.ip}`;
    if ($('#c-src')) {
      $('#c-src').value = dev.rtsp_template || `rtsp://admin:CLAVE@${dev.ip}:554/stream1`;
      $('#c-src').focus();
      $('#c-src').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  $('#btn-discover-cams')?.addEventListener('click', async () => {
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
      discoveredCache = devs;
      if (status) {
        const localStr = (res.local_ips || []).join(', ') || 'red local';
        status.textContent = `Escaneo completado en ${res.elapsed_ms} ms (${localStr}) · ${devs.length} dispositivo(s) encontrado(s).`;
      }
      if (!devs.length) {
        body.innerHTML = '<tr><td colspan="6" class="hint">No se detectaron cámaras IP en esta red. Verifique que estén en la misma VLAN o que el firewall permita UDP multicast.</td></tr>';
      } else {
        body.innerHTML = devs.map((d, idx) => {
          const protos = (d.protocols || [d.protocol]).join(' / ');
          const macSer = [d.mac ? `MAC: ${esc(d.mac)}` : '', d.serial ? `S/N: ${esc(d.serial)}` : ''].filter(Boolean).join('<br>') || '—';
          const ports = [
            d.rtsp_port ? `RTSP:${d.rtsp_port}` : '',
            d.http_port ? `HTTP:${d.http_port}` : '',
            d.sdk_port ? `SDK:${d.sdk_port}` : '',
            d.activated === 'true' ? 'Activada' : (d.activated === 'false' ? 'Inactiva' : ''),
          ].filter(Boolean).join(' · ') || '—';
          const modelLabel = [d.vendor, d.model].filter(Boolean).join(' · ');
          return `<tr>
            <td><code>${esc(d.ip)}</code>${d.mask ? `<br><small class="hint">${esc(d.mask)}</small>` : ''}</td>
            <td><span class="badge">${esc(protos)}</span></td>
            <td>${esc(modelLabel)}</td>
            <td><small>${macSer}</small></td>
            <td><small>${esc(ports)}</small></td>
            <td><button type="button" class="btn sm" data-discover-idx="${idx}">Seleccionar</button></td>
          </tr>`;
        }).join('');
      }
    } catch (err) {
      if (body) body.innerHTML = `<tr><td colspan="6" class="hint">Error al escanear la red: ${esc(err.message)}</td></tr>`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Buscar cámaras en red';
    }
  });

  const camSearchInput = $('#cam-search-input');
  const camSearchClear = $('#cam-search-clear');
  camSearchInput?.addEventListener('input', (e) => {
    state.camSearchQuery = e.target.value.trim().toLowerCase();
    if (camSearchClear) camSearchClear.style.display = state.camSearchQuery ? 'block' : 'none';
    renderCamList();
  });
  camSearchClear?.addEventListener('click', () => {
    if (camSearchInput) {
      camSearchInput.value = '';
      camSearchInput.focus();
    }
    state.camSearchQuery = '';
    camSearchClear.style.display = 'none';
    renderCamList();
  });

  $$('.prio-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.prio-chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.camFilterPriority = btn.dataset.prio || 'todas';
      renderCamList();
    });
  });

  $('#ca-filter-unknown')?.addEventListener('change', loadCameraActivityEvents);
  $('#btn-ca-close')?.addEventListener('click', closeCameraActivityModal);
  $('#btn-ca-x')?.addEventListener('click', closeCameraActivityModal);
  $('#cam-activity-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'cam-activity-modal') closeCameraActivityModal();
  });
  $('#ca-table-body')?.addEventListener('click', (e) => {
    const workerEl = e.target.closest('[data-action="view-worker"]');
    if (workerEl) return hooks.viewWorkerDetail(Number(workerEl.dataset.personId));
    const enrollBtn = e.target.closest('[data-action="enroll-unknown"]');
    if (enrollBtn) {
      hooks.openEnrollUnknown(
        enrollBtn.dataset.snapshot,
        Number(enrollBtn.dataset.eventId || 0),
        enrollBtn.dataset.camName,
        enrollBtn.dataset.tsStr,
      );
    }
  });
}
