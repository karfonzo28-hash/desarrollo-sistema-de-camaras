import { api, setUnauthorizedHandler } from './api.js';
import { ROLES, hooks, state } from './state.js';
import { $, esc, lockBodyScroll, showNotice } from './utils.js';

let rolesUsersCache = [];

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

export function applySessionUser(user) {
  const role = ROLES[user.role] ? user.role : 'operador';
  state.currentUser = user;
  state.currentRole = role;
  const r = ROLES[role];

  if ($('#user-role-label')) $('#user-role-label').textContent = user.user_name || r.name;
  const statusEl = $('.user-role-status');
  if (statusEl) {
    statusEl.textContent = `${r.name} · En línea`;
    statusEl.classList.remove('offline');
  }
  if ($('#menu-roles')) $('#menu-roles').style.display = role === 'admin' ? '' : 'none';

  const navMap = {
    cameras: '#nav-cameras',
    settings: '#nav-settings',
    requests: '#nav-requests',
    audit: '#nav-audit',
  };
  Object.entries(navMap).forEach(([view, sel]) => {
    const el = $(sel);
    if (el) el.style.display = r.allowedViews.includes(view) ? '' : 'none';
  });

  const enrollPanel = document.querySelector('#view-persons .two-col > .panel:first-child');
  const personsCol = document.querySelector('#view-persons .two-col');
  if (enrollPanel && personsCol) {
    if (role === 'operador') {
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
  if (state.currentView === 'requests') hooks.loadPetitions();
  if (state.currentView === 'audit') hooks.loadAudit();
  if (r.canPetitions) hooks.updatePetitionsBadge();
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

async function loadRolesUsers() {
  const box = $('#roles-users-list');
  if (!box) return;
  try {
    const users = await api('/api/usuarios');
    rolesUsersCache = users;
    if (!users.length) {
      box.innerHTML = '<p class="hint">Aún no hay usuarios registrados.</p>';
      return;
    }
    box.innerHTML = users.map((u) => {
      const roleLabel = ROLES[u.rol]?.name || u.rol;
      const uname = u.username ? ` <span style="color:var(--accent); font-weight:500;">@${esc(u.username)}</span>` : '';
      const contact = [u.telefono ? `Tel: ${esc(u.telefono)}` : '', u.correo ? esc(u.correo) : ''].filter(Boolean).join(' · ');
      return `<div class="role-user-card">
        <div>
          <strong>${esc(u.nombre)} ${esc(u.apellido)}${uname}</strong>
          <small>${esc(roleLabel)} · Clave ${esc(u.password_level)}</small>
          ${contact ? `<small>${contact}</small>` : ''}
        </div>
        <div class="role-user-actions">
          <button type="button" class="btn sm" data-user-action="edit" data-id="${u.id}">Modificar</button>
          <button type="button" class="btn danger sm" data-user-action="delete" data-id="${u.id}">Eliminar</button>
        </div>
      </div>`;
    }).join('');
  } catch (err) {
    box.innerHTML = `<p class="hint">Error cargando usuarios: ${esc(err.message)}</p>`;
  }
}

function editRoleUser(uid) {
  const u = rolesUsersCache.find((x) => x.id === uid);
  if (!u) return;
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
  if (state.currentRole !== 'admin') return;
  resetRoleUserForm();
  $('#ru-msg').textContent = '';
  $('#ru-msg').className = 'msg';
  document.body.classList.add('roles-mode');
  $('#roles-screen')?.classList.remove('hidden');
  loadRolesUsers();
}

function closeRolesScreen() {
  document.body.classList.remove('roles-mode');
  $('#roles-screen')?.classList.add('hidden');
}

async function logoutSession() {
  closeKeyMenu();
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {}
  state.currentUser = null;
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

  $('#menu-roles')?.addEventListener('click', openRolesScreen);
  $('#btn-roles-back')?.addEventListener('click', closeRolesScreen);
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
