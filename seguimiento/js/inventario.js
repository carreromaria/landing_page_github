// ============================================================
// LINENCE — Inventario (productos · existencias · tarjeta · guías de ajuste)
// ============================================================
// Toda lectura/escritura pasa por firestore.js. El stock se calcula
// sumando las guías vigentes; la tarjeta usa costo promedio (PMP).
// Pestañas en el hash de la URL: #productos #existencias #tarjeta #ajuste.

import { observarSesionStaff, cerrarSesion } from './auth.js';
import { listarProductosInv, guardarProductoInv, listarBodegasInv, listarGuiasAjusteInv, crearGuiaAjusteInv, anularGuiaAjusteInv } from './firestore.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Math.round(n).toLocaleString('es-CL');

let STAFF = null, P = [], G = [], BOD = [], draft = [];
const activas = () => G.filter(g => !g.anulada);
const prod = (c) => P.find(p => p.cod === c);

function msg(t, error) { const m = $('invMsg'); m.textContent = t; m.className = 'inv-msg' + (error ? ' error' : ''); }

// ---------- Cálculo de stock y kardex ----------
function delta(l, b) {
  let d = 0;
  if (l.tipo === 'Entrada' && (!b || l.dest === b)) d += l.cant;
  if (l.tipo === 'Salida' && (!b || l.orig === b)) d -= l.cant;
  if (l.tipo === 'Traspaso' && b) { if (l.orig === b) d -= l.cant; if (l.dest === b) d += l.cant; }
  return d;
}
const stock = (cod, b, lista = activas()) => lista.flatMap(g => g.lineas).filter(l => l.cod === cod).reduce((s, l) => s + delta(l, b), 0);
function kardex(cod) {
  let q = 0, v = 0, pmp = 0; const filas = [];
  activas().forEach(g => g.lineas.filter(l => l.cod === cod).forEach(l => {
    let e = 0, s = 0, c = pmp;
    if (l.tipo === 'Entrada') { e = l.cant; c = l.costo; v += e * c; q += e; pmp = q ? v / q : 0; }
    else if (l.tipo === 'Salida') { s = l.cant; v -= s * pmp; q -= s; }
    filas.push({ g, l, e, s, q, c, pmp, v });
  }));
  return filas;
}
const valorTotal = () => P.reduce((t, p) => { const k = kardex(p.cod); return t + (k.length ? k[k.length - 1].v : 0); }, 0);
function stockNegativo(lista) {
  for (const p of P) for (const b of BOD) if (stock(p.cod, b, lista) < 0) return `${p.cod} en ${b}`;
  return null;
}

