// ============================================================
// LINENCE — Notas (acceso rápido a "Notas y materiales")
// Proyecto → lista → agregar. Edita directamente las listas que cada cliente
// tiene en el CRM (campo listasMateriales del lead), más dos listas generales
// de Linence: "Compras Linence" y "Notas Linence".
// ============================================================

import { observarSesionStaff, cerrarSesion } from './auth.js';
import { mejorarSelect } from './components/dropdown-linence.js?v=2';
import { calcularPorcentaje } from './etapas.js';
import { pintarRutas } from './rutas-cliente.js?v=3';
import {
  listarLeads, obtenerLead, guardarListasMaterialesLead,
  listarNotas, crearNota, actualizarNota,
  compartirListaCompras, marcarItemCompartido, cerrarListaCompartida, escucharListasCompartidasLead, obtenerProyecto
} from './firestore.js?v=20261216k';

const $ = (id) => document.getElementById(id);
const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nuevoId = () => (window.crypto?.randomUUID ? crypto.randomUUID().slice(0, 12) : Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
const aTitulo = (t) => String(t ?? '').toLocaleUpperCase('es-CL');
const aFrase = (t) => { const x = String(t ?? '').trim(); return x.charAt(0).toLocaleUpperCase('es-CL') + x.slice(1).toLocaleLowerCase('es-CL'); };

// Contenedores: clientes ganados + 2 listas generales de Linence
const contenedores = new Map(); // clave → { clave, nombre, tipoFijo, leadId, docId, listas }
let seleccion = { clave: '', listaId: '' };
let filtro = 'todas';
let staffNombre = '';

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
  const t = $('catToast'); t.textContent = mensaje; t.className = `visible ${tipo}`;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.className = ''; }, 2600);
}

// ---------- Datos ----------
const GENERALES = [
  { clave: 'gen:compras', nombre: 'COMPRAS LINENCE', tipoFijo: 'compra' },
  { clave: 'gen:notas', nombre: 'NOTAS LINENCE', tipoFijo: 'nota' }
];

async function cargar() {
  try {
    const [leads, docs] = await Promise.all([listarLeads(), listarNotas()]);
    GENERALES.forEach(g => {
      const d = docs.find(x => x.contenedor === g.clave);
      contenedores.set(g.clave, { ...g, docId: d?.id || null, listas: Array.isArray(d?.listas) ? d.listas : [] });
    });
    const ganados = leads.filter(l => l.etapa === 'Ganado');
    // Proyectos al 100%: salen de los pendientes y quedan al final del selector.
    const terminados = new Set((await Promise.all(ganados.map(async l => {
      if (!l.proyectoVinculado) return null;
      const p = await obtenerProyecto(l.proyectoVinculado).catch(() => null);
      return p && calcularPorcentaje(p.etapaActualIndex, p.estadoEtapaActual) === 100 ? l.id : null;
    }))).filter(Boolean));
    ganados
      .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'))
      .forEach(l => contenedores.set('lead:' + l.id, {
        clave: 'lead:' + l.id, leadId: l.id, tipoFijo: null, terminado: terminados.has(l.id), codigo: l.proyectoVinculado || '', rut: l.rut || '',
        tokenTodas: l.compartidaComprasToken || null,
        nombre: `${l.proyectoVinculado ? l.proyectoVinculado + ' · ' : ''}${aTitulo(l.nombre)}`,
        listas: Array.isArray(l.listasMateriales) ? l.listasMateriales : []
      }));
  } catch (err) {
    console.error(err);
    $('ntCargando').textContent = 'No se pudieron cargar las notas.';
    return;
  }
  $('ntCargando').style.display = 'none';
  $('ntPanel').style.display = '';
  try { seleccion = JSON.parse(localStorage.getItem('nt.sel') || '{}'); } catch (_) { seleccion = {}; }
  if (!contenedores.has(seleccion.clave) || contenedores.get(seleccion.clave).terminado) seleccion = { clave: '', listaId: '' };
  // Enlace directo desde otra vista: notas.html?lead=<id del cliente>
  const leadUrl = new URLSearchParams(window.location.search).get('lead');
  if (leadUrl && contenedores.has('lead:' + leadUrl)) {
    const c = contenedores.get('lead:' + leadUrl);
    const previa = c.listas.find(s => s.items.some(i => !i.hecho)) || c.listas[0];
    seleccion = { clave: c.clave, listaId: previa?.id || '' };
  }
  pintarProyectos();
  pintarListas();
  pintarEditor();
  pintarResumen();
}

