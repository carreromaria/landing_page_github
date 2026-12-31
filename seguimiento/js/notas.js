// ============================================================
// LINENCE — Notas (acceso rápido a "Notas y materiales")
// Proyecto → lista → agregar. Edita directamente las listas que cada cliente
// tiene en el CRM (campo listasMateriales del lead), más dos listas generales
// de Linence: "Compras Linence" y "Notas Linence".
// ============================================================

import { observarSesionStaff, cerrarSesion } from './auth.js';
import { calcularPorcentaje } from './etapas.js';
import { pintarRutas } from './rutas-cliente.js?v=3';
import {
  listarLeads, obtenerLead, guardarListasMaterialesLead,
  listarNotas, crearNota, actualizarNota,
  compartirListaCompras, marcarItemCompartido, cerrarListaCompartida, escucharListasCompartidasLead, obtenerProyecto, actualizarLead,
  guardarEnlaceComprasLead
} from './firestore.js?v=20261216k';

const $ = (id) => document.getElementById(id);
const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nuevoId = () => (window.crypto?.randomUUID ? crypto.randomUUID().slice(0, 12) : Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
const aTitulo = (t) => String(t ?? '').toLocaleUpperCase('es-CL');
const aFrase = (t) => { const x = String(t ?? '').trim(); return x.charAt(0).toLocaleUpperCase('es-CL') + x.slice(1).toLocaleLowerCase('es-CL'); };

// Contenedores: clientes ganados + 2 listas generales de Linence
const contenedores = new Map(); // clave → { clave, nombre, tipoFijo, leadId, docId, listas }
let seleccion = { clave: '', listaId: '' };
let busqueda = '';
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
      contenedores.set(g.clave, { ...g, nombre: d?.titulo || g.nombre, docId: d?.id || null, listas: Array.isArray(d?.listas) ? d.listas : [] });
    });
    // Proyectos propios creados desde esta vista
    docs.filter(d => String(d.contenedor).startsWith('gen:') && !contenedores.has(d.contenedor))
      .forEach(d => contenedores.set(d.contenedor, { clave: d.contenedor, nombre: d.titulo || 'PROYECTO', tipoFijo: null, docId: d.id, listas: Array.isArray(d.listas) ? d.listas : [] }));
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
        tokenTodo: l.compartidaTodoToken || null,
        tokenNotas: l.compartidaNotasToken || null,
        nombre: `${l.proyectoVinculado ? l.proyectoVinculado + ' · ' : ''}${aTitulo(l.nombre)}`,
        listas: Array.isArray(l.listasMateriales) ? l.listasMateriales : []
      }));
  } catch (err) {
    console.error(err);
    $('ntCargando').textContent = 'No se pudieron cargar las notas.';
    return;
  }
  $('ntCargando').style.display = 'none';
  $('ntTablero').style.display = '';
  $('ntBuscar').value = '';
  pintarResumen();
  // Enlace directo desde otra vista: notas.html?lead=<id del cliente>
  const leadUrl = new URLSearchParams(window.location.search).get('lead');
  if (leadUrl && contenedores.has('lead:' + leadUrl)) abrir('lead:' + leadUrl);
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

// ---------- Modal del cliente: listas por proveedor ----------
const editor = $('ntEditor');

function abrir(clave) {
  const c = contenedores.get(clave); if (!c) return;
  seleccion = { clave, listaId: c.listas.length === 1 ? c.listas[0].id : '' };
  $('ntModal').hidden = false;
  document.body.style.overflow = 'hidden';
  $('ntModalTitulo').textContent = c.nombre;
  pintarListas(); pintarEditor();
}
function cerrar() {
  document.activeElement?.blur(); // guarda el campo que se estaba editando
  $('ntModal').hidden = true;
  document.body.style.overflow = '';
  seleccion = { clave: '', listaId: '' };
  escuchar(null);
  pintarResumen();
}
$('ntCerrar').addEventListener('click', cerrar);
$('ntModal').addEventListener('click', (e) => { if (e.target === $('ntModal')) cerrar(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('ntModal').hidden) cerrar(); });

