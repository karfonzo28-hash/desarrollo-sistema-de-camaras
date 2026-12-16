import { api } from './api.js';
import { initAudit, loadAudit } from './audit.js';
import { bootstrapAuth, closeLoginModal, initAuth, renderRolesUsersOnline, syncRolesFromServer } from './auth.js';
import {
  buildCameraActivityRow,
  closeCameraActivityModal,
  initCameras,
  initGridControls,
  loadCameraActivityEvents,
  loadCameras,
  renderCamList,
} from './cameras.js';
import {
  addFeed,
  alertUnknown,
  evRow,
  initEvents,
  loadAttendance,
  loadEvents,
} from './events.js';
import {
  closeEnrollUnknownModal,
  closeWorkerDetailModal,
  closeWorkerModal,
  editPerson,
  initPersons,
  loadPersons,
  openEnrollUnknown,
  updateEnrollPreview,
  viewWorkerDetail,
} from './persons.js';
import {
  closeAnalystDeleteModal,
  closeAnalystRequestModal,
  closeOperatorReviewModal,
  initPetitions,
  loadPetitions,
  openAnalystDeleteModal,
  openAnalystRequestModal,
  openOperatorReviewModal,
  updatePetitionsBadge,
} from './petitions.js';
import { initSettings, loadSettings } from './settings.js';
import { ROLES, TITLES, hooks, state } from './state.js';
import { $, $$ } from './utils.js';

function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('sentinel_theme', t); } catch {}
  $$('[data-theme-toggle]').forEach((btn) => {
    const icon = btn.querySelector('.theme-icon');
    const lbl = btn.querySelector('.theme-label');
    if (icon) icon.textContent = t === 'light' ? '🌙' : '☀️';
    if (lbl) lbl.textContent = t === 'light' ? 'Oscuro' : 'Claro';
    btn.title = t === 'light' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro';
  });
}

function initTheme() {
  let saved = 'dark';
  try { saved = localStorage.getItem('sentinel_theme') || 'dark'; } catch {}
  applyTheme(saved);
  $$('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      applyTheme(cur === 'light' ? 'dark' : 'light');
    });
  });
}

function show(view) {
  if (ROLES[state.currentRole] && !ROLES[state.currentRole].allowedViews.includes(view)) {
    view = 'monitor';
  }
  state.currentView = view;
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  $('#view-title').textContent = TITLES[view] || 'Sentinel';
  if (view === 'persons') {
    loadPersons();
    updateEnrollPreview();
  } else {
    $('#enroll-img')?.removeAttribute('src');
  }
  if (view === 'events') {
    loadAttendance();
    loadEvents();
  }
  if (view === 'cameras') renderCamList();
  if (view === 'settings') loadSettings();
  if (view === 'requests') loadPetitions();
  if (view === 'audit') loadAudit();
}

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

function connectWS() {
  if (!state.wsShouldReconnect) return;
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  state.ws = ws;
  ws.onopen = () => {
    $('#ws-dot')?.classList.add('on');
    if ($('#ws-label')) $('#ws-label').textContent = 'Conectado';
  };
  ws.onclose = () => {
    $('#ws-dot')?.classList.remove('on');
    if ($('#ws-label')) $('#ws-label').textContent = state.wsShouldReconnect ? 'Reconectando…' : 'Desconectado';
    if (state.ws === ws) state.ws = null;
    if (state.wsShouldReconnect) {
      state.wsReconnectTimer = setTimeout(connectWS, 2000);
    }
  };
  ws.onmessage = (m) => {
    let msg;
    try { msg = JSON.parse(m.data); } catch { return; }

    if (msg.type === 'new_petition' || msg.type === 'petition_updated') {
      updatePetitionsBadge();
      if (state.currentView === 'requests') loadPetitions();
      return;
    }
    if (msg.type === 'new_audit') {
      if (state.currentView === 'audit') loadAudit();
      return;
    }
    if (msg.type === 'online_users') {
      state.onlineUsers = new Set(Array.isArray(msg.users) ? msg.users : []);
      renderRolesUsersOnline();
      return;
    }
    if (msg.type === 'roles_updated') {
      syncRolesFromServer();
      return;
    }
    if (msg.type !== 'event') return;

    const e = msg.data;
    addFeed(e);
    if (e.is_unknown) alertUnknown(e);

    if (state.currentView === 'events') {
      const unkOnly = $('#ev-unknown')?.checked;
      const reincOnly = $('#ev-reincident')?.checked;
      const matchesFilter = reincOnly ? Boolean(e.is_reincident) : (!unkOnly || Boolean(e.is_unknown));
      if (matchesFilter) $('#ev-body')?.insertAdjacentHTML('afterbegin', evRow(e));
      if (e.person_id) loadAttendance();
    }

    if (state.currentActivityCamId === e.camera_id && (!$('#ca-filter-unknown')?.checked || e.is_unknown)) {
      const tbody = $('#ca-table-body');
      if (tbody?.querySelector('.hint')) tbody.innerHTML = '';
      tbody?.insertAdjacentHTML('afterbegin', buildCameraActivityRow(e));
    }
    loadStats();
  };
}

async function bootAppData() {
  if (state.appBooted) return;
  state.appBooted = true;
  state.wsShouldReconnect = true;
  await syncRolesFromServer();
  await loadCameras();
  loadStats();
  connectWS();
  try {
    const recent = await api('/api/events?limit=20');
    const feed = $('#live-feed');
    if (feed) feed.innerHTML = '';
    recent.reverse().forEach(addFeed);
  } catch {}
  state.intervals.push(setInterval(loadCameras, 3000));
  state.intervals.push(setInterval(loadStats, 15000));
  state.intervals.push(setInterval(updatePetitionsBadge, 20000));
}

function teardownAppData() {
  state.appBooted = false;
  state.wsShouldReconnect = false;
  if (state.wsReconnectTimer) {
    clearTimeout(state.wsReconnectTimer);
    state.wsReconnectTimer = null;
  }
  if (state.ws) {
    try { state.ws.close(); } catch {}
    state.ws = null;
  }
  state.intervals.forEach((id) => clearInterval(id));
  state.intervals = [];
  $$('#cam-grid img').forEach((img) => img.removeAttribute('src'));
  if ($('#cam-grid')) $('#cam-grid').innerHTML = '';
  $('#enroll-img')?.removeAttribute('src');
  $('#ca-preview-img')?.removeAttribute('src');
  if ($('#live-feed')) $('#live-feed').innerHTML = '';
}

Object.assign(hooks, {
  show,
  loadStats,
  loadCameras,
  loadPersons,
  loadEvents,
  loadAttendance,
  loadPetitions,
  updatePetitionsBadge,
  loadAudit,
  loadSettings,
  loadCameraActivityEvents,
  viewWorkerDetail,
  editPerson,
  openEnrollUnknown,
  openAnalystRequestModal,
  openAnalystDeleteModal,
  openOperatorReviewModal,
  bootAppData,
  teardownAppData,
});

$$('.nav-btn').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeWorkerModal();
    closeWorkerDetailModal();
    closeCameraActivityModal();
    closeEnrollUnknownModal();
    closeLoginModal();
    closeAnalystRequestModal();
    closeAnalystDeleteModal();
    closeOperatorReviewModal();
  }
});

initTheme();
initGridControls();
initCameras();
initPersons();
initEvents();
initPetitions();
initAudit();
initSettings();
initAuth();
bootstrapAuth();
