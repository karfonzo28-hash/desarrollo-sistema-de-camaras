import { api, setUnauthorizedHandler } from './api.js';
import { ROLES, hooks, state } from './state.js';
import { $, esc, lockBodyScroll, showNotice } from './utils.js';

let rolesUsersCache = [];

export async function syncRolesFromServer() {
  try {
    const list = await api('/api/roles');
    if (!Array.isArray(list) || !list.length) return;
    state.rolesList = list;
    list.forEach((r) => {
      ROLES[r.slug] = {
        name: r.name,
        icon: r.slug === 'admin' ? '🛡️' : (r.slug === 'analista' ? '📊' : '👁️'),
        color: r.color || '#367ec6',
        rank: r.rank ?? 10,
        allowedViews: r.permissions?.allowedViews || ['monitor'],
        canEnroll: Boolean(r.permissions?.canEnroll),
        canDirectEdit: Boolean(r.permissions?.canDirectEdit),
        canDirectDelete: Boolean(r.permissions?.canDirectDelete),
        canPetitions: Boolean(r.permissions?.canPetitions),
        canManageCameras: Boolean(r.permissions?.canManageCameras),
      };
    });
    const sel = $('#ru-rol');
    if (sel) {
      const prev = sel.value;
      sel.innerHTML = list.map((r) => `<option value="${esc(r.slug)}">${esc(r.name)}</option>`).join('');
      if (prev && list.some((r) => r.slug === prev)) sel.value = prev;
    }
    const topSel = $('#user-role-selector');
    if (topSel) {
      const prevTop = topSel.value || state.currentRole || 'admin';
      topSel.innerHTML = list.map((r) => `<option value="${esc(r.slug)}">${esc(r.name)}</option>`).join('');
      if (list.some((r) => r.slug === prevTop)) topSel.value = prevTop;
    }
    if (state.currentUser) applyRoleView(state.currentRole || state.sessionRole);
    if (!$('#role-manager-screen')?.classList.contains('hidden')) renderRoleManagerList();
  } catch {}
}

export function renderRolesUsersOnline() {
  if (!$('#roles-screen')?.classList.contains('hidden')) {
    renderRolesUsersList();
  }
}

export function setAuthLocked(locked) {
  document.body.classList.toggle('auth-locked', locked);
  $('#auth-gate')?.classList.toggle('hidden', !locked);
  if (locked) {
    if ($('#gate-username')) $('#gate-username').value = '';
    if ($('#gate-password')) $('#gate-password').value = '';
    if ($('#gate-msg')) {
      $('#gate-msg').textContent = '';
      $('#gate-msg').className = 'msg';
    }
    closeRolesScreen();
    closeLoginModal();
    setTimeout(() => $('#gate-username')?.focus(), 50);
  }
}