function pintarListas() {
  const c = cont(); if (!c) return;
  pintarRutas($('ntRutas'), c.leadId ? { actual: 'notas', codigo: c.codigo, leadId: c.leadId, rut: c.rut } : {});
  editor.remove();
  $('ntListas').innerHTML = c.listas.length
    ? c.listas.map(s => `<div class="nt-fila">
        <button type="button" class="nt-prov${s.id === seleccion.listaId ? ' abierta' : ''}" data-id="${escapar(s.id)}" aria-expanded="${s.id === seleccion.listaId}">
          <span>${s.tipo === 'compra' ? '🛒' : '✎'} ${escapar(aTitulo(s.titulo || 'Sin título'))}</span><span class="nt-contador">${progreso(s)}</span></button>
        <button type="button" class="nt-accion" data-editar="${escapar(s.id)}" aria-label="Cambiar nombre" title="Cambiar nombre">✏️</button>
        <button type="button" class="nt-accion" data-eliminar="${escapar(s.id)}" aria-label="Eliminar lista" title="Eliminar lista">×</button>
      </div>`).join('')
    : '<p class="nt-vacio-lista">Todavía no hay listas. Crea la primera.</p>';
  const activa = $('ntListas').querySelector('.nt-prov.abierta');
  // El editor siempre queda en la página (oculto si no hay lista abierta).
  if (activa) activa.parentElement.after(editor); else $('ntListas').append(editor);
  $('btnNuevaCompra').style.display = c.tipoFijo === 'nota' ? 'none' : '';
  $('btnNuevaNota').style.display = c.tipoFijo === 'compra' ? 'none' : '';
  // El nombre de los clientes viene del CRM; los demás se pueden cambiar aquí.
  $('btnRenombrar').style.display = c.leadId ? 'none' : '';
  $('btnTodo').style.display = c.leadId && c.listas.some(s => s.items.length) ? '' : 'none';
  $('btnTodas').style.display = c.leadId && c.listas.some(s => s.tipo === 'compra' && s.items.length) ? '' : 'none';
  $('btnTodasNotas').style.display = c.leadId && c.listas.some(s => s.tipo !== 'compra' && s.items.length) ? '' : 'none';
}
$('ntListas').addEventListener('click', (e) => {
  const editar = e.target.closest('[data-editar]');
  if (editar) { renombrarLista(editar.dataset.editar); return; }
  const eliminar = e.target.closest('[data-eliminar]');
  if (eliminar) { eliminarLista(eliminar.dataset.eliminar); return; }
  const b = e.target.closest('.nt-prov'); if (!b) return;
  seleccion.listaId = seleccion.listaId === b.dataset.id ? '' : b.dataset.id;
  pintarListas(); pintarEditor();
});

function renombrarLista(id) {
  const c = cont(), s = c?.listas.find(x => x.id === id); if (!s) return;
  const titulo = window.prompt('Nuevo nombre de la lista:', s.titulo || '')?.trim();
  if (!titulo) return;
  mutar(c, (ls) => { const sec = ls.find(x => x.id === id); if (sec) { sec.titulo = aTitulo(titulo); tocar(sec); } });
  pintarListas(); pintarEditor(); pintarResumen();
}

function eliminarLista(id) {
  const c = cont(), s = c?.listas.find(x => x.id === id); if (!s) return;
  const n = s.items.length;
  if (!window.confirm(`¿Eliminar la lista «${s.titulo || 'Sin título'}» con ${n} ítem${n === 1 ? '' : 's'}? No se puede deshacer.`)) return;
  if (s.compartidaToken) cerrarListaCompartida(s.compartidaToken).catch(err => console.error(err));
  mutar(c, (ls) => { const i = ls.findIndex(x => x.id === id); if (i >= 0) ls.splice(i, 1); });
  if (seleccion.listaId === id) seleccion.listaId = '';
  pintarListas(); pintarEditor(); pintarResumen();
}

$('btnRenombrar').addEventListener('click', () => {
  const c = cont(); if (!c || c.leadId) return;
  const nombre = window.prompt('Nuevo nombre:', c.nombre)?.trim();
  if (!nombre) return;
  c.nombre = aTitulo(nombre);
  cola = cola.then(async () => {
    if (c.docId) await actualizarNota(c.docId, { titulo: c.nombre, nombre: c.nombre });
    else await guardarListas(c, c.listas);
  }).catch(err => { console.error(err); toast('No se pudo guardar el nombre.', 'error'); });
  $('ntModalTitulo').textContent = c.nombre;
  pintarResumen();
});