// ---------- Render ----------
function rProductos() {
  const q = $('pQ').value.toLowerCase();
  $('pBody').innerHTML = P.filter(p => (p.cod + ' ' + p.desc).toLowerCase().includes(q)).map(p =>
    `<tr><td>${esc(p.cod)}</td><td>${esc(p.desc)}</td><td>${esc(p.um)}</td><td class="inv-n">$${fmt(p.costo || 0)}</td><td class="inv-n">$${fmt((p.costo || 0) * 1.19)}</td><td class="inv-n">${p.min || 0}</td><td class="inv-n">${stock(p.cod)}</td></tr>`
  ).join('') || '<tr><td colspan="7">Sin productos todavía</td></tr>';
}
function rExistencias() {
  const b = $('eBod').value, f = $('eFil').value;
  const filas = P.map(p => ({ p, s: stock(p.cod, b) }));
  const rep = filas.filter(x => x.s < (x.p.min || 0)).length;
  $('kpis').innerHTML = `<div>Productos<b>${P.length}</b></div><div>Por reponer<b class="${rep ? 'inv-bad' : 'inv-ok'}">${rep}</b></div><div>Valor inventario (PMP)<b>$${fmt(valorTotal())}</b></div><div>Guías vigentes<b>${activas().length}</b></div>`;
  $('eBody').innerHTML = filas.filter(x => f !== 'rep' || x.s < (x.p.min || 0)).map(({ p, s }) =>
    `<tr><td>${esc(p.cod)}</td><td>${esc(p.desc)}</td><td>${esc(p.um)}</td><td class="inv-n">${s}</td><td class="inv-n">${p.min || 0}</td><td>${s < (p.min || 0) ? '<span class="inv-chip inv-bad">Reponer</span>' : '<span class="inv-chip inv-ok">OK</span>'}</td></tr>`
  ).join('') || '<tr><td colspan="6">Sin resultados</td></tr>';
}
function rTarjeta() {
  $('tBody').innerHTML = kardex($('tProd').value).map(({ g, l, e, s, q, c, pmp, v }) =>
    `<tr><td>${g.folio}</td><td>${esc(g.fecha)}</td><td>${l.tipo}</td><td>${l.tipo === 'Traspaso' ? esc(l.orig + ' → ' + l.dest) : esc(l.orig || l.dest)}</td><td class="inv-n">${e || ''}</td><td class="inv-n">${s || ''}</td><td class="inv-n">${q}</td><td class="inv-n">$${fmt(c)}</td><td class="inv-n">$${fmt(pmp)}</td><td class="inv-n">$${fmt(v)}</td></tr>`
  ).join('') || '<tr><td colspan="10">Sin movimientos</td></tr>';
}
function rAjuste() {
  const t = $('lTipo').value;
  $('lCosto').hidden = t !== 'Entrada'; $('lOrig').hidden = t === 'Entrada'; $('lDest').hidden = t === 'Salida';
  $('dBody').innerHTML = draft.map((l, i) =>
    `<tr><td>${l.tipo}</td><td>${esc(l.cod)}</td><td class="inv-n">${l.cant}</td><td class="inv-n">${l.costo != null ? '$' + fmt(l.costo) : ''}</td><td>${esc(l.orig || '')}</td><td>${esc(l.dest || '')}</td><td><button class="btn-secundario" data-q="${i}">Quitar</button></td></tr>`
  ).join('') || '<tr><td colspan="7">Sin líneas</td></tr>';
  $('gBody').innerHTML = [...G].reverse().map(g =>
    `<tr class="${g.anulada ? 'inv-anulada' : ''}"><td>${g.folio}</td><td>${esc(g.fecha)}</td><td>${esc(g.desc)}</td><td>${esc(g.proyecto || '')}</td><td class="inv-n">${g.lineas.length}</td><td>${g.anulada ? 'Anulada' : 'Vigente'}</td><td><button class="btn-secundario" data-a="${g.folio}">${g.anulada ? 'Restaurar' : 'Anular'}</button></td></tr>`
  ).join('') || '<tr><td colspan="7">Sin guías todavía</td></tr>';
}
function opciones() {
  const o = P.map(p => `<option value="${esc(p.cod)}">${esc(p.cod)} · ${esc(p.desc)}</option>`).join('');
  const b = BOD.map(x => `<option>${esc(x)}</option>`).join('');
  $('lProd').innerHTML = o; $('tProd').innerHTML = o;
  $('lOrig').innerHTML = b; $('lDest').innerHTML = b; if (BOD.length > 1) $('lDest').selectedIndex = 1;
  $('eBod').innerHTML = '<option value="">Todas las bodegas</option>' + b;
}
function todo() { rProductos(); rExistencias(); rTarjeta(); rAjuste(); }
async function recargar() {
  [P, BOD, G] = await Promise.all([listarProductosInv(), listarBodegasInv(), listarGuiasAjusteInv()]);
  opciones(); todo();
}

