import { api } from './api.js';
import { hooks, state } from './state.js';
import { $, $$, esc, fmt, lockBodyScroll, safeFileUrl, showNotice } from './utils.js';

let petitionsCache = [];

export async function openAnalystRequestModal(pid) {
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
    showNotice(`Error cargando datos del trabajador: ${err.message}`, true);
  }
}

export function closeAnalystRequestModal() {
  $('#analyst-request-modal')?.classList.add('hidden');
  lockBodyScroll(false);
}

export async function openAnalystDeleteModal(pid) {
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
    showNotice(`Error cargando datos del trabajador: ${err.message}`, true);
  }
}

export function closeAnalystDeleteModal() {
  $('#analyst-delete-modal')?.classList.add('hidden');
  lockBodyScroll(false);
}

export function openOperatorReviewModal(snapshot, eventId, cameraName, timeStr) {
  $('#orm-snapshot').value = snapshot || '';
  $('#orm-event-id').value = eventId || 0;
  $('#orm-cam-name').value = cameraName || '';
  $('#orm-ts').value = timeStr || '';
  $('#orm-preview-img').src = snapshot ? safeFileUrl('/snapshots', snapshot) : '';
  $('#orm-camera-name').textContent = cameraName || 'Cámara';
  $('#orm-time').textContent = timeStr || new Date().toLocaleTimeString('es');
  $('#orm-motivo').value = '';
  $('#orm-msg').textContent = '';
  $('#orm-msg').className = 'msg';
  $('#operator-review-modal').classList.remove('hidden');
  lockBodyScroll(true);
  $('#orm-motivo').focus();
}

export function closeOperatorReviewModal() {
  $('#operator-review-modal')?.classList.add('hidden');
  lockBodyScroll(false);
}