async function enviarEnlace(token, titulo) {
  const url = new URL('compras.html?c=' + encodeURIComponent(token), window.location.href).href;
  if (navigator.share) {
    try { await navigator.share({ title: titulo, text: titulo, url }); return; }
    catch (err) { if (err?.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Enlace copiado. Pégalo en WhatsApp.'); }
  catch { window.prompt('Copia el enlace:', url); }
}

// Un solo enlace con todas las notas del cliente
$('btnTodasNotas').addEventListener('click', async () => {
  const c = cont(); if (!c?.leadId) return;
  const notas = c.listas.filter(s => s.tipo !== 'compra' && s.items.some(i => String(i.texto).trim()));
  if (!notas.length) return;
  const secciones = notas.map(s => ({
    notaId: s.id, titulo: s.titulo || 'NOTAS',
    items: s.items.filter(i => String(i.texto).trim()).map(i => ({ id: i.id, texto: String(i.texto).trim(), cantidad: String(i.cantidad || '').trim() }))
  }));
  const marcas = Object.fromEntries(notas.flatMap(s => s.items.map(i => [i.id, !!i.hecho])));
  try {
    const token = await compartirListaCompras({ token: c.tokenNotas || null, leadId: c.leadId, cliente: c.nombre, titulo: 'NOTAS', secciones, marcas, tipo: 'notas' });
    if (c.tokenNotas !== token) { c.tokenNotas = token; await actualizarLead(c.leadId, { compartidaNotasToken: token }); escuchar(c); }
    await enviarEnlace(token, 'Todas las notas');
  } catch (err) {
    console.error(err); toast('No se pudo crear el enlace.', 'error');
  }
});

// Un solo enlace con las compras y las notas del cliente
$('btnTodo').addEventListener('click', async () => {
  const c = cont(); if (!c?.leadId) return;
  const conItems = c.listas.filter(s => s.items.some(i => String(i.texto).trim()));
  if (!conItems.length) return;
  const secciones = conItems.map(s => ({
    notaId: s.id, titulo: s.titulo || (s.tipo === 'compra' ? 'COMPRAS' : 'NOTAS'),
    items: s.items.filter(i => String(i.texto).trim()).map(i => ({ id: i.id, texto: String(i.texto).trim(), cantidad: String(i.cantidad || '').trim() }))
  }));
  const marcas = Object.fromEntries(conItems.flatMap(s => s.items.map(i => [i.id, !!i.hecho])));
  try {
    const token = await compartirListaCompras({ token: c.tokenTodo || null, leadId: c.leadId, cliente: c.nombre, titulo: 'COMPRAS Y NOTAS', secciones, marcas, tipo: 'todo' });
    if (c.tokenTodo !== token) { c.tokenTodo = token; await actualizarLead(c.leadId, { compartidaTodoToken: token }); escuchar(c); }
    await enviarEnlace(token, 'Compras y notas');
  } catch (err) {
    console.error(err); toast('No se pudo crear el enlace.', 'error');
  }
});

// Un solo enlace con todas las compras del cliente (el mismo que usa el CRM)
$('btnTodas').addEventListener('click', async () => {
  const c = cont(); if (!c?.leadId) return;
  const compras = c.listas.filter(s => s.tipo === 'compra' && s.items.some(i => String(i.texto).trim()));
  if (!compras.length) return;
  const secciones = compras.map(s => ({
    notaId: s.id, titulo: s.titulo || 'COMPRAS',
    items: s.items.filter(i => String(i.texto).trim()).map(i => ({ id: i.id, texto: String(i.texto).trim(), cantidad: String(i.cantidad || '').trim() }))
  }));
  const marcas = Object.fromEntries(compras.flatMap(s => s.items.map(i => [i.id, !!i.hecho])));
  try {
    const token = await compartirListaCompras({ token: c.tokenTodas || null, leadId: c.leadId, cliente: c.nombre, titulo: 'LISTA DE COMPRAS', secciones, marcas, tipo: 'todas' });
    if (c.tokenTodas !== token) { c.tokenTodas = token; await guardarEnlaceComprasLead(c.leadId, token); escuchar(c); }
    await enviarEnlace(token, 'Todas las compras');
  } catch (err) {
    console.error(err); toast('No se pudo crear el enlace.', 'error');
  }
});

function nuevaLista(tipo) {
  const c = cont(); if (!c) return;
  const titulo = window.prompt(tipo === 'compra' ? 'Nombre de la compra (ej. Imperial):' : 'Nombre de la nota (ej. Notas del cliente):');
  if (!titulo || !titulo.trim()) return;
  const nueva = { id: nuevoId(), titulo: aTitulo(titulo.trim()), tipo, items: [], creadaEn: new Date().toISOString(), actualizadaEn: new Date().toISOString() };
  mutar(c, (ls) => { if (!ls.some(s => s.id === nueva.id)) ls.push({ ...nueva, items: [] }); });
  seleccion.listaId = nueva.id;
  pintarListas(); pintarEditor(); pintarResumen();
}
$('btnNuevaCompra').addEventListener('click', () => nuevaLista('compra'));
$('btnNuevaNota').addEventListener('click', () => nuevaLista('nota'));

$('btnNuevoProyecto').addEventListener('click', () => {
  const nombre = window.prompt('Nombre del proyecto (ej. Notas sistema):');
  if (!nombre || !nombre.trim()) return;
  const clave = 'gen:' + nuevoId();
  const c = { clave, nombre: aTitulo(nombre.trim()), tipoFijo: null, docId: null, listas: [] };
  contenedores.set(clave, c);
  mutar(c, () => {}); // lo guarda aunque todavía no tenga listas
  pintarResumen(); abrir(clave);
});

const ajustarAlto = (t) => { t.style.height = 'auto'; if (t.scrollHeight) t.style.height = t.scrollHeight + 'px'; };

// ---------- Editor de la lista elegida ----------
function pintarEditor() {
  const s = lista(), c = cont();
  $('ntEditor').style.display = s ? '' : 'none';
  escuchar(c);
  if (!s) return;
  const esCompra = s.tipo === 'compra';
  $('ntCant').style.display = esCompra ? '' : 'none';
  $('btnCopiar').style.display = esCompra ? '' : 'none';
  $('btnCompartir').textContent = s.compartidaToken ? 'Reenviar por WhatsApp' : 'Compartir por WhatsApp';
  $('btnDejar').style.display = s.compartidaToken ? '' : 'none';
  $('lnkCliente').style.display = c.leadId ? '' : 'none';
  if (c.leadId) $('lnkCliente').href = `crm.html?lead=${encodeURIComponent(c.leadId)}`;
  $('ntContador').textContent = `${progreso(s)} listos`;
  $('ntItems').innerHTML = s.items.length
    ? s.items.map(i => `<div class="nt-item${i.hecho ? ' hecho' : ''}" data-id="${escapar(i.id)}">
        <button type="button" class="nt-check" data-a="marcar" aria-label="Marcar como listo"></button>
        ${esCompra ? `<input type="text" class="i-cant" inputmode="decimal" data-a="cant" maxlength="14" value="${escapar(i.cantidad || '')}" placeholder="Cant." aria-label="Cantidad">` : ''}
        <textarea class="i-texto" data-a="texto" rows="1" aria-label="Ítem">${escapar(i.texto)}</textarea>
        <button type="button" class="nt-borrar" data-a="borrar" aria-label="Eliminar ítem">×</button>
      </div>`).join('')
    : '<p class="nt-vacio-lista">Esta lista está vacía. Agrega el primer ítem arriba.</p>';
  $('ntItems').querySelectorAll('textarea').forEach(ajustarAlto);
}

$('ntAgregar').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = cont(), s = lista(); if (!c || !s) return;
  const texto = aFrase($('ntTexto').value);
  if (!texto) return;
  const item = { id: nuevoId(), texto, cantidad: s.tipo === 'compra' ? $('ntCant').value.trim() : '', hecho: false };
  mutar(c, (ls) => {
    const sec = ls.find(x => x.id === s.id); if (!sec) return;
    if (!sec.items.some(i => i.id === item.id)) sec.items.unshift({ ...item });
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
    [s.compartidaToken, s.tipo === 'compra' ? c.tokenTodas : c.tokenNotas, c.tokenTodo].filter(Boolean)
      .forEach(t => marcarItemCompartido(t, id, valor).catch(err => console.error(err)));
  } else if (btn.dataset.a === 'borrar') {
    mutar(c, (ls) => { const sec = ls.find(x => x.id === s.id); if (sec) { sec.items = sec.items.filter(i => i.id !== id); tocar(sec); } });
  } else return;
  pintarListas(); pintarEditor(); pintarResumen();
});
$('ntItems').addEventListener('input', (e) => { if (e.target.matches('textarea')) ajustarAlto(e.target); });
$('ntItems').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('textarea')) { e.preventDefault(); e.target.blur(); } });
$('ntItems').addEventListener('change', (e) => {
  const campo = e.target.dataset.a; if (campo !== 'texto' && campo !== 'cant') return;
  const c = cont(), s = lista(); if (!c || !s) return;
  const id = e.target.closest('.nt-item').dataset.id;
  const valor = campo === 'texto' ? aFrase(e.target.value) : e.target.value.trim();
  if (campo === 'texto') e.target.value = valor;
  mutar(c, (ls) => { const sec = ls.find(x => x.id === s.id); const it = sec?.items.find(i => i.id === id); if (it) { it[campo === 'texto' ? 'texto' : 'cantidad'] = valor; tocar(sec); } });
});

