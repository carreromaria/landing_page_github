// ============================================================
// LINENCE — Notas de la empresa (notas.html)
// Notas rápidas, listas de compras y notas de la empresa.
// ============================================================

import { observarSesionStaff, cerrarSesion } from './auth.js';
import { listarNotas, crearNota, actualizarNota } from './firestore.js?v=20261216f';

const $ = (id) => document.getElementById(id);
const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NOMBRE_TIPO = { rapida: 'Rápida', compras: 'Compras', empresa: 'Empresa' };

let notas = [];
let filtro = 'todas';
let staffNombre = '';
let editandoId = null;
let tipoEditor = 'rapida';

// ---------- Sesión y sidebar ----------
const dashTopbarMobile = $('dashTopbarMobile');
const actualizarTopbar = () => { dashTopbarMobile.style.display = window.innerWidth <= 900 ? 'flex' : 'none'; };
window.addEventListener('resize', actualizarTopbar);

observarSesionStaff((staff) => {
  if (!staff) { window.location.href = 'login.html'; return; }
  $('dashCargando').style.display = 'none';
  $('dashLayout').style.display = '';
  actualizarTopbar();
  staffNombre = staff.nombre || '';
  $('staffNombre').textContent = staff.nombre || '—';
  $('staffRol').textContent = staff.rol || '—';
  cargar();
});
$('btnCerrarSesion')?.addEventListener('click', async () => { await cerrarSesion(); window.location.href = 'login.html'; });
const dashSidebar = $('dashSidebar'), sidebarOverlay = $('sidebarOverlay');
const abrirSidebar = () => { dashSidebar.classList.add('abierto'); sidebarOverlay.classList.add('visible'); };
const cerrarSidebar = () => { dashSidebar.classList.remove('abierto'); sidebarOverlay.classList.remove('visible'); };
$('btnAbrirSidebar')?.addEventListener('click', abrirSidebar);
$('btnCerrarSidebar')?.addEventListener('click', cerrarSidebar);
sidebarOverlay?.addEventListener('click', cerrarSidebar);

function toast(mensaje, tipo = 'exito') {
  const t = $('catToast'); if (!t) return;
  t.textContent = mensaje; t.className = `visible ${tipo}`;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.className = ''; }, 2800);
}

// ---------- Datos ----------
async function cargar() {
  try {
    notas = await listarNotas();
  } catch (err) {
    console.error(err);
    $('ntCargando').textContent = 'No se pudieron cargar las notas.';
    return;
  }
  $('ntCargando').style.display = 'none';
  pintar();
}

const ms = (n) => (n?.actualizadoEn?.toMillis?.() ?? n?.creadoEn?.toMillis?.() ?? Date.now());
const fechaCorta = (n) => new Date(ms(n)).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' });

function notasVisibles() {
  const q = $('ntBuscar').value.trim().toLowerCase();
  return notas
    .filter(n => filtro === 'archivadas' ? n.archivada : !n.archivada)
    .filter(n => ['todas', 'archivadas'].includes(filtro) || n.tipo === filtro)
    .filter(n => !q || [n.titulo, n.texto, n.proyecto, ...(n.items || []).map(i => i.t)].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (b.fijada === true) - (a.fijada === true) || ms(b) - ms(a));
}

