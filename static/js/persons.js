import { api } from './api.js';
import { hooks, state } from './state.js';
import {
  $,
  $$,
  SHIFT_HOURS,
  esc,
  getPriorityBadge,
  lockBodyScroll,
  safeFileUrl,
  showNotice,
} from './utils.js';

const WORKER_FIELDS = ['ficha', 'cedula', 'gerencia', 'departamento', 'cargo', 'turno'];
let currentEuPhotoTab = 'snap';
let personsCache = [];
let personSearchQuery = '';

export function updateEnrollPreview() {
  const id = $('#p-cam')?.value;
  if (id && $('#enroll-img')) {
    $('#enroll-img').src = `/stream/${encodeURIComponent(id)}?t=${Date.now()}`;
  }
}

function pMsg(text, ok) {
  const m = $('#p-msg');
  if (!m) return;
  m.textContent = text;
  m.className = `msg ${ok ? 'ok' : 'err'}`;
}

function appendWorkerFields(fd) {
  WORKER_FIELDS.forEach((k) => {
    const el = $(`#p-${k}`);
    if (el) fd.append(k, el.value.trim());
  });
  const tVal = $('#p-turno') ? $('#p-turno').value.trim() : 'Turno A';
  fd.append('turno_entrada', tVal);
  fd.append('turno_salida', tVal);
}

function clearWorkerForm() {
  ['name', 'ficha', 'cedula', 'gerencia', 'departamento', 'cargo'].forEach((k) => {
    const el = $(`#p-${k}`);
    if (el) el.value = '';
  });
  if ($('#p-turno')) $('#p-turno').value = 'Turno A';
}

function renderPersonGrid() {
  const grid = $('#person-grid');
  if (!grid) return;
  const q = personSearchQuery.trim().toLowerCase();
  const filtered = q
    ? personsCache.filter((p) => {
      const hay = `${p.name || ''} ${p.ficha || ''} ${p.cedula || ''} ${p.cargo || ''} ${p.departamento || ''} ${p.gerencia || ''}`.toLowerCase();
      return hay.includes(q);
    })
    : personsCache;

  const badge = $('#person-count-badge');
  if (badge) {
    if (!personsCache.length) {
      badge.textContent = '0 trabajadores';
    } else if (filtered.length === personsCache.length) {
      badge.textContent = `${personsCache.length} ${personsCache.length === 1 ? 'trabajador' : 'trabajadores'}`;
    } else {
      badge.textContent = `${filtered.length} de ${personsCache.length} trabajadores`;
    }
  }

  grid.innerHTML = filtered.length ? filtered.map((p) => {
    let actionsHtml = '';
    if (state.currentRole === 'admin') {
      actionsHtml = `
        <div class="person-actions">
          <button type="button" class="btn sm" data-person-action="edit" data-id="${p.id}">Modificar</button>
          <button type="button" class="btn sm danger" data-person-action="delete" data-id="${p.id}">Eliminar</button>
        </div>`;
    } else if (state.currentRole === 'analista') {
      actionsHtml = `
        <div class="person-actions">
          <button type="button" class="btn sm" data-person-action="req-edit" data-id="${p.id}" title="Enviar solicitud de modificación al Administrador">Solicitar cambio</button>
          <button type="button" class="btn sm danger" data-person-action="req-delete" data-id="${p.id}" title="Enviar solicitud de baja al Administrador">Solicitar baja</button>
        </div>`;
    }
    const photoUrl = safeFileUrl('/faces', p.photo);
    const mediaHtml = photoUrl
      ? `<img src="${photoUrl}" alt="${esc(p.name)}" loading="lazy">`
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"></path></svg>';
    const turnoVal = p.turno || p.turno_entrada || 'Turno A';
    const shiftCls = turnoVal.includes('B') ? 'shift-b' : (turnoVal.includes('C') ? 'shift-c' : 'shift-a');
    const samplesCount = p.samples ?? p.embeddings ?? 0;
    const idLine = [p.ficha ? `Ficha ${esc(p.ficha)}` : '', p.cedula ? `CI ${esc(p.cedula)}` : ''].filter(Boolean).join(' · ');
    return `
    <div class="person">
      <div class="person-media" data-person-action="detail" data-id="${p.id}" title="Clic para ver ficha detallada">${mediaHtml}</div>
      <div class="person-body">
        <strong data-person-action="detail" data-id="${p.id}" title="Clic para ver ficha detallada">${esc(p.name)}</strong>
        ${idLine ? `<small>${idLine}</small>` : ''}
        ${p.cargo ? `<small>${esc(p.cargo)}</small>` : ''}
        ${p.departamento || p.gerencia ? `<small>${esc([p.departamento, p.gerencia].filter(Boolean).join(' · '))}</small>` : ''}
        <div class="person-meta-row">
          <span class="badge-shift ${shiftCls}" title="${esc(SHIFT_HOURS[turnoVal] || turnoVal)}">${esc(turnoVal)}</span>
          <small>${esc(samplesCount)} muestras</small>
        </div>
        ${!p.ficha && !p.cedula ? '<small class="missing">Faltan datos de ficha/cédula</small>' : ''}
        ${actionsHtml}
      </div>
    </div>`;
  }).join('') : `<p class="hint">${q ? 'No se encontraron trabajadores con ese criterio.' : 'Aún no hay trabajadores registrados.'}</p>`;
}