/** Lee la versión más reciente de las listas (por si se editó desde el CRM u otro dispositivo). */
async function leerFresco(c) {
  if (c.leadId) { const l = await obtenerLead(c.leadId); return Array.isArray(l?.listasMateriales) ? l.listasMateriales : []; }
  const docs = await listarNotas();
  const d = docs.find(x => x.contenedor === c.clave);
  if (d) c.docId = d.id;
  return Array.isArray(d?.listas) ? d.listas : [];
}
async function guardarListas(c, listas) {
  if (c.leadId) return guardarListasMaterialesLead(c.leadId, listas);
  if (c.docId) return actualizarNota(c.docId, { listas });
  c.docId = await crearNota({ contenedor: c.clave, titulo: c.nombre, listas, autor: staffNombre });
}

// Cada cambio se aplica al instante en pantalla y luego sobre la versión más reciente guardada.
let cola = Promise.resolve();
function mutar(c, fn) {
  fn(c.listas);
  cola = cola.then(async () => {
    try {
      const fresco = await leerFresco(c);
      fn(fresco);
      await guardarListas(c, fresco);
      c.listas = fresco;
    } catch (err) {
      console.error(err);
      toast(err?.code === 'permission-denied' ? 'No tienes permiso para guardar.' : 'No se pudo guardar. Revisa tu conexión.', 'error');
    }
  });
}
const tocar = (s) => { s.actualizadaEn = new Date().toISOString(); };

// ---------- Selectores ----------
const cont = () => contenedores.get(seleccion.clave) || null;
const lista = () => cont()?.listas.find(s => s.id === seleccion.listaId) || null;
const progreso = (s) => `${s.items.filter(i => i.hecho).length}/${s.items.length}`;
const guardarSel = () => { try { localStorage.setItem('nt.sel', JSON.stringify(seleccion)); } catch (_) { /* sin almacenamiento */ } };

function pintarProyectos() {
  const gen = GENERALES.map(g => `<option value="${g.clave}">${escapar(g.nombre)}</option>`).join('');
  const cli = [...contenedores.values()].filter(c => c.leadId)
    .sort((a, b) => Number(a.terminado) - Number(b.terminado))
    .map(c => `<option value="${escapar(c.clave)}">${escapar(c.nombre)}${c.terminado ? ' (terminado)' : ''}</option>`).join('');
  $('ntProyecto').innerHTML = `<option value="">Elige un proyecto…</option><optgroup label="Linence">${gen}</optgroup><optgroup label="Clientes">${cli}</optgroup>`;
  $('ntProyecto').value = seleccion.clave;
}

function pintarListas() {
  const c = cont();
  pintarRutas($('ntRutas'), c?.leadId ? { actual: 'notas', codigo: c.codigo, leadId: c.leadId, rut: c.rut } : {});
  const sel = $('ntLista');
  if (!c) { sel.innerHTML = '<option value="">Primero elige un proyecto</option>'; sel.disabled = true; return; }
  sel.disabled = false;
  const opciones = c.listas.map(s => `<option value="${escapar(s.id)}">${s.tipo === 'compra' ? '🛒' : '✎'} ${escapar(aTitulo(s.titulo || 'Sin título'))} · ${progreso(s)}</option>`);
  if (c.tipoFijo !== 'nota') opciones.push('<option value="+compra">+ Nueva compra</option>');
  if (c.tipoFijo !== 'compra') opciones.push('<option value="+nota">+ Nueva nota</option>');
  sel.innerHTML = `<option value="">Elige una lista…</option>${opciones.join('')}`;
  sel.value = c.listas.some(s => s.id === seleccion.listaId) ? seleccion.listaId : '';
}