function pintar() {
  const lista = notasVisibles();
  $('ntVacio').style.display = lista.length ? 'none' : '';
  $('ntLista').innerHTML = lista.map(n => {
    const items = n.items || [];
    const hechos = items.filter(i => i.ok).length;
    const cuerpo = n.tipo === 'compras'
      ? `<div class="nt-prog">${hechos} de ${items.length} comprados</div>
         <ul class="nt-items">${items.map((i, k) => `<li class="${i.ok ? 'hecho' : ''}"><label><input type="checkbox" data-nota="${n.id}" data-k="${k}" ${i.ok ? 'checked' : ''}><span>${escapar(i.t)}</span></label></li>`).join('')}</ul>`
      : `<p class="nt-texto">${escapar(n.texto)}</p>`;
    return `<article class="nt-card ${n.fijada ? 'fijada' : ''}" data-id="${n.id}">
      <div class="nt-card-cab">
        <span class="nt-badge ${n.tipo}">${NOMBRE_TIPO[n.tipo] || 'Nota'}</span>
        ${n.fijada ? '<span title="Fijada">📌</span>' : ''}
        ${n.proyecto ? `<span class="nt-proy">${escapar(n.proyecto)}</span>` : ''}
      </div>
      ${n.titulo ? `<h3 class="nt-titulo">${escapar(n.titulo)}</h3>` : ''}
      ${cuerpo}
      <div class="nt-pie"><span>${escapar(n.autor || '')} · ${fechaCorta(n)}</span></div>
      <div class="nt-acciones">
        <button data-a="editar">Editar</button>
        <button data-a="fijar">${n.fijada ? 'Soltar' : 'Fijar'}</button>
        <button data-a="copiar">${n.tipo === 'compras' ? 'Copiar pendientes' : 'Copiar'}</button>
        <button data-a="archivar">${n.archivada ? 'Restaurar' : 'Archivar'}</button>
      </div>
    </article>`;
  }).join('');
}

// ---------- Filtros y búsqueda ----------
$('ntFiltros').addEventListener('click', (e) => {
  const b = e.target.closest('.nt-chip'); if (!b) return;
  filtro = b.dataset.f;
  $('ntFiltros').querySelectorAll('.nt-chip').forEach(x => x.classList.toggle('activo', x === b));
  pintar();
});
$('ntBuscar').addEventListener('input', pintar);

// ---------- Nota rápida ----------
$('formRapida').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = $('inpRapida').value.trim();
  if (!texto) return;
  $('inpRapida').value = '';
  await guardarNueva({ tipo: 'rapida', titulo: '', texto, items: [], proyecto: '' });
});

async function guardarNueva(datos) {
  try {
    await crearNota({ ...datos, autor: staffNombre });
    notas = await listarNotas();
    pintar();
    toast('Nota guardada.');
  } catch (err) {
    console.error(err);
    toast(err?.code === 'permission-denied' ? 'No tienes permiso para guardar notas.' : 'No se pudo guardar la nota.', 'error');
  }
}

// ---------- Acciones de tarjeta ----------
$('ntLista').addEventListener('change', async (e) => {
  const chk = e.target.closest('input[type="checkbox"][data-nota]'); if (!chk) return;
  const n = notas.find(x => x.id === chk.dataset.nota); if (!n) return;
  n.items[Number(chk.dataset.k)].ok = chk.checked;
  pintar();
  try { await actualizarNota(n.id, { items: n.items }); }
  catch (err) { console.error(err); toast('No se pudo guardar el cambio.', 'error'); }
});

$('ntLista').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-a]'); if (!btn) return;
  const n = notas.find(x => x.id === btn.closest('.nt-card').dataset.id); if (!n) return;
  const a = btn.dataset.a;
  if (a === 'editar') return abrirEditor(n);
  if (a === 'copiar') return copiar(n);
  try {
    if (a === 'fijar') { n.fijada = !n.fijada; await actualizarNota(n.id, { fijada: n.fijada }); }
    if (a === 'archivar') { n.archivada = !n.archivada; await actualizarNota(n.id, { archivada: n.archivada }); toast(n.archivada ? 'Nota archivada.' : 'Nota restaurada.'); }
    pintar();
  } catch (err) { console.error(err); toast('No se pudo guardar el cambio.', 'error'); }
});

async function copiar(n) {
  const titulo = n.titulo ? `${n.titulo}\n` : '';
  const cuerpo = n.tipo === 'compras'
    ? (n.items || []).filter(i => !i.ok).map(i => `• ${i.t}`).join('\n')
    : (n.texto || '');
  try { await navigator.clipboard.writeText(`${titulo}${cuerpo}`.trim()); toast('Copiado.'); }
  catch { toast('No se pudo copiar.', 'error'); }
}

