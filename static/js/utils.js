export const $ = (s) => document.querySelector(s);
export const $$ = (s) => document.querySelectorAll(s);

export const fmt = (ts) => new Date(ts * 1000).toLocaleString('es');

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

export const safeFileUrl = (prefix, name) =>
  name ? `${prefix}/${encodeURIComponent(String(name))}` : '';

export const csvSafeCell = (val) => {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

export const SHIFT_HOURS = {
  'Turno A': 'Turno A (07:00 AM - 03:00 PM)',
  'Turno B': 'Turno B (03:05 PM - 11:00 PM)',
  'Turno C': 'Turno C (11:05 PM - 07:00 AM)',
};

export const PRIORITY_LABELS = {
  recepcion: { text: 'Recepción', colorName: 'Recepción', class: 'recepcion', title: 'Recepción (Control Central Entrada / Salida)' },
  baja: { text: 'Verde', colorName: 'Verde', class: 'baja', title: 'Identificación Verde' },
  media: { text: 'Amarillo', colorName: 'Amarillo', class: 'media', title: 'Identificación Amarillo' },
  alta: { text: 'Naranja', colorName: 'Naranja', class: 'alta', title: 'Identificación Naranja' },
  critica: { text: 'Rojo', colorName: 'Rojo', class: 'critica', title: 'Identificación Rojo' },
};

const USER_PLACEHOLDER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"></path></svg>';

export function renderThumb(url, alt = '', link = false) {
  if (!url) {
    return `<span class="thumb-placeholder" aria-hidden="true">${USER_PLACEHOLDER_SVG}</span>`;
  }
  const img = `<img src="${url}" alt="${esc(alt)}" loading="lazy">`;
  return link ? `<a href="${url}" target="_blank" rel="noopener">${img}</a>` : img;
}

export function getPriorityBadge(p, loc = '') {
  const prio = (p || 'media').toLowerCase();
  const cfg = PRIORITY_LABELS[prio] || PRIORITY_LABELS.media;
  if (prio === 'recepcion') {
    return `<span class="badge-priority ${cfg.class}" title="${esc(cfg.title)}">Recepción</span>`;
  }
  const hasLoc = Boolean(loc && loc.trim());
  const label = hasLoc ? esc(loc.trim()) : cfg.colorName;
  const titleAttr = hasLoc ? `${cfg.colorName} · ${esc(loc.trim())}` : cfg.title;
  return `<span class="badge-priority ${cfg.class}" title="${titleAttr}">${label}</span>`;
}

export function lockBodyScroll(lock) {
  if (lock) {
    document.body.style.overflow = 'hidden';
  } else {
    setTimeout(() => {
      const open = document.querySelectorAll('.modal-backdrop:not(.hidden)');
      if (!open.length) document.body.style.overflow = '';
    }, 20);
  }
}

let sharedAudioCtx = null;

export function beep(reincident = false) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    const o = sharedAudioCtx.createOscillator();
    const g = sharedAudioCtx.createGain();
    o.type = reincident ? 'sawtooth' : 'square';
    o.frequency.value = reincident ? 1200 : 880;
    g.gain.value = 0.08;
    o.connect(g);
    g.connect(sharedAudioCtx.destination);
    o.start();
    o.stop(sharedAudioCtx.currentTime + (reincident ? 0.45 : 0.25));
  } catch {}
}

export function showNotice(text, isError = false) {
  const container = $('#toasts');
  if (!container) return;
  const t = document.createElement('div');
  t.className = `toast ${isError ? 'toast-error' : 'toast-info'}`;
  t.innerHTML = `<div><strong>${esc(text)}</strong></div>`;
  container.appendChild(t);
  setTimeout(() => t.remove(), 4500);
}