$('ntProyecto').addEventListener('change', () => {
  const c = contenedores.get($('ntProyecto').value);
  seleccion = { clave: c?.clave || '', listaId: '' };
  if (c) {
    // Abre la última lista usada de ese proyecto o, si no, la primera con ítems pendientes.
    let ultimas = {}; try { ultimas = JSON.parse(localStorage.getItem('nt.ultimas') || '{}'); } catch (_) { /* nada */ }
    const previa = c.listas.find(s => s.id === ultimas[c.clave]) || c.listas.find(s => s.items.some(i => !i.hecho)) || c.listas[0];
    seleccion.listaId = previa?.id || '';
  }
  guardarSel(); pintarListas(); pintarEditor();
});

$('ntLista').addEventListener('change', () => {
  const v = $('ntLista').value;
  const c = cont(); if (!c) return;
  if (v === '+compra' || v === '+nota') {
    const tipo = v === '+compra' ? 'compra' : 'nota';
    const titulo = window.prompt(tipo === 'compra' ? 'Nombre de la compra (ej. Compras Imperial):' : 'Nombre de la nota (ej. Notas del cliente):');
    if (!titulo || !titulo.trim()) { pintarListas(); return; }
    const nueva = { id: nuevoId(), titulo: aTitulo(titulo.trim()), tipo, items: [], creadaEn: new Date().toISOString(), actualizadaEn: new Date().toISOString() };
    mutar(c, (ls) => { if (!ls.some(s => s.id === nueva.id)) ls.push({ ...nueva, items: [] }); });
    seleccion.listaId = nueva.id;
  } else seleccion.listaId = v;
  recordarUltima(); guardarSel(); pintarListas(); pintarEditor(); pintarResumen();
});
function recordarUltima() {
  let u = {}; try { u = JSON.parse(localStorage.getItem('nt.ultimas') || '{}'); } catch (_) { /* nada */ }
  if (seleccion.clave && seleccion.listaId) u[seleccion.clave] = seleccion.listaId;
  try { localStorage.setItem('nt.ultimas', JSON.stringify(u)); } catch (_) { /* nada */ }
}

// Desplegables con los colores de Linence (el nativo resalta en azul)
mejorarSelect('#ntProyecto', { buscar: true });
mejorarSelect('#ntLista');

// ---------- Editor de la lista elegida ----------
function pintarEditor() {
  const s = lista(), c = cont();
  $('ntEditor').style.display = s ? '' : 'none';
  escuchar(c);
  if (!s) return;
  const esCompra = s.tipo === 'compra';
  $('ntCant').style.display = esCompra ? '' : 'none';
  $('btnCopiar').style.display = esCompra ? '' : 'none';
  $('btnCompartir').textContent = s.compartidaToken ? 'Reenviar enlace' : 'Compartir enlace';
  $('btnDejar').style.display = s.compartidaToken ? '' : 'none';
  $('lnkCliente').style.display = c.leadId ? '' : 'none';
  if (c.leadId) $('lnkCliente').href = `crm.html?lead=${encodeURIComponent(c.leadId)}`;
  $('ntContador').textContent = `${progreso(s)} listos`;
  $('ntItems').innerHTML = s.items.length
    ? s.items.map(i => `<div class="nt-item${i.hecho ? ' hecho' : ''}" data-id="${escapar(i.id)}">
        <button type="button" class="nt-check" data-a="marcar" aria-label="Marcar como listo"></button>
        ${esCompra ? `<input type="text" class="i-cant" data-a="cant" maxlength="14" value="${escapar(i.cantidad || '')}" placeholder="Cant." aria-label="Cantidad">` : ''}
        <input type="text" class="i-texto" data-a="texto" value="${escapar(i.texto)}" aria-label="Ítem">
        <button type="button" class="nt-borrar" data-a="borrar" aria-label="Eliminar ítem">×</button>
      </div>`).join('')
    : '<p class="nt-vacio-lista">Esta lista está vacía. Agrega el primer ítem arriba.</p>';
}