export function applyRoleView(roleSlug) {
  const role = ROLES[roleSlug] ? roleSlug : 'operador';
  const isRealAdmin = state.sessionRole === 'admin';
  state.currentRole = role;
  const r = ROLES[role];

  if ($('#user-role-label')) {
    $('#user-role-label').textContent = state.currentUser?.user_name || r.name;
  }
  const statusEl = $('.user-role-status');
  if (statusEl) {
    statusEl.textContent = `${r.name} · En línea`;
    statusEl.classList.remove('offline');
  }
  const topSel = $('#user-role-selector');
  if (topSel) {
    topSel.style.display = isRealAdmin ? '' : 'none';
    if ([...topSel.options].some((o) => o.value === role)) topSel.value = role;
  }
  if ($('#menu-roles')) $('#menu-roles').style.display = isRealAdmin ? '' : 'none';
  if ($('#menu-role-manager')) $('#menu-role-manager').style.display = isRealAdmin ? '' : 'none';

  const navMap = {
    persons: '#nav-persons',
    cameras: '#nav-cameras',
    settings: '#nav-settings',
    requests: '#nav-requests',
    audit: '#nav-audit',
  };
  Object.entries(navMap).forEach(([view, sel]) => {
    const el = $(sel);
    if (el) el.style.display = r.allowedViews.includes(view) ? '' : 'none';
  });

  const canManageCams = Boolean(r.canManageCameras);
  const camAddPanel = $('#view-cameras .two-col > .panel:first-child');
  const camTwoCol = $('#view-cameras .two-col');
  if (camAddPanel && camTwoCol) {
    camAddPanel.style.display = canManageCams ? '' : 'none';
    camTwoCol.style.gridTemplateColumns = canManageCams ? '' : '1fr';
  }
  if ($('#tab-cam-discover')) $('#tab-cam-discover').style.display = canManageCams ? '' : 'none';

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

  if (!r.allowedViews.includes(state.currentView)) {
    hooks.show('monitor');
  }
  if (state.currentView === 'persons') hooks.loadPersons();
  if (state.currentView === 'events') hooks.loadEvents();
  if (state.currentView === 'cameras') hooks.loadCameras();
  if (state.currentView === 'requests') hooks.loadPetitions();
  if (state.currentView === 'audit') hooks.loadAudit();
  if (r.canPetitions) hooks.updatePetitionsBadge();
}

export function applySessionUser(user) {
  const realRole = ROLES[user.role] ? user.role : 'operador';
  state.currentUser = user;
  state.sessionRole = realRole;
  applyRoleView(realRole);
}

function evaluatePasswordStrength(pw) {
  if (!pw) return { valid: false, level: '', label: 'Seguridad: — (mínimo 6 caracteres)' };
  if (!pw.trim()) return { valid: false, level: 'baja', label: '✖ La contraseña no puede contener solo espacios' };
  if (pw.length < 6) return { valid: false, level: 'baja', label: 'Seguridad: Baja (mínimo 6 caracteres)' };
  if (pw.length > 128) return { valid: false, level: 'baja', label: '✖ Máximo 128 caracteres' };

  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(pw)).length;
  if ((pw.length >= 8 && classes >= 3) || (pw.length >= 12 && classes >= 2)) {
    return { valid: true, level: 'segura', label: 'Seguridad: Segura (combinación robusta)' };
  }
  if (classes >= 2) {
    return { valid: true, level: 'media', label: 'Seguridad: Media (agregue mayúsculas o símbolos para Segura)' };
  }
  return { valid: true, level: 'baja', label: 'Seguridad: Baja (combine letras, números y símbolos)' };
}

function updatePasswordStrengthUI() {
  const pw = $('#ru-password')?.value || '';
  const info = evaluatePasswordStrength(pw);
  const bar = $('#ru-strength-bar');
  const lbl = $('#ru-strength-label');
  if (bar) bar.className = 'pw-strength-fill' + (info.level ? ` ${info.level}` : '');
  if (lbl) lbl.textContent = info.label;
}

function resetRoleUserForm() {
  if ($('#ru-edit-id')) $('#ru-edit-id').value = '';
  if ($('#ru-form-title')) $('#ru-form-title').textContent = 'Registrar nuevo usuario';
  if ($('#btn-ru-submit')) $('#btn-ru-submit').textContent = 'Registrar usuario';
  $('#btn-ru-cancel-edit')?.classList.add('hidden');
  ['#ru-nombre', '#ru-apellido', '#ru-username', '#ru-telefono', '#ru-correo', '#ru-password', '#ru-password-confirm'].forEach((s) => {
    if ($(s)) $(s).value = '';
  });
  if ($('#ru-rol')) $('#ru-rol').value = 'operador';
  updatePasswordStrengthUI();
}

function setRolesFormExpanded(expanded) {
  $('#roles-form-panel')?.classList.toggle('hidden', !expanded);
  $('#roles-screen-grid')?.classList.toggle('form-collapsed', !expanded);
}