// ---------- Mover ítems a otra lista (uno o varios) ----------
const moverChecks = () => [...$('ntMoverItems').querySelectorAll('input')];
function actualizarMover() {
  const checks = moverChecks(), n = checks.filter(x => x.checked).length;
  $('ntMoverTodos').checked = n > 0 && n === checks.length;
  $('ntMoverOk').disabled = !n || !$('ntMoverDestino').value;
  $('ntMoverOk').textContent = n ? `Mover ${n} ítem${n === 1 ? '' : 's'}` : 'Mover';
}
const cerrarMover = () => { $('ntMover').hidden = true; };

$('btnMover').addEventListener('click', () => {
  document.activeElement?.blur(); // guarda el texto que se estaba editando
  const c = cont(), s = lista(); if (!c || !s) return;
  const otras = c.listas.filter(x => x.id !== s.id);
  if (!s.items.length) { toast('Esta lista no tiene ítems para mover.', 'error'); return; }
  if (!otras.length) { toast('Crea otra lista para poder mover ítems.', 'error'); return; }
  $('ntMoverItems').innerHTML = s.items.map(i => `<label class="nt-mover-op"><input type="checkbox" value="${escapar(i.id)}">
      <span>${i.cantidad ? escapar(i.cantidad) + ' · ' : ''}${escapar(i.texto || '(sin texto)')}</span></label>`).join('');
  $('ntMoverDestino').innerHTML = '<option value="">Elige la lista…</option>' + otras.map(x =>
    `<option value="${escapar(x.id)}">${x.tipo === 'compra' ? '🛒' : '✎'} ${escapar(aTitulo(x.titulo || 'Sin título'))}</option>`).join('');
  $('ntMover').hidden = false;
  actualizarMover();
});
$('ntMoverCerrar').addEventListener('click', cerrarMover);
$('ntMover').addEventListener('click', (e) => { if (e.target === $('ntMover')) cerrarMover(); });
$('ntMoverTodos').addEventListener('change', (e) => { moverChecks().forEach(x => { x.checked = e.target.checked; }); actualizarMover(); });
$('ntMoverItems').addEventListener('change', actualizarMover);
$('ntMoverDestino').addEventListener('change', actualizarMover);
$('ntMoverOk').addEventListener('click', () => {
  const c = cont(), s = lista(), destino = $('ntMoverDestino').value; if (!c || !s || !destino) return;
  const ids = new Set(moverChecks().filter(x => x.checked).map(x => x.value));
  const nombre = aTitulo(c.listas.find(x => x.id === destino)?.titulo || 'la otra lista');
  mutar(c, (ls) => {
    const de = ls.find(x => x.id === s.id), a = ls.find(x => x.id === destino);
    if (!de || !a) return; // si alguna lista ya no existe, no se toca nada
    const van = de.items.filter(i => ids.has(i.id));
    if (!van.length) return;
    de.items = de.items.filter(i => !ids.has(i.id));
    a.items = [...van.map(i => (a.tipo === 'compra' ? { ...i, cantidad: i.cantidad || '' } : { ...i })), ...a.items];
    tocar(de); tocar(a);
  });
  cerrarMover();
  pintarListas(); pintarEditor(); pintarResumen();
  toast(`${ids.size} ítem${ids.size === 1 ? '' : 's'} movido${ids.size === 1 ? '' : 's'} a ${nombre}.`);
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
  const clave = c && (c.tokenTodas || c.tokenNotas || c.tokenTodo || c.listas.some(s => s.compartidaToken)) ? c.clave : '';
  if (clave === escucha.clave) return;
  escucha.cancelar?.();
  escucha = { clave, cancelar: null };
  if (!clave) return;
  escucha.cancelar = escucharListasCompartidasLead(c.leadId || c.clave, (docs) => {
    const cambios = [];
    docs.filter(d => d.activa).forEach(d => c.listas.forEach(s => {
      if (d.id !== s.compartidaToken && d.id !== c.tokenTodo && !(d.id === c.tokenTodas && s.tipo === 'compra') && !(d.id === c.tokenNotas && s.tipo !== 'compra')) return;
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
  await enviarEnlace(token, titulo);
});

$('btnDejar').addEventListener('click', async () => {
  const c = cont(), s = lista(); if (!c || !s?.compartidaToken) return;
  if (!window.confirm('El enlace dejará de permitir marcar. ¿Continuar?')) return;
  try { await cerrarListaCompartida(s.compartidaToken); }
  catch (err) { console.error(err); toast('No se pudo cerrar el enlace.', 'error'); return; }
  mutar(c, (ls) => { const sec = ls.find(x => x.id === s.id); if (sec) delete sec.compartidaToken; });
  pintarEditor();
});

// ---------- Tarjetas: una por cliente o proyecto ----------
$('ntFiltros').addEventListener('click', (e) => {
  const b = e.target.closest('.nt-chip'); if (!b) return;
  filtro = b.dataset.f;
  $('ntFiltros').querySelectorAll('.nt-chip').forEach(x => x.classList.toggle('activo', x === b));
  pintarResumen();
});
$('ntBuscar').addEventListener('input', () => { busqueda = $('ntBuscar').value.trim().toLocaleLowerCase('es-CL'); pintarResumen(); });

function pintarResumen() {
  const tarjetas = [];
  contenedores.forEach(c => {
    // Los terminados solo aparecen si se buscan.
    if (busqueda ? !c.nombre.toLocaleLowerCase('es-CL').includes(busqueda) : c.terminado) return;
    const listas = c.listas.filter(s => filtro === 'todas' || s.tipo === filtro)
      .map(s => ({ s, n: s.items.filter(i => !i.hecho && String(i.texto).trim()).length }));
    const total = listas.reduce((a, x) => a + x.n, 0);
    if (filtro !== 'todas' && !total) return;
    tarjetas.push({ c, total, pendientes: listas.filter(x => x.n) });
  });
  $('ntResumenVacio').style.display = tarjetas.length ? 'none' : '';
  $('ntResumen').innerHTML = tarjetas.map(({ c, total, pendientes }) => `
    <button type="button" class="nt-res" data-clave="${escapar(c.clave)}">
      <div class="nt-res-cab"><strong>${escapar(c.nombre)}</strong>
        ${c.terminado ? '<span class="nt-res-tipo">Terminado</span>' : ''}
        <span class="nt-res-n">${total ? `${total} pendiente${total === 1 ? '' : 's'}` : 'Al día'}</span></div>
      ${pendientes.length ? `<ul class="nt-res-lista">${pendientes.map(({ s, n }) => `<li>${escapar(aTitulo(s.titulo || 'Sin título'))} (${n})</li>`).join('')}</ul>` : ''}
    </button>`).join('');
}
$('ntResumen').addEventListener('click', (e) => {
  const b = e.target.closest('.nt-res'); if (b) abrir(b.dataset.clave);
});
