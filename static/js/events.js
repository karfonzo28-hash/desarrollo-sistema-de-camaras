import { api } from './api.js';
import { hooks, state } from './state.js';
import {
  $,
  SHIFT_HOURS,
  beep,
  esc,
  fmt,
  getPriorityBadge,
  safeFileUrl,
} from './utils.js';

export function evRow(e) {
  const isRecognized = !e.is_unknown && e.person_id;
  const cam = state.cameras.find((c) => c.id === e.camera_id) || state.cameras.find((c) => c.name === e.camera_name);
  const prio = e.camera_priority || cam?.priority || 'media';
  const loc = (e.camera_location !== undefined && e.camera_location !== null) ? e.camera_location : (cam?.location || '');
  const camBadge = getPriorityBadge(prio, loc);
  const recepLocBadge = (prio.toLowerCase() === 'recepcion' && loc)
    ? `<small class="badge-cam-loc" style="font-size:.68rem;">📍 ${esc(loc)}</small>`
    : '';
  const snapUrl = safeFileUrl('/snapshots', e.snapshot);

  let badgeHtml;
  let regHtml;
  if (isRecognized) {
    badgeHtml = `<span class="badge clickable" data-ev-action="view-worker" data-person-id="${esc(e.person_id)}" title="Clic para ver ficha detallada de ${esc(e.name)}">${esc(e.name)}</span>`;
    regHtml = '<span class="badge-registered-ok" title="Trabajador registrado en nómina">✔ Registrado</span>';
  } else if (state.currentRole === 'operador') {
    badgeHtml = e.is_reincident
      ? `<span class="badge reincident" title="${esc(e.notes || 'Sujeto desconocido reincidente')}">Reincidente</span><br><small style="color:#fb923c; font-size:.72rem;">${esc(e.notes || '')}</small>`
      : `<span class="badge ${e.is_unknown ? 'unknown' : ''}">${esc(e.name)}</span>`;
    regHtml = `<button type="button" class="btn-review-unknown" data-ev-action="op-review" data-snapshot="${esc(e.snapshot || '')}" data-event-id="${esc(e.id)}" data-cam-name="${esc(e.camera_name || '')}" data-ts-str="${esc(fmt(e.ts))}" title="Solicitar revisión de este desconocido al Administrador">📬 Pedir Revisión</button>`;
  } else if (e.is_reincident) {
    badgeHtml = `<span class="badge reincident" title="${esc(e.notes || 'Sujeto desconocido reincidente')}">Reincidente</span><br><small style="color:#fb923c; font-size:.72rem;">${esc(e.notes || '')}</small>`;
    regHtml = `<button type="button" class="btn-enroll-unknown" data-ev-action="enroll" data-snapshot="${esc(e.snapshot || '')}" data-event-id="${esc(e.id)}" data-cam-name="${esc(e.camera_name || '')}" data-ts-str="${esc(fmt(e.ts))}" data-prio="${esc(prio)}" data-loc="${esc(loc)}" title="Registrar trabajador en el sistema">Registrar</button>`;
  } else {
    badgeHtml = `<span class="badge ${e.is_unknown ? 'unknown' : ''}">${esc(e.name)}</span>`;
    regHtml = `<button type="button" class="btn-enroll-unknown" data-ev-action="enroll" data-snapshot="${esc(e.snapshot || '')}" data-event-id="${esc(e.id)}" data-cam-name="${esc(e.camera_name || '')}" data-ts-str="${esc(fmt(e.ts))}" data-prio="${esc(prio)}" data-loc="${esc(loc)}" title="Registrar trabajador en el sistema">Registrar</button>`;
  }

  const shiftVal = e.shift || 'Turno A';
  const shiftCls = shiftVal.includes('B') ? 'shift-b' : (shiftVal.includes('C') ? 'shift-c' : 'shift-a');
  const shiftBadge = `<span class="badge-shift ${shiftCls}">${esc(shiftVal)}</span>`;

  return `<tr>
    <td><a href="${snapUrl}" target="_blank" rel="noopener"><img src="${snapUrl}" alt=""></a></td>
    <td>${esc(fmt(e.ts))}</td>
    <td>${shiftBadge}</td>
    <td>${esc(e.camera_name)}</td>
    <td>${badgeHtml}</td>
    <td><div style="display:inline-flex; align-items:center; gap:4px; flex-wrap:wrap;">${camBadge}${recepLocBadge}</div></td>
    <td>${regHtml}</td>
    <td>${(Number(e.score || 0) * 100).toFixed(1)}%</td></tr>`;
}