function renderRolesUsersList() {
  const box = $('#roles-users-list');
  if (!box) return;
  if (!rolesUsersCache.length) {
    box.innerHTML = '<p class="hint">Aún no hay usuarios registrados.</p>';
    return;
  }
  const q = ($('#ru-search')?.value || '').trim().toLowerCase();
  const filtered = q
    ? rolesUsersCache.filter((u) => `${u.nombre || ''} ${u.apellido || ''} ${u.username || ''} ${u.correo || ''}`.toLowerCase().includes(q))
    : [...rolesUsersCache];
  if (!filtered.length) {
    box.innerHTML = '<p class="hint">No se encontraron usuarios con ese criterio.</p>';
    return;
  }
  const sorted = filtered.sort((a, b) => {
    const ra = a.rol === 'admin' ? -1 : (ROLES[a.rol]?.rank ?? 99);
    const rb = b.rol === 'admin' ? -1 : (ROLES[b.rol]?.rank ?? 99);
    if (ra !== rb) return ra - rb;
    return `${a.nombre} ${a.apellido}`.localeCompare(`${b.nombre} ${b.apellido}`, 'es');
  });
  box.innerHTML = sorted.map((u) => {
    const roleObj = ROLES[u.rol];
    const roleLabel = roleObj?.name || u.rol;
    const roleColor = roleObj?.color || '#367ec6';
    const isOnline = state.onlineUsers?.has(u.username);
    const uname = u.username ? ` <span style="color:var(--accent); font-weight:500;">@${esc(u.username)}</span>` : '';
    const contact = [u.telefono ? `Tel: ${esc(u.telefono)}` : '', u.correo ? esc(u.correo) : ''].filter(Boolean).join(' · ');
    const pwLevel = u.password_level ? `Clave ${esc(u.password_level)}` : 'Clave registrada';
    return `<div class="role-user-card">
      <div class="role-user-main">
        <span class="dot ${isOnline ? 'on' : ''}" title="${isOnline ? 'En línea' : 'Desconectado'}"></span>
        <div>
          <strong>${esc(u.nombre)} ${esc(u.apellido)}${uname}</strong>
          <small>${pwLevel}</small>
          ${contact ? `<small>${contact}</small>` : ''}
        </div>
      </div>
      <div class="role-user-pill-wrap">
        <span class="role-pill-badge" style="color:${esc(roleColor)}; border-color:${esc(roleColor)}66; background:${esc(roleColor)}1a;">${esc(roleLabel)}</span>
      </div>
      <div class="role-user-actions">
        <button type="button" class="btn sm" data-user-action="edit" data-id="${u.id}">Modificar</button>
        <button type="button" class="btn danger sm" data-user-action="delete" data-id="${u.id}">Eliminar</button>
      </div>
    </div>`;
  }).join('');
}

async function loadRolesUsers() {
  const box = $('#roles-users-list');
  if (!box) return;
  try {
    const [users, onlineRes] = await Promise.all([
      api('/api/usuarios'),
      api('/api/usuarios/online').catch(() => ({ users: [] })),
    ]);
    rolesUsersCache = users;
    if (Array.isArray(onlineRes?.users)) {
      state.onlineUsers = new Set(onlineRes.users);
    }
    renderRolesUsersList();
  } catch (err) {
    box.innerHTML = `<p class="hint">Error cargando usuarios: ${esc(err.message)}</p>`;
  }
}

function editRoleUser(uid) {
  const u = rolesUsersCache.find((x) => x.id === uid);
  if (!u) return;
  setRolesFormExpanded(true);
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
}

async function deleteRoleUser(uid) {
  if (!confirm('¿Eliminar este usuario del sistema?')) return;
  try {
    await api(`/api/usuarios/${uid}`, { method: 'DELETE' });
    if ($('#ru-edit-id')?.value === String(uid)) resetRoleUserForm();
    loadRolesUsers();
  } catch (err) {
    showNotice(err.message, true);
  }
}