$('ntAgregar').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = cont(), s = lista(); if (!c || !s) return;
  const texto = aFrase($('ntTexto').value);
  if (!texto) return;
  const item = { id: nuevoId(), texto, cantidad: s.tipo === 'compra' ? $('ntCant').value.trim() : '', hecho: false };
  mutar(c, (ls) => {
    const sec = ls.find(x => x.id === s.id); if (!sec) return;
    if (!sec.items.some(i => i.id === item.id)) sec.items.push({ ...item });
    tocar(sec);
  });
  $('ntTexto').value = ''; $('ntCant').value = '';
  pintarListas(); pintarEditor(); pintarResumen();
  (s.tipo === 'compra' ? $('ntCant') : $('ntTexto')).focus();
});
$('ntCant').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('ntTexto').focus(); } });

$('ntItems').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-a]'); if (!btn) return;
  const c = cont(), s = lista(); if (!c || !s) return;
  const id = btn.closest('.nt-item').dataset.id;
  const item = s.items.find(i => i.id === id); if (!item) return;
  if (btn.dataset.a === 'marcar') {
    const valor = !item.hecho;
    mutar(c, (ls) => { const it = ls.find(x => x.id === s.id)?.items.find(i => i.id === id); if (it) { it.hecho = valor; tocar(ls.find(x => x.id === s.id)); } });
    [s.compartidaToken, s.tipo === 'compra' ? c.tokenTodas : null].filter(Boolean)
      .forEach(t => marcarItemCompartido(t, id, valor).catch(err => console.error(err)));
  } else if (btn.dataset.a === 'borrar') {
    mutar(c, (ls) => { const sec = ls.find(x => x.id === s.id); if (sec) { sec.items = sec.items.filter(i => i.id !== id); tocar(sec); } });
  } else return;
  pintarListas(); pintarEditor(); pintarResumen();
});
$('ntItems').addEventListener('change', (e) => {
  const campo = e.target.dataset.a; if (campo !== 'texto' && campo !== 'cant') return;
  const c = cont(), s = lista(); if (!c || !s) return;
  const id = e.target.closest('.nt-item').dataset.id;
  const valor = campo === 'texto' ? aFrase(e.target.value) : e.target.value.trim();
  if (campo === 'texto') e.target.value = valor;
  mutar(c, (ls) => { const sec = ls.find(x => x.id === s.id); const it = sec?.items.find(i => i.id === id); if (it) { it[campo === 'texto' ? 'texto' : 'cantidad'] = valor; tocar(sec); } });
});

$('btnCopiar').addEventListener('click', async () => {
  const s = lista(); if (!s) return;
  const pend = s.items.filter(i => !i.hecho && i.texto.trim());
  if (!pend.length) { toast('No hay ítems pendientes para copiar.', 'error'); return; }
  const texto = `*${s.titulo || 'COMPRAS'}*\n` + pend.map(i => `• ${i.cantidad ? i.cantidad + ' ' : ''}${i.texto.trim()}`).join('\n');
  try { await navigator.clipboard.writeText(texto); toast('Pendientes copiados.'); } catch { toast('No se pudo copiar.', 'error'); }
});

// ---------- Compartir por enlace ----------
let escucha = { clave: '', cancelar: null };
/** Trae en vivo las casillas marcadas desde los enlaces del contenedor elegido. */
function escuchar(c) {
  const clave = c && (c.tokenTodas || c.listas.some(s => s.compartidaToken)) ? c.clave : '';
  if (clave === escucha.clave) return;
  escucha.cancelar?.();
  escucha = { clave, cancelar: null };
  if (!clave) return;
  escucha.cancelar = escucharListasCompartidasLead(c.leadId || c.clave, (docs) => {
    const cambios = [];
    docs.filter(d => d.activa).forEach(d => c.listas.forEach(s => {
      if (d.id !== s.compartidaToken && !(d.id === c.tokenTodas && s.tipo === 'compra')) return;
      s.items.forEach(i => {
        const marca = d.marcas?.[i.id];
        if (typeof marca === 'boolean' && marca !== !!i.hecho) cambios.push({ lista: s.id, item: i.id, marca });
      });
    }));
    if (!cambios.length) return;
    mutar(c, (ls) => cambios.forEach(x => {
      const sec = ls.find(s => s.id === x.lista);
      const it = sec?.items.find(i => i.id === x.item);
      if (it) { it.hecho = x.marca; tocar(sec); }
    }));
    pintarListas(); pintarEditor(); pintarResumen();
  }, err => console.error(err));
}