export async function loadPersons() {
  const grid = $('#person-grid');
  if (!grid) return;
  try {
    personsCache = await api('/api/persons');
    renderPersonGrid();
  } catch (err) {
    grid.innerHTML = `<p class="msg err">${esc(err.message)}</p>`;
  }
}

async function deletePerson(id) {
  if (!confirm('¿Eliminar este trabajador?')) return;
  try {
    await api(`/api/persons/${id}`, { method: 'DELETE' });
    await loadPersons();
    hooks.loadStats();
  } catch (err) {
    showNotice(err.message, true);
  }
}

export async function editPerson(id) {
  try {
    const p = await api(`/api/persons/${id}`);
    $('#w-id').value = p.id;
    $('#w-name').value = p.name || '';
    WORKER_FIELDS.forEach((k) => {
      const el = $(`#w-${k}`);
      if (el) el.value = p[k] || (k === 'turno' ? (p.turno || p.turno_entrada || 'Turno A') : '');
    });
    $('#w-msg').textContent = '';
    $('#w-msg').className = 'msg';
    $('#worker-modal').classList.remove('hidden');
    lockBodyScroll(true);
    $('#w-name').focus();
  } catch (e) {
    showNotice(e.message, true);
  }
}

export function closeWorkerModal() {
  $('#worker-modal')?.classList.add('hidden');
  lockBodyScroll(false);
}

export async function viewWorkerDetail(pid) {
  if (!pid) return;
  try {
    const p = await api(`/api/persons/${pid}`);
    state.currentDetailPersonId = p.id;
    $('#wd-name').textContent = p.name || 'Sin nombre';
    $('#wd-cargo-subtitle').textContent = p.cargo || p.gerencia || 'Trabajador ALCASA';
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
      photoEl.src = safeFileUrl('/faces', p.photo);
      photoEl.classList.remove('hidden');
      phPlaceholder.classList.add('hidden');
    } else {
      photoEl.removeAttribute('src');
      photoEl.classList.add('hidden');
      phPlaceholder.classList.remove('hidden');
    }

    const btnWdEdit = $('#btn-wd-edit');
    if (btnWdEdit) {
      if (state.currentRole === 'operador') {
        btnWdEdit.style.display = 'none';
      } else if (state.currentRole === 'analista') {
        btnWdEdit.style.display = '';
        btnWdEdit.textContent = 'Solicitar modificación';
      } else {
        btnWdEdit.style.display = '';
        btnWdEdit.textContent = 'Modificar';
      }
    }

    $('#worker-detail-modal').classList.remove('hidden');
    lockBodyScroll(true);
  } catch (err) {
    showNotice(`No se pudo cargar la información del trabajador: ${err.message}`, true);
  }
}

export function closeWorkerDetailModal() {
  $('#worker-detail-modal')?.classList.add('hidden');
  lockBodyScroll(false);
  state.currentDetailPersonId = null;
}

function setEuPhotoTab(tab) {
  currentEuPhotoTab = tab;
  $('#tab-eu-snap')?.classList.toggle('active', tab === 'snap');
  $('#tab-eu-file')?.classList.toggle('active', tab === 'file');
  if ($('#eu-panel-snap')) $('#eu-panel-snap').style.display = tab === 'snap' ? 'flex' : 'none';
  if ($('#eu-panel-file')) $('#eu-panel-file').style.display = tab === 'file' ? 'block' : 'none';
}