function closeKeyMenu() {
  $('#auth-key-menu')?.classList.add('hidden');
  $('#btn-open-login')?.setAttribute('aria-expanded', 'false');
}

function openLoginModal() {
  closeKeyMenu();
  if ($('#login-username')) $('#login-username').value = '';
  if ($('#login-password')) $('#login-password').value = '';
  if ($('#login-msg')) {
    $('#login-msg').textContent = '';
    $('#login-msg').className = 'msg';
  }
  $('#auth-login-modal')?.classList.remove('hidden');
  lockBodyScroll(true);
  $('#login-username')?.focus();
}

export function closeLoginModal() {
  $('#auth-login-modal')?.classList.add('hidden');
  lockBodyScroll(false);
}

function openRolesScreen() {
  closeKeyMenu();
  if (state.sessionRole !== 'admin') return;
  resetRoleUserForm();
  setRolesFormExpanded(false);
  $('#ru-msg').textContent = '';
  $('#ru-msg').className = 'msg';
  document.body.classList.add('roles-mode');
  $('#roles-screen')?.classList.remove('hidden');
  loadRolesUsers();
}

function closeRolesScreen() {
  document.body.classList.remove('roles-mode');
  $('#roles-screen')?.classList.add('hidden');
  $('#role-manager-screen')?.classList.add('hidden');
  $('#role-members-screen')?.classList.add('hidden');
  closeRoleEditorModal();
}

let draggingRoleId = null;

const SHIELD_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>';
const LOCK_SVG = '<svg class="rm-lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';
const USER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>';
const EYE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
const EDIT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path></svg>';
const TRASH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"></path><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';

function renderRoleManagerList() {
  const box = $('#role-manager-list');
  if (!box) return;
  const fullList = state.rolesList || [];
  const q = ($('#rm-search')?.value || '').trim().toLowerCase();
  const list = q
    ? fullList.filter((r) => `${r.name || ''} ${r.slug || ''}`.toLowerCase().includes(q))
    : fullList;
  const countEl = $('#rm-count');
  if (countEl) {
    countEl.textContent = list.length === fullList.length
      ? `ROLES – ${fullList.length}`
      : `ROLES – ${list.length} / ${fullList.length}`;
  }
  if (!list.length) {
    box.innerHTML = `<p class="hint">${q ? 'No se encontraron roles con ese criterio.' : 'No hay roles registrados.'}</p>`;
    return;
  }
  box.innerHTML = list.map((r) => {
    const color = r.color || '#367ec6';
    const count = r.member_count || 0;
    const isAdmin = r.slug === 'admin';
    const isSystem = Boolean(r.is_system);
    const canDrag = !q && !isAdmin;
    const editTitle = isAdmin ? 'Ver privilegios del Administrador' : `Editar rol ${r.name}`;
    return `<div class="rm-row" draggable="${canDrag ? 'true' : 'false'}" data-role-id="${r.id}">
      <div class="rm-row-name">
        <span class="role-drag-handle" title="${canDrag ? 'Arrastrar para reordenar' : 'Administrador siempre es el nivel más alto'}" style="${canDrag ? '' : 'opacity:.3; cursor:default;'}">⋮⋮</span>
        <span class="rm-shield-sm" style="color:${esc(color)}; border-color:${esc(color)}55; background:${esc(color)}1f;">${SHIELD_SVG}</span>
        <span class="rm-row-title">${esc(r.name)}</span>
        ${isAdmin ? LOCK_SVG : ''}
      </div>
      <button type="button" class="rm-members-btn" data-role-action="members" data-id="${r.id}" title="Ver miembros asignados a ${esc(r.name)}">
        <span>${count}</span>${USER_SVG}
      </button>
      <div class="rm-row-actions">
        <button type="button" class="rm-icon-btn" data-role-action="edit" data-id="${r.id}" title="${esc(editTitle)}" aria-label="${esc(editTitle)}">${isAdmin ? EYE_SVG : EDIT_SVG}</button>
        <button type="button" class="rm-icon-btn danger" data-role-action="delete" data-id="${r.id}" ${isSystem ? 'disabled title="Rol del sistema protegido"' : `title="Eliminar rol ${esc(r.name)}"`} aria-label="Eliminar rol">${TRASH_SVG}</button>
      </div>
    </div>`;
  }).join('');

  if (!q) {
    box.querySelectorAll('.rm-row[draggable="true"]').forEach((card) => {
      card.addEventListener('dragstart', () => {
        draggingRoleId = Number(card.dataset.roleId);
        card.classList.add('dragging');
      });
      card.addEventListener('dragend', () => {
        draggingRoleId = null;
        box.querySelectorAll('.rm-row').forEach((c) => c.classList.remove('dragging', 'drag-over'));
      });
      card.addEventListener('dragover', (e) => {
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', async (e) => {
        e.preventDefault();
        card.classList.remove('drag-over');
        const targetId = Number(card.dataset.roleId);
        if (!draggingRoleId || draggingRoleId === targetId) return;
        const ids = (state.rolesList || []).map((x) => x.id);
        const fromIdx = ids.indexOf(draggingRoleId);
        const toIdx = ids.indexOf(targetId);
        if (fromIdx < 0 || toIdx < 0) return;
        ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, draggingRoleId);
        try {
          await api('/api/roles/reorder', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ordered_ids: ids }),
          });
          await syncRolesFromServer();
          renderRoleManagerList();
        } catch (err) {
          if ($('#rm-msg')) {
            $('#rm-msg').textContent = `✖ ${err.message}`;
            $('#rm-msg').className = 'msg err';
          }
        }
      });
    });
  }
}