export async function loadPetitions() {
  const tbody = $('#peticiones-tbody');
  const emptyEl = $('#peticiones-empty');
  if (!tbody) return;
  try {
    const list = await api('/api/peticiones');
    petitionsCache = list;
    const dateFilter = $('#req-date-filter')?.value || '';
    let filtered = state.currentPetitionFilter === 'todas'
      ? list
      : list.filter((p) => p.estado === state.currentPetitionFilter);
    if (dateFilter) {
      filtered = filtered.filter((p) => {
        const d = new Date((p.created_at || 0) * 1000);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}` === dateFilter;
      });
    }

    if (!filtered.length) {
      tbody.innerHTML = '';
      if (emptyEl) emptyEl.style.display = 'block';
      return;
    }
    if (emptyEl) emptyEl.style.display = 'none';

    tbody.innerHTML = filtered.map((p) => {
      let detHtml = '-';
      let personHtml = `<strong>${esc(p.person_name)}</strong><br><small style="color:var(--muted);">ID: ${esc(p.person_id)}</small>`;
      let tipoBadge = '';
      let d = {};
      try { d = JSON.parse(p.detalles_json); } catch {}

      if (p.tipo === 'modificar_trabajador') {
        tipoBadge = '<span class="badge info">Modificación</span>';
        const changes = [];
        if (d.name) changes.push(`Nombre: <b>${esc(d.name)}</b>`);
        if (d.ficha) changes.push(`Ficha: ${esc(d.ficha)}`);
        if (d.cedula) changes.push(`Cédula: ${esc(d.cedula)}`);
        if (d.gerencia) changes.push(`Gerencia: ${esc(d.gerencia)}`);
        if (d.cargo) changes.push(`Cargo: ${esc(d.cargo)}`);
        if (d.turno) changes.push(`Turno: ${esc(d.turno)}`);
        detHtml = `<div style="font-size:0.8rem; line-height:1.4;">${changes.join(' · ')}</div>`;
      } else if (p.tipo === 'eliminar_trabajador') {
        tipoBadge = '<span class="badge danger">Eliminación</span>';
        detHtml = '<span class="text-danger" style="font-size:0.8rem; font-weight:600;">Solicitud de desincorporación y borrado</span>';
      } else if (p.tipo === 'revisar_desconocido') {
        tipoBadge = '<span class="badge amber">Revisión desconocido</span>';
        const snapUrl = safeFileUrl('/snapshots', d.snapshot);
        const imgEl = d.snapshot
          ? `<a href="${snapUrl}" target="_blank" rel="noopener" title="Ver captura"><img src="${snapUrl}" style="width:38px; height:38px; border-radius:6px; object-fit:cover; vertical-align:middle; margin-right:8px; border:1px solid var(--border);"></a>`
          : '';
        personHtml = `<div style="display:flex; align-items:center;">${imgEl}<div><strong>Desconocido</strong><br><small style="color:var(--muted);">${esc(d.camera_name || '')}</small></div></div>`;
        detHtml = `<div style="font-size:0.8rem; line-height:1.4;">Cámara: <b>${esc(d.camera_name || '-')}</b><br>Hora: <span class="text-info">${esc(d.time_str || '-')}</span></div>`;
      }

      const safeEstado = esc(p.estado);
      const statusPill = `<span class="status-pill ${safeEstado}">${safeEstado}</span>`;

      let actionHtml = '';
      if (p.estado === 'pendiente' && state.currentRole === 'admin') {
        if (p.tipo === 'revisar_desconocido') {
          actionHtml = `
            <div class="action-btn-group">
              <button type="button" class="btn-req-action btn-req-approve" data-pet-action="approve" data-id="${p.id}" title="Marcar como revisado">Atendido</button>
              <button type="button" class="btn-req-action btn-req-enroll" data-pet-action="enroll" data-id="${p.id}" title="Registrar trabajador en nómina">Registrar</button>
              <button type="button" class="btn-req-action btn-req-reject" data-pet-action="reject" data-id="${p.id}" title="Descartar solicitud">Descartar</button>
            </div>`;
        } else {
          actionHtml = `
            <div class="action-btn-group">
              <button type="button" class="btn-req-action btn-req-approve" data-pet-action="approve" data-id="${p.id}">Aprobar</button>
              <button type="button" class="btn-req-action btn-req-reject" data-pet-action="reject" data-id="${p.id}">Rechazar</button>
            </div>`;
        }
      } else if (p.respondido_por) {
        actionHtml = `<small style="color:var(--muted); font-size:0.75rem;">Resp: ${esc(p.respondido_por)}</small>`;
      } else {
        actionHtml = '<span style="color:var(--muted); font-size:0.8rem;">-</span>';
      }

      const isOp = String(p.solicitante || '').startsWith('Operador');
      const solicitanteBadge = isOp
        ? `<span class="badge amber">${esc(p.solicitante)}</span>`
        : `<span class="badge info">${esc(p.solicitante)}</span>`;

      return `<tr>
        <td style="white-space:nowrap; font-size:0.8rem;">${esc(fmt(p.created_at))}</td>
        <td>${solicitanteBadge}</td>
        <td>${tipoBadge}</td>
        <td>${personHtml}</td>
        <td>${detHtml}</td>
        <td class="text-secondary" style="max-width:220px; font-size:0.8rem;">${esc(p.motivo || 'Sin justificación')}</td>
        <td>${statusPill}</td>
        <td style="text-align:right;">${actionHtml}</td>
      </tr>`;
    }).join('');
  } catch (err) {
    console.error('Error cargando peticiones:', err);
  }
}

async function responderPeticion(pid, estado) {
  const accion = estado === 'aprobada' ? 'aprobar y aplicar los cambios de' : 'rechazar';
  if (!confirm(`¿Está seguro de ${accion} esta petición?`)) return;
  try {
    await api(`/api/peticiones/${pid}/responder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ estado }),
    });
    loadPetitions();
    updatePetitionsBadge();
    hooks.loadPersons();
    hooks.loadStats();
  } catch (err) {
    showNotice(`Error al responder petición: ${err.message}`, true);
  }
}

export async function updatePetitionsBadge() {
  if (state.currentRole !== 'admin') return;
  try {
    const list = await api('/api/peticiones?estado=pendiente');
    const badge = $('#badge-requests-count');
    if (!badge) return;
    if (list.length > 0) {
      badge.textContent = list.length;
      badge.style.display = 'inline-flex';
    } else {
      badge.style.display = 'none';
    }
  } catch {}
}