export function openEnrollUnknown(snapshot, eventId, camName = '', tsStr = '', camPriority = 'media', camLocation = '', petitionId = null) {
  state.pendingPetitionId = petitionId || null;
  $('#eu-snapshot').value = snapshot || '';
  $('#eu-event-id').value = eventId || '';
  $('#eu-preview-img').src = safeFileUrl('/snapshots', snapshot);
  const badgeHtml = getPriorityBadge(camPriority, camLocation);
  const recepLoc = (camPriority.toLowerCase() === 'recepcion' && camLocation)
    ? ` <span class="badge-cam-loc">${esc(camLocation)}</span>`
    : '';
  $('#eu-meta-text').innerHTML = `Cámara: <strong>${esc(camName || 'Cámara')}</strong> ${badgeHtml}${recepLoc}<br>Fecha: ${esc(tsStr || 'Reciente')}`;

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
}

export function closeEnrollUnknownModal() {
  state.pendingPetitionId = null;
  $('#enroll-unknown-modal')?.classList.add('hidden');
  lockBodyScroll(false);
  $('#eu-preview-img')?.removeAttribute('src');
  $('#eu-file-preview-img')?.removeAttribute('src');
  if ($('#eu-file-preview-wrap')) $('#eu-file-preview-wrap').style.display = 'none';
  if ($('#eu-photo-file')) $('#eu-photo-file').value = '';
  if ($('#eu-msg')) {
    $('#eu-msg').textContent = '';
    $('#eu-msg').className = 'msg';
  }
}