async function openRoleMembersScreen(roleId) {
  const role = (state.rolesList || []).find((r) => r.id === roleId);
  if (!role) return;
  const color = role.color || '#367ec6';
  const shield = $('#rmm-shield');
  if (shield) {
    shield.style.color = color;
    shield.style.borderColor = `${color}55`;
    shield.style.background = `${color}1f`;
  }
  if ($('#rmm-title')) $('#rmm-title').textContent = `Miembros · ${role.name}`;
  if ($('#rmm-subtitle')) $('#rmm-subtitle').textContent = 'Cargando usuarios…';
  if ($('#rmm-list')) $('#rmm-list').innerHTML = '<p class="hint">Cargando…</p>';
  $('#role-manager-screen')?.classList.add('hidden');
  $('#role-members-screen')?.classList.remove('hidden');

  try {
    const [users, onlineRes] = await Promise.all([
      api('/api/usuarios'),
      api('/api/usuarios/online').catch(() => ({ users: [] })),
    ]);
    if (Array.isArray(onlineRes?.users)) {
      state.onlineUsers = new Set(onlineRes.users);
    }
    const members = (users || []).filter((u) => String(u.rol || '').toLowerCase() === String(role.slug || '').toLowerCase());
    if ($('#rmm-subtitle')) {
      $('#rmm-subtitle').textContent = `${members.length} ${members.length === 1 ? 'usuario asignado' : 'usuarios asignados'}`;
    }
    const listEl = $('#rmm-list');
    if (!listEl) return;
    if (!members.length) {
      listEl.innerHTML = `<p class="hint">No hay usuarios asignados al rol <strong>${esc(role.name)}</strong>.</p>`;
      return;
    }
    listEl.innerHTML = members.map((u) => {
      const isOnline = state.onlineUsers?.has(u.username);
      const onlineDot = `<span class="dot ${isOnline ? 'on' : ''}" title="${isOnline ? 'En línea' : 'Desconectado'}" style="display:inline-block; vertical-align:middle; margin-right:6px;"></span>`;
      const uname = u.username ? ` <span style="color:var(--accent); font-weight:500;">@${esc(u.username)}</span>` : '';
      const contact = [u.telefono ? `Tel: ${esc(u.telefono)}` : '', u.correo ? esc(u.correo) : ''].filter(Boolean).join(' · ');
      return `<div class="role-user-card">
        <div class="role-user-main">
          <span class="dot ${isOnline ? 'on' : ''}" title="${isOnline ? 'En línea' : 'Desconectado'}"></span>
          <div>
            <strong>${esc(u.nombre)} ${esc(u.apellido)}${uname}</strong>
            ${contact ? `<small>${contact}</small>` : '<small>Sin datos de contacto</small>'}
          </div>
        </div>
        <span class="badge ${isOnline ? '' : 'info'}">${isOnline ? 'En línea' : 'Desconectado'}</span>
        <span></span>
      </div>`;
    }).join('');
  } catch (err) {
    if ($('#rmm-list')) $('#rmm-list').innerHTML = `<p class="msg err">${esc(err.message)}</p>`;
  }
}

