import { api } from './api.js';
import { $, $$, esc } from './utils.js';

const SETTING_META = {
  known_cooldown_min: ['Tiempo de re-escaneo personal reconocido / verde (min)', 1, 1, 1440, 'Tiempo de espera antes de volver a registrar o escanear a la misma persona reconocida'],
  unknown_cooldown_min: ['Tiempo de espera / reincidencia desconocido (min)', 1, 1, 1440, 'Minutos de espera antes de volver a alertar como reincidente al mismo rostro desconocido'],
  det_threshold: ['Umbral de detección de rostros (0.1–0.99)', 0.05, 0.1, 0.99, 'Confianza mínima del detector (YuNet)'],
  rec_threshold: ['Umbral de reconocimiento (similitud 0.1–0.99)', 0.01, 0.1, 0.99, 'Similitud coseno mínima para identificación positiva (SFace)'],
  process_width: ['Ancho de procesamiento (160–1920 px)', 32, 160, 1920, 'Resolución escalada para análisis'],
  unknown_cooldown: ['Antirrebote desconocidos sin embedding (1–3600 s)', 1, 1, 3600, 'Intervalo mínimo de respaldo si no se pudo extraer vector facial'],
};

export async function loadSettings() {
  const form = $('#settings-form');
  if (!form) return;
  try {
    const s = await api('/api/settings');
    const order = ['known_cooldown_min', 'unknown_cooldown_min', 'det_threshold', 'rec_threshold', 'process_width', 'unknown_cooldown'];
    const keys = [...new Set([...order, ...Object.keys(s)])].filter((k) => k !== 'known_cooldown' && k in s);

    form.innerHTML = keys.map((k) => {
      const v = s[k];
      const [label, step, min, max, helpText] = SETTING_META[k] || [k, 1, 0, 99999, ''];
      const help = helpText ? `<small style="display:block; color:var(--muted); font-size:.74rem; margin-top:2px;">${esc(helpText)}</small>` : '';
      return `<label style="display:block; margin-bottom:12px;">
        <span style="font-weight:600; font-size:.85rem;">${esc(label)}</span>
        <input type="number" step="${step}" min="${min}" max="${max}" id="set-${esc(k)}" data-key="${esc(k)}" value="${esc(v)}" style="width:100%; margin-top:4px;">
        ${help}
      </label>`;
    }).join('');
  } catch (err) {
    form.innerHTML = `<p class="msg err">${esc(err.message)}</p>`;
  }
}

export function initSettings() {
  const btn = $('#btn-save-settings');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const msg = $('#s-msg');
    const body = {};
    for (const input of $$('#settings-form input')) {
      const val = Number(input.value);
      if (Number.isNaN(val)) {
        if (msg) { msg.textContent = 'Ingrese valores numéricos válidos'; msg.className = 'msg err'; }
        return;
      }
      body[input.dataset.key] = val;
    }
    if (body.known_cooldown_min !== undefined) {
      body.known_cooldown = Math.round(body.known_cooldown_min * 60);
    }
    try {
      await api('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (msg) {
        msg.textContent = '✔ Ajustes guardados correctamente';
        msg.className = 'msg ok';
        setTimeout(() => { if ($('#s-msg')) $('#s-msg').textContent = ''; }, 4000);
      }
    } catch (err) {
      if (msg) {
        msg.textContent = `✖ ${err.message}`;
        msg.className = 'msg err';
      }
    }
  });
}
