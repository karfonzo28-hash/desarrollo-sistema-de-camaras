import { api } from './api.js';
import { $, csvSafeCell, esc, fmt, showNotice } from './utils.js';

let lastAuditRows = [];

export async function loadAudit() {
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
      return;
    }
    if (emptyEl) emptyEl.style.display = 'none';

    tbody.innerHTML = list.map((a) => {
      let rolBadge = `<span style="font-weight:600;">${esc(a.rol)}</span>`;
      if (a.rol === 'Administrador') {
        rolBadge = '<span style="color:#38bdf8; font-weight:600;">Administrador</span>';
      } else if (a.rol === 'Analista') {
        rolBadge = '<span style="color:#c084fc; font-weight:600;">Analista</span>';
      } else if (a.rol === 'Operador') {
        rolBadge = '<span style="color:#fbbf24; font-weight:600;">Operador</span>';
      }

      const lowerAct = (a.accion || '').toLowerCase();
      const isSession = lowerAct.includes('sesión') || lowerAct.includes('conexión') || lowerAct.includes('rol');
      const accionBadge = `<span style="color:${isSession ? '#4ade80' : 'var(--text)'}; font-weight:600;">${esc(a.accion)}</span>`;

      return `<tr>
        <td style="white-space:nowrap; font-size:0.82rem; color:var(--muted);">${esc(fmt(a.created_at))}</td>
        <td style="white-space:nowrap;">${rolBadge}</td>
        <td style="white-space:nowrap;"><strong>${esc(a.usuario)}</strong></td>
        <td style="white-space:nowrap;">${accionBadge}</td>
        <td style="font-size:0.84rem; color:#cbd5e1;">${esc(a.detalles || '-')}</td>
      </tr>`;
    }).join('');
  } catch (err) {
    console.error('Error cargando auditoría:', err);
  }
}

export function exportAuditCSV() {
  if (!lastAuditRows.length) {
    showNotice('No hay registros para exportar.', true);
    return;
  }
  const headers = ['ID', 'Fecha/Hora', 'Fecha', 'Rol', 'Usuario', 'Accion', 'Detalles'];
  const csvRows = [headers.join(',')];
  lastAuditRows.forEach((r) => {
    const row = [
      csvSafeCell(r.id),
      csvSafeCell(fmt(r.created_at)),
      csvSafeCell(r.date_str || ''),
      csvSafeCell(r.rol || ''),
      csvSafeCell(r.usuario || ''),
      csvSafeCell(r.accion || ''),
      csvSafeCell(r.detalles || ''),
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

export function initAudit() {
  $('#btn-audit-search')?.addEventListener('click', loadAudit);
  $('#audit-date-from')?.addEventListener('change', loadAudit);
  $('#audit-date-to')?.addEventListener('change', loadAudit);
  $('#audit-role-filter')?.addEventListener('change', loadAudit);
  $('#audit-search')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadAudit();
  });
  $('#btn-audit-clear')?.addEventListener('click', () => {
    if ($('#audit-date-from')) $('#audit-date-from').value = '';
    if ($('#audit-date-to')) $('#audit-date-to').value = '';
    if ($('#audit-role-filter')) $('#audit-role-filter').value = 'todos';
    if ($('#audit-search')) $('#audit-search').value = '';
    loadAudit();
  });
  $('#btn-audit-export')?.addEventListener('click', exportAuditCSV);
}