// ---------- Acciones ----------
$('pAdd').onclick = async () => {
  const cod = $('pCod').value.trim().toUpperCase(), desc = $('pDesc').value.trim();
  if (!cod || !desc) return msg('Falta código o descripción', true);
  if (/[\/\s]/.test(cod)) return msg('El código no puede llevar espacios ni "/"', true);
  if (prod(cod)) return msg('Ese código ya existe', true);
  try {
    await guardarProductoInv(cod, { desc, um: $('pUm').value, min: +$('pMin').value || 0, costo: +$('pCosto').value || 0 }, STAFF.uid);
    ['pCod', 'pDesc', 'pMin', 'pCosto'].forEach(i => { $(i).value = ''; });
    await recargar(); msg('Producto agregado');
  } catch (e) { console.error(e); msg('No se pudo guardar el producto', true); }
};
$('lProd').onchange = () => { $('lCosto').value = prod($('lProd').value)?.costo ?? ''; };
$('lTipo').onchange = rAjuste;
$('lAdd').onclick = () => {
  const tipo = $('lTipo').value, cod = $('lProd').value, cant = +$('lCant').value;
  if (!cod) return msg('Primero crea un producto', true);
  if (!(cant > 0)) return msg('Cantidad inválida', true);
  const l = { tipo, cod, cant };
  if (tipo === 'Entrada') { l.costo = +$('lCosto').value || 0; l.dest = $('lDest').value; }
  else {
    l.orig = $('lOrig').value;
    if (tipo === 'Traspaso') { l.dest = $('lDest').value; if (l.dest === l.orig) return msg('Origen y destino deben ser distintos', true); }
    if (stock(cod, l.orig) + [...draft, l].reduce((s, x) => x.cod === cod ? s + delta(x, l.orig) : s, 0) < 0) return msg('Stock insuficiente en ' + l.orig, true);
  }
  draft.push(l); msg('Línea insertada'); rAjuste();
};
$('dBody').onclick = (e) => { const i = e.target.dataset.q; if (i != null) { draft.splice(+i, 1); rAjuste(); } };
$('gClear').onclick = () => { draft = []; rAjuste(); };
$('gSave').onclick = async () => {
  if (!draft.length) return msg('Inserta al menos una línea', true);
  const prueba = { lineas: draft };
  const mal = stockNegativo([...activas(), prueba]);
  if (mal) return msg('Dejaría stock negativo: ' + mal, true);
  const d = new Date(), fecha = [d.getDate(), d.getMonth() + 1].map(n => String(n).padStart(2, '0')).concat(d.getFullYear()).join('-');
  try {
    const folio = await crearGuiaAjusteInv({ fecha, desc: $('gDesc').value.trim() || 'Guía de ajuste', proyecto: $('gProy').value.trim().toUpperCase(), lineas: draft }, STAFF.uid);
    draft = []; $('gDesc').value = ''; $('gProy').value = '';
    await recargar(); msg('Guía ' + folio + ' guardada');
  } catch (e) { console.error(e); msg('No se pudo guardar la guía', true); }
};
$('gBody').onclick = async (e) => {
  const n = e.target.dataset.a; if (n == null) return;
  const g = G.find(x => String(x.folio) === n), nueva = !g.anulada;
  const lista = G.map(x => x === g ? { ...x, anulada: nueva } : x).filter(x => !x.anulada);
  const mal = stockNegativo(lista);
  if (mal) return msg('No se puede: dejaría stock negativo (' + mal + ')', true);
  try { await anularGuiaAjusteInv(g.folio, nueva, STAFF.uid); await recargar(); msg('Guía ' + g.folio + (nueva ? ' anulada' : ' restaurada')); }
  catch (er) { console.error(er); msg('No se pudo actualizar la guía', true); }
};
['pQ', 'eBod', 'eFil', 'tProd'].forEach(i => $(i).addEventListener('input', () => { rProductos(); rExistencias(); rTarjeta(); }));

// ---------- Pestañas (mismo patrón que maestro.js) ----------
const ORDEN = ['productos', 'existencias', 'tarjeta', 'ajuste'];
const cap = (n) => n.charAt(0).toUpperCase() + n.slice(1);
const desdeHash = () => { const h = location.hash.slice(1); return ORDEN.includes(h) ? h : 'productos'; };
function mostrar(nombre) {
  ORDEN.forEach(n => {
    const act = n === nombre, tab = $('tab' + cap(n));
    tab.setAttribute('aria-selected', act ? 'true' : 'false'); tab.tabIndex = act ? 0 : -1;
    $('panel' + cap(n)).hidden = !act;
  });
}
addEventListener('hashchange', () => mostrar(desdeHash()));
document.querySelector('.maestro-tabs')?.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const i = ORDEN.indexOf(desdeHash()), s = ORDEN[(i + (e.key === 'ArrowRight' ? 1 : ORDEN.length - 1)) % ORDEN.length];
  location.hash = s; $('tab' + cap(s)).focus();
});
mostrar(desdeHash());

// ---------- Sesión y sidebar (mismo patrón que maestro.js) ----------
const topbar = $('dashTopbarMobile');
const ajustarTopbar = () => { topbar.style.display = innerWidth <= 900 ? 'flex' : 'none'; };
addEventListener('resize', ajustarTopbar);
observarSesionStaff(async (staff) => {
  if (!staff) { location.href = 'login.html'; return; }
  STAFF = staff;
  $('dashCargando').style.display = 'none'; $('dashLayout').style.display = ''; ajustarTopbar();
  $('staffNombre').textContent = staff.nombre || '—'; $('staffRol').textContent = staff.rol || '—';
  try { await recargar(); } catch (e) { console.error(e); msg('No se pudo cargar el inventario', true); }
});
$('btnCerrarSesion')?.addEventListener('click', async () => { await cerrarSesion(); location.href = 'login.html'; });
const side = $('dashSidebar'), ov = $('sidebarOverlay');
const abrir = () => { side.classList.add('abierto'); ov.classList.add('visible'); };
const cerrar = () => { side.classList.remove('abierto'); ov.classList.remove('visible'); };
$('btnAbrirSidebar')?.addEventListener('click', abrir); $('btnCerrarSidebar')?.addEventListener('click', cerrar); ov?.addEventListener('click', cerrar);