export async function loadEvents() {
  const tbody = $('#ev-body');
  if (!tbody) return;
  const unk = $('#ev-unknown')?.checked || false;
  const reinc = $('#ev-reincident')?.checked || false;
  try {
    const list = await api(`/api/events?limit=200&unknown_only=${unk}&reincident_only=${reinc}`);
    tbody.innerHTML = list.map(evRow).join('') || '<tr><td colspan="8" class="hint">Sin registros</td></tr>';
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="msg err">${esc(err.message)}</td></tr>`;
  }
}

export async function loadAttendance() {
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
    const list = await api(`/api/attendance${date ? `?date=${encodeURIComponent(date)}` : ''}`);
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
        statusBadge = '<span class="badge" style="background:rgba(56,189,248,.18); color:#38bdf8; border:1px solid rgba(56,189,248,.45); font-weight:600;">🚪 Ha salido del área de trabajo</span>';
      } else if (isExt || (a.status || '').includes('extendido')) {
        statusBadge = '<span class="badge" style="background:rgba(249,115,22,.22); color:#fb923c; border:1px solid rgba(249,115,22,.45); font-weight:600;">⚡ En planta (Turno extendido)</span>';
      } else {
        statusBadge = '<span class="badge" style="background:rgba(34,197,94,.15); color:#4ade80; border:1px solid rgba(74,222,128,.3); font-weight:600;">🟢 En planta</span>';
      }

      const firstCam = state.cameras.find((c) => c.name === a.first_camera);
      const lastCam = state.cameras.find((c) => c.name === a.last_camera);
      const lastPrio = a.last_camera_priority || lastCam?.priority || 'media';

      return `<tr>
        <td>
          <strong class="clickable" style="color:var(--ok); text-decoration:underline dotted;" data-att-worker="${esc(a.person_id)}" title="Ver detalles de ${esc(a.person_name)}">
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
          ${firstCam ? `<div style="margin-top:2px;">${getPriorityBadge(firstCam.priority, firstCam.location)}</div>` : ''}
        </td>
        <td>
          <strong style="color:var(--text);">${esc(a.last_time || '-')}</strong><br>
          <small style="color:var(--muted); font-size:.72rem;">📍 ${esc(a.last_camera || 'Cámara')}</small>
          <div style="margin-top:2px;">${getPriorityBadge(lastPrio, lastCam?.location || '')}</div>
        </td>
        <td>
          <span class="badge-shift ${shiftClass}">
            ${isExt ? '⚡ ' : ''}${esc(a.shifts_summary || a.first_shift || 'Turno A')}
          </span>
        </td>
        <td>
          <span style="font-weight:600; color:${isExt ? '#fb923c' : (isExit ? '#38bdf8' : 'var(--text)')};">${esc(durationStr)}</span>
        </td>
        <td>${statusBadge}</td>
      </tr>`;
    }).join('');
  } catch (err) {
    console.error('Error cargando asistencia:', err);
  }
}

export function addFeed(e) {
  const feed = $('#live-feed');
  if (!feed) return;
  const li = document.createElement('li');
  const isReincident = Boolean(e.is_reincident);
  li.className = `feed-item ${e.is_unknown ? 'unknown' : ''} ${isReincident ? 'reincident' : ''}`;
  const isRecognized = !e.is_unknown && e.person_id;
  let nameHtml;
  if (isRecognized) {
    nameHtml = `<strong style="cursor:pointer; text-decoration:underline dotted; color:var(--ok);" data-feed-worker="${esc(e.person_id)}" title="Ver ficha del trabajador">${esc(e.name)}</strong>`;
  } else if (isReincident) {
    nameHtml = '<strong style="color:#fb923c;">🚨 Desconocido REINCIDENTE</strong>';
  } else {
    nameHtml = `<strong>${esc(e.name)}</strong>`;
  }
  const subExtra = isReincident
    ? `<br><small style="color:#fb923c; font-weight:600;">${esc(e.notes || 'Desconocido reincidente')}</small>`
    : '';
  const snapUrl = safeFileUrl('/snapshots', e.snapshot);
  li.innerHTML = `<img src="${snapUrl}" alt=""><div>${nameHtml}
    <small>${esc(e.camera_name)} · ${esc(new Date(e.ts * 1000).toLocaleTimeString('es'))}</small>${subExtra}</div>`;
  feed.prepend(li);
  while (feed.children.length > 40) feed.lastChild.remove();
}

export function alertUnknown(e) {
  const isReinc = Boolean(e.is_reincident);
  beep(isReinc);
  const t = document.createElement('div');
  t.className = `toast ${isReinc ? 'toast-reincident' : ''}`;
  const title = isReinc ? '🚨 REINCIDENCIA: Desconocido visto de nuevo' : '⚠ Persona desconocida';
  const notesText = e.notes ? `<small style="color:#fdba74; display:block; font-weight:600; margin-top:2px;">${esc(e.notes)}</small>` : '';
  const snapUrl = safeFileUrl('/snapshots', e.snapshot);
  t.innerHTML = `<img src="${snapUrl}" alt=""><div><strong>${title}</strong>
    <br><small>${esc(e.camera_name)} · ${esc(new Date(e.ts * 1000).toLocaleTimeString('es'))}</small>${notesText}</div>`;
  $('#toasts')?.appendChild(t);
  setTimeout(() => t.remove(), isReinc ? 10000 : 6000);
  const card = $(`#cam-${e.camera_id}`);
  if (card) {
    card.classList.remove('alert');
    void card.offsetWidth;
    card.classList.add('alert');
  }
}

export function initEvents() {
  $('#ev-unknown')?.addEventListener('change', () => {
    if ($('#ev-unknown').checked && $('#ev-reincident')) $('#ev-reincident').checked = false;
    loadEvents();
  });
  $('#ev-reincident')?.addEventListener('change', () => {
    if ($('#ev-reincident').checked && $('#ev-unknown')) $('#ev-unknown').checked = false;
    loadEvents();
  });

  const tabAtt = $('#tab-ev-att');
  const tabCap = $('#tab-ev-cap');
  const attWrap = $('#ev-body-att-wrap');
  const capWrap = $('#ev-body-cap-wrap');
  const attFilters = $('#ev-att-filters');
  const capFilters = $('#ev-cap-filters');

  if (tabAtt && tabCap) {
    tabAtt.addEventListener('click', () => {
      tabAtt.classList.add('active');
      tabCap.classList.remove('active');
      if (attWrap) attWrap.style.display = 'block';
      if (capWrap) capWrap.style.display = 'none';
      if (attFilters) attFilters.style.display = 'flex';
      if (capFilters) capFilters.style.display = 'none';
      loadAttendance();
    });
    tabCap.addEventListener('click', () => {
      tabCap.classList.add('active');
      tabAtt.classList.remove('active');
      if (attWrap) attWrap.style.display = 'none';
      if (capWrap) capWrap.style.display = 'block';
      if (attFilters) attFilters.style.display = 'none';
      if (capFilters) capFilters.style.display = 'flex';
      loadEvents();
    });
  }

  $('#att-date-picker')?.addEventListener('change', loadAttendance);
  $('#btn-refresh-att')?.addEventListener('click', loadAttendance);

  $('#ev-body')?.addEventListener('click', (e) => {
    const el = e.target.closest('[data-ev-action]');
    if (!el) return;
    const action = el.dataset.evAction;
    if (action === 'view-worker') {
      hooks.viewWorkerDetail(Number(el.dataset.personId));
    } else if (action === 'op-review') {
      hooks.openOperatorReviewModal(
        el.dataset.snapshot,
        Number(el.dataset.eventId || 0),
        el.dataset.camName,
        el.dataset.tsStr,
      );
    } else if (action === 'enroll') {
      hooks.openEnrollUnknown(
        el.dataset.snapshot,
        Number(el.dataset.eventId || 0),
        el.dataset.camName,
        el.dataset.tsStr,
        el.dataset.prio || 'media',
        el.dataset.loc || '',
      );
    }
  });

  $('#att-table-body')?.addEventListener('click', (e) => {
    const el = e.target.closest('[data-att-worker]');
    if (el) hooks.viewWorkerDetail(Number(el.dataset.attWorker));
  });

  $('#live-feed')?.addEventListener('click', (e) => {
    const el = e.target.closest('[data-feed-worker]');
    if (el) hooks.viewWorkerDetail(Number(el.dataset.feedWorker));
  });
}