export function initPersons() {
  // Tabs estrictamente acotadas al panel de registro de trabajador (corrige colisión global)
  $$('#view-persons .tab[data-tab]').forEach((t) => {
    t.addEventListener('click', () => {
      $$('#view-persons .tab[data-tab]').forEach((x) => x.classList.toggle('active', x === t));
      $('#tb-cam')?.classList.toggle('hidden', t.dataset.tab !== 'cam');
      $('#tb-file')?.classList.toggle('hidden', t.dataset.tab !== 'file');
    });
  });

  $('#p-cam')?.addEventListener('change', updateEnrollPreview);

  $('#btn-capture')?.addEventListener('click', async () => {
    const name = $('#p-name').value.trim();
    if (!name) return pMsg('Ingrese el nombre del trabajador', false);
    const btn = $('#btn-capture');
    btn.disabled = true;
    btn.textContent = 'Capturando… gire levemente la cabeza';
    try {
      const fd = new FormData();
      fd.append('name', name);
      fd.append('camera_id', $('#p-cam').value);
      fd.append('samples', 8);
      appendWorkerFields(fd);
      const r = await api('/api/persons/capture', { method: 'POST', body: fd });
      pMsg(`✔ ${name} registrado con ${r.samples} muestras`, true);
      clearWorkerForm();
      loadPersons();
      hooks.loadStats();
    } catch (e) {
      pMsg(e.message, false);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Capturar y registrar';
    }
  });

  $('#btn-upload')?.addEventListener('click', async () => {
    const name = $('#p-name').value.trim();
    const files = $('#p-files').files;
    if (!name || !files.length) return pMsg('Ingrese el nombre y seleccione fotos', false);
    const fd = new FormData();
    fd.append('name', name);
    [...files].forEach((f) => fd.append('files', f));
    appendWorkerFields(fd);
    try {
      const r = await api('/api/persons/upload', { method: 'POST', body: fd });
      pMsg(`✔ ${name} registrado con ${r.samples} muestras`, true);
      clearWorkerForm();
      $('#p-files').value = '';
      loadPersons();
      hooks.loadStats();
    } catch (e) {
      pMsg(e.message, false);
    }
  });

  const pSearch = $('#person-search-input');
  const pClear = $('#person-search-clear');
  pSearch?.addEventListener('input', (e) => {
    personSearchQuery = e.target.value;
    if (pClear) pClear.style.display = personSearchQuery.trim() ? 'inline-flex' : 'none';
    renderPersonGrid();
  });
  pClear?.addEventListener('click', () => {
    if (pSearch) {
      pSearch.value = '';
      pSearch.focus();
    }
    personSearchQuery = '';
    pClear.style.display = 'none';
    renderPersonGrid();
  });

  $('#person-grid')?.addEventListener('click', (e) => {
    const el = e.target.closest('[data-person-action]');
    if (!el) return;
    const action = el.dataset.personAction;
    const id = Number(el.dataset.id);
    if (action === 'detail') viewWorkerDetail(id);
    else if (action === 'edit') editPerson(id);
    else if (action === 'delete') deletePerson(id);
    else if (action === 'req-edit') hooks.openAnalystRequestModal(id);
    else if (action === 'req-delete') hooks.openAnalystDeleteModal(id);
  });

  $('#btn-w-cancel')?.addEventListener('click', closeWorkerModal);
  $('#btn-w-x')?.addEventListener('click', closeWorkerModal);
  $('#worker-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'worker-modal') closeWorkerModal();
  });
  $('#btn-w-save')?.addEventListener('click', async () => {
    const id = $('#w-id').value;
    const body = { name: $('#w-name').value.trim() };
    WORKER_FIELDS.forEach((k) => { body[k] = $(`#w-${k}`).value.trim(); });
    const tVal = body.turno || 'Turno A';
    body.turno_entrada = tVal;
    body.turno_salida = tVal;
    if (!body.name) {
      $('#w-msg').textContent = 'El nombre es obligatorio';
      $('#w-msg').className = 'msg err';
      return;
    }
    try {
      await api(`/api/persons/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      closeWorkerModal();
      loadPersons();
    } catch (e) {
      $('#w-msg').textContent = e.message;
      $('#w-msg').className = 'msg err';
    }
  });

  $('#btn-wd-close')?.addEventListener('click', closeWorkerDetailModal);
  $('#btn-wd-x')?.addEventListener('click', closeWorkerDetailModal);
  $('#btn-wd-edit')?.addEventListener('click', () => {
    const pid = state.currentDetailPersonId;
    closeWorkerDetailModal();
    if (!pid) return;
    if (state.currentRole === 'analista') hooks.openAnalystRequestModal(pid);
    else editPerson(pid);
  });
  $('#worker-detail-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'worker-detail-modal') closeWorkerDetailModal();
  });

  $('#tab-eu-snap')?.addEventListener('click', () => setEuPhotoTab('snap'));
  $('#tab-eu-file')?.addEventListener('click', () => setEuPhotoTab('file'));
  $('#eu-photo-file')?.addEventListener('change', (e) => {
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
  });

  $('#btn-eu-close')?.addEventListener('click', closeEnrollUnknownModal);
  $('#btn-eu-cancel')?.addEventListener('click', closeEnrollUnknownModal);
  $('#enroll-unknown-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'enroll-unknown-modal') closeEnrollUnknownModal();
  });

  $('#btn-eu-save')?.addEventListener('click', async () => {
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
      if (!file) {
        $('#eu-msg').textContent = 'Seleccione un archivo de imagen o use la captura de cámara';
        $('#eu-msg').className = 'msg err';
        return;
      }
      fd.append('photo', file);
    }

    const petitionId = state.pendingPetitionId;
    try {
      $('#eu-msg').textContent = 'Analizando biometría facial y registrando...';
      $('#eu-msg').className = 'msg hint';
      const res = await api('/api/persons/from_snapshot', { method: 'POST', body: fd });
      if (petitionId) {
        try {
          await api(`/api/peticiones/${petitionId}/responder`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              estado: 'aprobada',
              respuesta_notas: 'Trabajador registrado formalmente en nómina',
            }),
          });
          hooks.loadPetitions();
          hooks.updatePetitionsBadge();
        } catch {}
      }
      $('#eu-msg').textContent = `✔ ${res.name} registrado en nómina con éxito`;
      $('#eu-msg').className = 'msg ok';
      setTimeout(() => {
        closeEnrollUnknownModal();
        hooks.loadEvents();
        hooks.loadAttendance();
        loadPersons();
        hooks.loadStats();
        if (state.currentActivityCamId) hooks.loadCameraActivityEvents();
      }, 700);
    } catch (err) {
      $('#eu-msg').textContent = err.message;
      $('#eu-msg').className = 'msg err';
    }
  });
}