function closeRoleMembersScreen() {
  $('#role-members-screen')?.classList.add('hidden');
  $('#role-manager-screen')?.classList.remove('hidden');
}

function openRoleManagerScreen() {
  closeKeyMenu();
  if (state.sessionRole !== 'admin') return;
  document.body.classList.add('roles-mode');
  $('#roles-screen')?.classList.add('hidden');
  $('#role-members-screen')?.classList.add('hidden');
  $('#role-manager-screen')?.classList.remove('hidden');
  if ($('#rm-search')) $('#rm-search').value = '';
  if ($('#rm-msg')) { $('#rm-msg').textContent = ''; $('#rm-msg').className = 'msg'; }
  syncRolesFromServer().then(renderRoleManagerList);
}

function closeRoleManagerScreen() {
  $('#role-manager-screen')?.classList.add('hidden');
  resetRoleUserForm();
  setRolesFormExpanded(false);
  $('#roles-screen')?.classList.remove('hidden');
  loadRolesUsers();
}

function syncSwatches(color) {
  const norm = String(color || '').toLowerCase();
  document.querySelectorAll('#re-swatches .re-swatch').forEach((btn) => {
    btn.classList.toggle('active', (btn.dataset.color || '').toLowerCase() === norm);
  });
}

function openRoleEditorModal(roleId = null) {
  const role = roleId ? (state.rolesList || []).find((r) => r.id === roleId) : null;
  const isAdmin = role?.slug === 'admin';
  const color = role ? (role.color || '#367ec6') : '#367ec6';
  $('#re-id').value = role ? String(role.id) : '';
  $('#re-modal-title').textContent = role ? (isAdmin ? `Privilegios de ${role.name}` : `Editar rol: ${role.name}`) : 'Nuevo rol';
  $('#re-name').value = role ? role.name : '';
  $('#re-color').value = color;
  syncSwatches(color);
  $('#re-admin-note')?.classList.toggle('hidden', !isAdmin);
  const perms = role?.permissions || { allowedViews: ['monitor'] };
  document.querySelectorAll('.re-view-chk').forEach((chk) => {
    chk.checked = (perms.allowedViews || []).includes(chk.value);
    chk.disabled = isAdmin;
  });
  $('#re-can-enroll').checked = Boolean(perms.canEnroll);
  $('#re-can-edit').checked = Boolean(perms.canDirectEdit);
  $('#re-can-delete').checked = Boolean(perms.canDirectDelete);
  $('#re-can-petitions').checked = Boolean(perms.canPetitions);
  $('#re-can-cameras').checked = Boolean(perms.canManageCameras);
  ['#re-can-enroll', '#re-can-edit', '#re-can-delete', '#re-can-petitions', '#re-can-cameras'].forEach((s) => {
    if ($(s)) $(s).disabled = isAdmin;
  });
  $('#re-msg').textContent = '';
  $('#re-msg').className = 'msg';
  $('#role-editor-modal')?.classList.remove('hidden');
  lockBodyScroll(true);
}