export function initPetitions() {
  $('#peticiones-tbody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pet-action]');
    if (!btn) return;
    const action = btn.dataset.petAction;
    const id = Number(btn.dataset.id);
    if (action === 'approve') return responderPeticion(id, 'aprobada');
    if (action === 'reject') return responderPeticion(id, 'rechazada');
    if (action === 'enroll') {
      const p = petitionsCache.find((x) => x.id === id);
      if (!p) return;
      let d = {};
      try { d = JSON.parse(p.detalles_json); } catch {}
      hooks.openEnrollUnknown(d.snapshot || '', d.event_id || 0, d.camera_name || '', d.time_str || '', 'media', '', p.id);
    }
  });

  $$('.req-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.req-filter-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.currentPetitionFilter = btn.dataset.reqFilter || 'todas';
      loadPetitions();
    });
  });

  $('#btn-arm-close')?.addEventListener('click', closeAnalystRequestModal);
  $('#btn-arm-cancel')?.addEventListener('click', closeAnalystRequestModal);
  $('#analyst-request-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'analyst-request-modal') closeAnalystRequestModal();
  });
  $('#btn-arm-submit')?.addEventListener('click', async () => {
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
      turno_salida: $('#arm-turno').value,
    };
    try {
      await api('/api/peticiones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo: 'modificar_trabajador',
          person_id: pid,
          person_name: name,
          detalles,
          motivo,
        }),
      });
      msgEl.textContent = '✔ Petición enviada al Administrador para su autorización';
      msgEl.className = 'msg ok';
      setTimeout(closeAnalystRequestModal, 1000);
    } catch (err) {
      msgEl.textContent = `✖ ${err.message}`;
      msgEl.className = 'msg err';
    }
  });

  $('#btn-adm-close')?.addEventListener('click', closeAnalystDeleteModal);
  $('#btn-adm-cancel')?.addEventListener('click', closeAnalystDeleteModal);
  $('#analyst-delete-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'analyst-delete-modal') closeAnalystDeleteModal();
  });
  $('#btn-adm-submit')?.addEventListener('click', async () => {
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
          tipo: 'eliminar_trabajador',
          person_id: pid,
          person_name: name,
          detalles: {},
          motivo,
        }),
      });
      msgEl.textContent = '✔ Solicitud de baja enviada al Administrador';
      msgEl.className = 'msg ok';
      setTimeout(closeAnalystDeleteModal, 1000);
    } catch (err) {
      msgEl.textContent = `✖ ${err.message}`;
      msgEl.className = 'msg err';
    }
  });

  const reqDateInput = $('#req-date-filter');
  const reqDateClear = $('#btn-req-date-clear');
  const syncDateClear = () => {
    if (reqDateClear) reqDateClear.style.display = reqDateInput?.value ? 'inline-flex' : 'none';
  };
  reqDateInput?.addEventListener('change', () => {
    syncDateClear();
    loadPetitions();
  });
  reqDateClear?.addEventListener('click', () => {
    if (reqDateInput) reqDateInput.value = '';
    syncDateClear();
    loadPetitions();
  });
  $('#btn-orm-close')?.addEventListener('click', closeOperatorReviewModal);
  $('#btn-orm-cancel')?.addEventListener('click', closeOperatorReviewModal);
  $('#operator-review-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'operator-review-modal') closeOperatorReviewModal();
  });
  $('#btn-orm-submit')?.addEventListener('click', async () => {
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
          tipo: 'revisar_desconocido',
          person_id: eventId,
          person_name: 'Desconocido',
          detalles: { snapshot, event_id: eventId, camera_name: cameraName, time_str: timeStr },
          motivo,
        }),
      });
      msgEl.textContent = '✔ Solicitud de revisión enviada al Administrador';
      msgEl.className = 'msg ok';
      setTimeout(closeOperatorReviewModal, 1000);
    } catch (err) {
      msgEl.textContent = `✖ ${err.message}`;
      msgEl.className = 'msg err';
    }
  });
}