$('btnCompartir').addEventListener('click', async () => {
  const c = cont(), s = lista(); if (!c || !s) return;
  const items = s.items.filter(i => String(i.texto).trim())
    .map(i => ({ id: i.id, texto: String(i.texto).trim(), cantidad: String(i.cantidad || '').trim() }));
  if (!items.length) { toast('Agrega ítems antes de compartir.', 'error'); return; }
  const marcas = Object.fromEntries(s.items.map(i => [i.id, !!i.hecho]));
  const titulo = s.titulo || (s.tipo === 'compra' ? 'COMPRAS' : 'NOTAS');
  let token;
  try {
    token = await compartirListaCompras({ token: s.compartidaToken || null, leadId: c.leadId || c.clave, cliente: c.nombre, titulo, items, marcas });
  } catch (err) {
    console.error(err); toast('No se pudo crear el enlace.', 'error'); return;
  }
  if (s.compartidaToken !== token) {
    mutar(c, (ls) => { const sec = ls.find(x => x.id === s.id); if (sec) sec.compartidaToken = token; });
    pintarEditor();
  }
  const url = new URL('compras.html?c=' + encodeURIComponent(token), window.location.href).href;
  if (navigator.share) {
    try { await navigator.share({ title: titulo, text: titulo, url }); return; }
    catch (err) { if (err?.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Enlace copiado.'); }
  catch { window.prompt('Copia el enlace:', url); }
});

$('btnDejar').addEventListener('click', async () => {
  const c = cont(), s = lista(); if (!c || !s?.compartidaToken) return;
  if (!window.confirm('El enlace dejará de permitir marcar. ¿Continuar?')) return;
  try { await cerrarListaCompartida(s.compartidaToken); }
  catch (err) { console.error(err); toast('No se pudo cerrar el enlace.', 'error'); return; }
  mutar(c, (ls) => { const sec = ls.find(x => x.id === s.id); if (sec) delete sec.compartidaToken; });
  pintarEditor();
});

// ---------- Resumen de pendientes de todos los clientes ----------
$('ntFiltros').addEventListener('click', (e) => {
  const b = e.target.closest('.nt-chip'); if (!b) return;
  filtro = b.dataset.f;
  $('ntFiltros').querySelectorAll('.nt-chip').forEach(x => x.classList.toggle('activo', x === b));
  pintarResumen();
});

function pintarResumen() {
  const filas = [];
  contenedores.forEach(c => c.listas.forEach(s => {
    if (c.terminado) return;
    const pend = s.items.filter(i => !i.hecho && String(i.texto).trim());
    if (!pend.length) return;
    if (filtro !== 'todas' && s.tipo !== filtro) return;
    filas.push({ c, s, pend });
  }));
  $('ntResumenVacio').style.display = filas.length ? 'none' : '';
  $('ntResumen').innerHTML = filas.map(({ c, s, pend }) => `
    <button type="button" class="nt-res" data-clave="${escapar(c.clave)}" data-lista="${escapar(s.id)}">
      <div class="nt-res-cab"><strong>${escapar(c.nombre)}</strong>
        <span class="nt-res-tipo ${s.tipo}">${s.tipo === 'compra' ? 'Compra' : 'Nota'}</span>
        <span class="nt-res-n">${pend.length} pendiente${pend.length === 1 ? '' : 's'}</span></div>
      <div class="nt-res-cab" style="margin-top:3px;opacity:.75">${escapar(aTitulo(s.titulo || ''))}</div>
      <ul class="nt-res-lista">${pend.slice(0, 3).map(i => `<li>${i.cantidad ? escapar(i.cantidad) + ' ' : ''}${escapar(i.texto)}</li>`).join('')}${pend.length > 3 ? `<li>… y ${pend.length - 3} más</li>` : ''}</ul>
    </button>`).join('');
}
$('ntResumen').addEventListener('click', (e) => {
  const b = e.target.closest('.nt-res'); if (!b) return;
  seleccion = { clave: b.dataset.clave, listaId: b.dataset.lista };
  recordarUltima(); guardarSel(); pintarProyectos(); pintarListas(); pintarEditor();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