export function closeRoleEditorModal() {
  $('#role-editor-modal')?.classList.add('hidden');
  lockBodyScroll(false);
}

async function logoutSession() {
  closeKeyMenu();
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {}
  state.currentUser = null;
  state.sessionRole = '';
  state.currentRole = '';
  hooks.teardownAppData();
  setAuthLocked(true);
}

export async function bootstrapAuth() {
  setUnauthorizedHandler(() => {
    if (state.currentRole) {
      state.currentUser = null;
      state.currentRole = '';
      hooks.teardownAppData();
      setAuthLocked(true);
    }
  });

  try {
    const me = await api('/api/auth/me');
    setAuthLocked(false);
    applySessionUser(me);
    await hooks.bootAppData();
  } catch {
    setAuthLocked(true);
  }
}

export function initAuth() {
  $('#btn-gate-submit')?.addEventListener('click', async () => {
    const username = $('#gate-username').value.trim();
    const password = $('#gate-password').value;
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
        body: JSON.stringify({ username, password }),
      });
      msgEl.textContent = `✔ Acceso verificado como ${res.user_name || ROLES[res.role]?.name || res.role}`;
      msgEl.className = 'msg ok';
      setTimeout(async () => {
        setAuthLocked(false);
        applySessionUser(res);
        await hooks.bootAppData();
      }, 250);
    } catch (err) {
      msgEl.textContent = `✖ ${err.message}`;
      msgEl.className = 'msg err';
    }
  });
  $('#gate-username')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#gate-password')?.focus(); });
  $('#gate-password')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-gate-submit')?.click(); });

  const keyBtn = $('#btn-open-login');
  const keyMenu = $('#auth-key-menu');
  if (keyBtn && keyMenu) {
    keyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = keyMenu.classList.contains('hidden');
      keyMenu.classList.toggle('hidden', !willOpen);
      keyBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#key-menu-wrap')) closeKeyMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeKeyMenu();
    });
  }

  $('#user-role-selector')?.addEventListener('change', (e) => {
    if (state.sessionRole !== 'admin') return;
    applyRoleView(e.target.value);
  });

  $('#menu-roles')?.addEventListener('click', openRolesScreen);
  $('#menu-role-manager')?.addEventListener('click', openRoleManagerScreen);
  $('#btn-roles-back')?.addEventListener('click', closeRolesScreen);
  $('#ru-search')?.addEventListener('input', renderRolesUsersList);
  $('#rm-search')?.addEventListener('input', renderRoleManagerList);
  $('#btn-rmm-back')?.addEventListener('click', closeRoleMembersScreen);
  document.querySelectorAll('#re-swatches .re-swatch').forEach((btn) => {
    const c = btn.dataset.color;
    if (c) btn.style.background = c;
    btn.addEventListener('click', () => {
      if ($('#re-color') && c) {
        $('#re-color').value = c;
        syncSwatches(c);
      }
    });
  });
  $('#re-color')?.addEventListener('input', (e) => syncSwatches(e.target.value));
  $('#btn-toggle-new-user')?.addEventListener('click', () => {
    resetRoleUserForm();
    setRolesFormExpanded(true);
    $('#ru-nombre')?.focus();
  });
  $('#btn-ru-close-form')?.addEventListener('click', () => setRolesFormExpanded(false));
  $('#btn-open-role-manager')?.addEventListener('click', openRoleManagerScreen);
  $('#btn-role-mgr-back')?.addEventListener('click', closeRoleManagerScreen);
  $('#btn-role-mgr-home')?.addEventListener('click', closeRolesScreen);
  $('#btn-rmm-home')?.addEventListener('click', closeRolesScreen);
  $('#btn-new-role')?.addEventListener('click', () => openRoleEditorModal(null));
  $('#btn-re-close')?.addEventListener('click', closeRoleEditorModal);
  $('#btn-re-cancel')?.addEventListener('click', closeRoleEditorModal);
  $('#role-editor-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'role-editor-modal') closeRoleEditorModal();
  });
  $('#role-manager-list')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-role-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.roleAction === 'members') openRoleMembersScreen(id);
    else if (btn.dataset.roleAction === 'edit') openRoleEditorModal(id);
    else if (btn.dataset.roleAction === 'delete') {
      if (!confirm('¿Eliminar este rol?')) return;
      try {
        await api(`/api/roles/${id}`, { method: 'DELETE' });
        await syncRolesFromServer();
        renderRoleManagerList();
      } catch (err) {
        showNotice(err.message, true);
      }
    }
  });
  $('#btn-re-save')?.addEventListener('click', async () => {
    const id = $('#re-id').value.trim();
    const name = $('#re-name').value.trim();
    const color = $('#re-color').value || '#367ec6';
    const msgEl = $('#re-msg');
    if (name.length < 2) {
      msgEl.textContent = 'El nombre del rol debe tener al menos 2 caracteres';
      msgEl.className = 'msg err';
      return;
    }
    const allowedViews = [...document.querySelectorAll('.re-view-chk:checked')].map((c) => c.value);
    const permissions = {
      allowedViews,
      canEnroll: $('#re-can-enroll').checked,
      canDirectEdit: $('#re-can-edit').checked,
      canDirectDelete: $('#re-can-delete').checked,
      canPetitions: $('#re-can-petitions').checked,
      canManageCameras: $('#re-can-cameras').checked,
    };
    try {
      await api(id ? `/api/roles/${id}` : '/api/roles', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, color, permissions }),
      });
      closeRoleEditorModal();
      await syncRolesFromServer();
      renderRoleManagerList();
    } catch (err) {
      msgEl.textContent = `✖ ${err.message}`;
      msgEl.className = 'msg err';
    }
  });
  $('#menu-open-login')?.addEventListener('click', openLoginModal);
  $('#menu-logout')?.addEventListener('click', logoutSession);
  $('#btn-login-close')?.addEventListener('click', closeLoginModal);
  $('#btn-login-cancel')?.addEventListener('click', closeLoginModal);
  $('#auth-login-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'auth-login-modal') closeLoginModal();
  });

  $('#btn-login-submit')?.addEventListener('click', async () => {
    const username = $('#login-username').value.trim();
    const password = $('#login-password').value;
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
        body: JSON.stringify({ username, password }),
      });
      msgEl.textContent = `✔ Acceso verificado como ${res.user_name || ROLES[res.role]?.name || res.role}`;
      msgEl.className = 'msg ok';
      setTimeout(async () => {
        closeLoginModal();
        applySessionUser(res);
        await hooks.bootAppData();
      }, 300);
    } catch (err) {
      msgEl.textContent = `✖ ${err.message}`;
      msgEl.className = 'msg err';
    }
  });
  $('#login-username')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#login-password')?.focus(); });
  $('#login-password')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-login-submit')?.click(); });

  $('#roles-users-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-user-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.userAction === 'edit') editRoleUser(id);
    else if (btn.dataset.userAction === 'delete') deleteRoleUser(id);
  });

  $('#btn-ru-cancel-edit')?.addEventListener('click', () => {
    resetRoleUserForm();
    $('#ru-msg').textContent = '';
    $('#ru-msg').className = 'msg';
  });
  $('#ru-password')?.addEventListener('input', updatePasswordStrengthUI);

  $('#btn-ru-submit')?.addEventListener('click', async () => {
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
        body: JSON.stringify({ nombre, apellido, username, rol, telefono, correo, password, password_confirm }),
      });
      resetRoleUserForm();
      msgEl.textContent = editId
        ? `✔ Usuario @${username} actualizado correctamente`
        : `✔ Usuario @${username} (${nombre} ${apellido}) registrado`;
      msgEl.className = 'msg ok';
      loadRolesUsers();
    } catch (err) {
      msgEl.textContent = `✖ ${err.message}`;
      msgEl.className = 'msg err';
    }
  });
}