// ---------- Editor ----------
function fijarTipo(t) {
  tipoEditor = t;
  $('ntTipos').querySelectorAll('.nt-chip').forEach(x => x.classList.toggle('activo', x.dataset.t === t));
  $('ntBloqueTexto').style.display = t === 'compras' ? 'none' : '';
  $('ntBloqueItems').style.display = t === 'compras' ? '' : 'none';
}
$('ntTipos').addEventListener('click', (e) => { const b = e.target.closest('.nt-chip'); if (b) fijarTipo(b.dataset.t); });

function agregarFilaItem(texto = '') {
  const fila = document.createElement('div');
  fila.className = 'nt-item-fila';
  fila.innerHTML = `<input type="text" maxlength="120" value="${escapar(texto)}" placeholder="Ej. Bisagras cierre suave x20"><button type="button" aria-label="Quitar">✕</button>`;
  $('ntItems').appendChild(fila);
  return fila.querySelector('input');
}
$('btnAgregarItemNota').addEventListener('click', () => agregarFilaItem().focus());
$('ntItems').addEventListener('click', (e) => { if (e.target.closest('button')) e.target.closest('.nt-item-fila').remove(); });
// Pegar varias líneas en un ítem: se reparte en ítems separados.
$('ntItems').addEventListener('paste', (e) => {
  const texto = (e.clipboardData || window.clipboardData).getData('text');
  if (!texto.includes('\n')) return;
  e.preventDefault();
  const lineas = texto.split('\n').map(l => l.replace(/^[\s•\-*\d.)]+/, '').trim()).filter(Boolean);
  const actual = e.target.closest('.nt-item-fila');
  lineas.forEach((l, i) => { if (i === 0 && !actual.querySelector('input').value) actual.querySelector('input').value = l; else agregarFilaItem(l); });
});
$('ntItems').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); agregarFilaItem().focus(); }
});

function abrirEditor(n = null) {
  editandoId = n?.id || null;
  $('ntModalTitulo').textContent = n ? 'Editar nota' : 'Nueva nota';
  fijarTipo(n?.tipo || (['rapida', 'compras', 'empresa'].includes(filtro) ? filtro : 'rapida'));
  $('ntTitulo').value = n?.titulo || '';
  $('ntTexto').value = n?.texto || '';
  $('ntProyecto').value = n?.proyecto || '';
  $('ntItems').innerHTML = '';
  (n?.items?.length ? n.items : [{ t: '' }]).forEach(i => agregarFilaItem(i.t));
  $('ntModal').style.display = 'flex';
}
const cerrarEditor = () => { $('ntModal').style.display = 'none'; };
$('btnNuevaNota').addEventListener('click', () => abrirEditor());
$('btnCancelarNota').addEventListener('click', cerrarEditor);
$('ntModal').addEventListener('click', (e) => { if (e.target === $('ntModal')) cerrarEditor(); });

$('btnGuardarNota').addEventListener('click', async () => {
  const titulo = $('ntTitulo').value.trim();
  const proyecto = $('ntProyecto').value.trim().toUpperCase();
  const previos = editandoId ? notas.find(x => x.id === editandoId)?.items || [] : [];
  let items = [], texto = '';
  if (tipoEditor === 'compras') {
    items = [...$('ntItems').querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean)
      .map(t => ({ t, ok: previos.some(p => p.t === t && p.ok) }));
    if (!items.length) { toast('Agrega al menos un ítem a la lista.', 'error'); return; }
  } else {
    texto = $('ntTexto').value.trim();
    if (!texto) { toast('Escribe la nota.', 'error'); return; }
  }
  if (tipoEditor !== 'rapida' && !titulo) { toast('Ponle un título a la nota.', 'error'); return; }
  const datos = { tipo: tipoEditor, titulo, texto, items, proyecto };
  $('btnGuardarNota').disabled = true;
  try {
    if (editandoId) { await actualizarNota(editandoId, datos); notas = await listarNotas(); pintar(); toast('Nota actualizada.'); }
    else await guardarNueva(datos);
    cerrarEditor();
  } catch (err) {
    console.error(err);
    toast('No se pudo guardar la nota.', 'error');
  } finally { $('btnGuardarNota').disabled = false; }
});
