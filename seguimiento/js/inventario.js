// ============================================================
// LINENCE — Inventario (productos · existencias · tarjeta · guías de ajuste)
// ============================================================
// Toda lectura/escritura pasa por firestore.js. El stock se calcula
// sumando las guías vigentes; la tarjeta usa costo promedio (PMP).
// Pestañas en el hash de la URL: #productos #existencias #tarjeta #ajuste.

import { observarSesionStaff, cerrarSesion } from './auth.js';
import { FAMILIAS, VARIANTES, armarCodigo, validarCodigo } from './inventario-codigos.js';
import { listarProductosInv, guardarProductoInv, listarBodegasInv, listarGuiasAjusteInv, crearGuiaAjusteInv, anularGuiaAjusteInv, importarProductosInv, obtenerProyecto } from './firestore.js';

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
  const q = $('pQ').value.toLowerCase(), fam = $('pFiltroFam').value;
  $('pBody').innerHTML = P.filter(p => (!fam || p.cod.startsWith(fam)) && (p.cod + ' ' + p.desc).toLowerCase().includes(q)).map(p =>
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
/** Material neto por proyecto: salidas con proyecto menos entradas (devoluciones) con proyecto, valorizado a PMP. */
function consumoProyecto(codProy) {
  const filas = [];
  P.forEach(p => {
    let cant = 0, valor = 0;
    kardex(p.cod).forEach(({ g, l, e, s, c, pmp }) => {
      if ((g.proyecto || '') !== codProy) return;
      if (l.tipo === 'Salida') { cant += s; valor += s * pmp; }
      else if (l.tipo === 'Entrada') { cant -= e; valor -= e * c; }
    });
    if (cant !== 0) filas.push({ p, cant, valor });
  });
  return filas;
}
async function rProyecto() {
  const sel = $('xProy'), cod = sel.value;
  const filas = cod ? consumoProyecto(cod) : [];
  $('xBody').innerHTML = filas.map(({ p, cant, valor }) => `<tr><td>${esc(p.cod)}</td><td>${esc(p.desc)}</td><td>${esc(p.um)}</td><td class="inv-n">${cant}</td><td class="inv-n">$${fmt(valor)}</td></tr>`).join('') || `<tr><td colspan="5">${cod ? 'Sin material retirado para este proyecto' : 'Aún no hay guías con proyecto'}</td></tr>`;
  if (!cod) { $('xResumen').textContent = ''; return; }
  let cliente = '';
  try { cliente = (await obtenerProyecto(cod))?.cliente || ''; } catch (e) { console.error(e); }
  if (sel.value !== cod) return;
  $('xResumen').textContent = `${cod}${cliente ? ' · ' + cliente : ''} — material total: $${fmt(filas.reduce((t, f) => t + f.valor, 0))}`;
}
function opcionesProyecto(preferido) {
  const cods = [...new Set([...activas().map(g => g.proyecto).filter(Boolean), preferido].filter(Boolean))].sort();
  const actual = preferido || $('xProy').value;
  $('xProy').innerHTML = cods.map(c => `<option>${esc(c)}</option>`).join('');
  if (cods.includes(actual)) $('xProy').value = actual;
}
function todo() { rProductos(); rExistencias(); rTarjeta(); rAjuste(); opcionesProyecto(); rProyecto(); }
async function recargar() {
  [P, BOD, G] = await Promise.all([listarProductosInv(), listarBodegasInv(), listarGuiasAjusteInv()]);
  opciones(); todo(); prevCodigo();
}

// ---------- Acciones ----------
function prevCodigo() {
  const r = armarCodigo({ fam: $('pFam').value, sub: $('pSub').value, variante: $('pVar').value, nn: $('pNN').value }, P.map(p => p.cod));
  $('pPrev').textContent = r.cod || '—'; $('pPrev').title = r.error || '';
  return r;
}
function opcionesSub() {
  const f = FAMILIAS[$('pFam').value];
  $('pSub').innerHTML = Object.entries(f.subs).map(([k, n]) => `<option value="${k}">${esc(n)} (${k})</option>`).join('');
  prevCodigo();
}
function iniciarCodigos() {
  $('pFam').innerHTML = Object.entries(FAMILIAS).map(([k, f]) => `<option value="${k}">${esc(f.nombre)} (${k})</option>`).join('');
  $('pFiltroFam').innerHTML = '<option value="">Todas las familias</option>' + Object.entries(FAMILIAS).map(([k, f]) => `<option value="${k}">${esc(f.nombre)}</option>`).join('');
  $('pVarLista').innerHTML = Object.entries(VARIANTES).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('');
  opcionesSub();
}
$('pFam').onchange = opcionesSub;
['pSub', 'pVar', 'pNN'].forEach(i => $(i).addEventListener('input', prevCodigo));
$('pFiltroFam').addEventListener('input', rProductos);
$('pAdd').onclick = async () => {
  const desc = $('pDesc').value.trim();
  const r = prevCodigo();
  if (r.error) return msg(r.error, true);
  if (!desc) return msg('Falta la descripción', true);
  if (validarCodigo(r.cod)) return msg(validarCodigo(r.cod), true);
  try {
    await guardarProductoInv(r.cod, { desc, um: $('pUm').value, min: +$('pMin').value || 0, costo: +$('pCosto').value || 0 }, STAFF.uid);
    ['pDesc', 'pMin', 'pCosto', 'pNN'].forEach(i => { $(i).value = ''; });
    await recargar(); prevCodigo(); msg('Producto agregado: ' + r.cod);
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
  const proy = $('gProy').value.trim().toUpperCase();
  if (proy) {
    try { if (!(await obtenerProyecto(proy))) return msg('El proyecto ' + proy + ' no existe', true); }
    catch (e) { console.error(e); return msg('No se pudo verificar el proyecto', true); }
  }
  const prueba = { lineas: draft };
  const mal = stockNegativo([...activas(), prueba]);
  if (mal) return msg('Dejaría stock negativo: ' + mal, true);
  const d = new Date(), fecha = [d.getDate(), d.getMonth() + 1].map(n => String(n).padStart(2, '0')).concat(d.getFullYear()).join('-');
  try {
    const folio = await crearGuiaAjusteInv({ fecha, desc: $('gDesc').value.trim() || 'Guía de ajuste', proyecto: proy, lineas: draft }, STAFF.uid);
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
$('xProy').addEventListener('input', rProyecto);
['pQ', 'eBod', 'eFil', 'tProd'].forEach(i => $(i).addEventListener('input', () => { rProductos(); rExistencias(); rTarjeta(); }));

// ---------- Excel: exportar e importar (SheetJS se carga solo al usarlo) ----------
const UMS = ['UN', 'ML', 'PAR', 'M2', 'KG', 'LT'];
const MAX_FILAS = 10000;
let filasImp = [];

function cargarXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((ok, err) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload = () => ok(window.XLSX); s.onerror = () => err(new Error('No se pudo cargar la librería Excel'));
    document.head.appendChild(s);
  });
}
/** Acepta 1234,5 · 1.234,5 · $28.900 · 28900 y celdas numéricas. Vacío = 0; inválido = NaN. */
function aNumero(v) {
  if (typeof v === 'number') return v;
  let t = String(v ?? '').replace(/[$\s]/g, '');
  if (t === '') return 0;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN;
}
$('pExport').onclick = async () => {
  try {
    const X = await cargarXLSX();
    const filas = [['Código', 'Descripción', 'UM', 'Mínimo', 'Costo neto', 'Stock total'], ...P.map(p => [p.cod, p.desc, p.um, p.min || 0, p.costo || 0, stock(p.cod)])];
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(filas), 'Productos');
    X.writeFile(wb, 'inventario-linence.xlsx');
  } catch (e) { console.error(e); msg('No se pudo exportar', true); }
};
$('iPlantilla').onclick = async () => {
  try {
    const X = await cargarXLSX();
    const filas = [['Código', 'Descripción', 'UM', 'Mínimo', 'Costo neto', 'Cantidad inicial', 'Bodega'],
      ['MAMLNEG18', 'Placa melamina negra 18 mm', 'UN', 10, 31500, 20, BOD[0] || 'Bodega central'],
      ['MACPNEG22', 'Canto PVC negro 22 mm', 'ML', 200, 130, 0, '']];
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(filas), 'Plantilla');
    X.writeFile(wb, 'plantilla-inventario-linence.xlsx');
  } catch (e) { console.error(e); msg('No se pudo generar la plantilla', true); }
};
function validarFila(r, n, vistos) {
  const cod = String(r[0] ?? '').trim().toUpperCase(), desc = String(r[1] ?? '').trim();
  const um = String(r[2] ?? '').trim().toUpperCase() || 'UN';
  const min = aNumero(r[3]), costo = aNumero(r[4]), cant = aNumero(r[5]);
  const bodTxt = String(r[6] ?? '').trim();
  const bodega = BOD.find(b => b.toLowerCase() === bodTxt.toLowerCase()) || '';
  const errores = [];
  if (!cod) errores.push('Falta código'); else if (validarCodigo(cod)) errores.push(validarCodigo(cod));
  else if (vistos.has(cod)) errores.push('Código repetido en el archivo');
  if (!desc) errores.push('Falta descripción');
  if (!UMS.includes(um)) errores.push('UM inválida');
  if ([min, costo, cant].some(x => Number.isNaN(x) || x < 0)) errores.push('Número inválido');
  if (cant > 0 && !bodega) errores.push('Bodega inválida para la cantidad inicial');
  if (cod) vistos.add(cod);
  return { n, cod, desc, um, min, costo, cant, bodega, errores, existe: !!prod(cod) };
}
function rImportar() {
  const ok = filasImp.filter(f => !f.errores.length);
  $('iBody').innerHTML = filasImp.slice(0, 500).map(f => `<tr><td>${f.n}</td><td>${esc(f.cod)}</td><td>${esc(f.desc)}</td><td>${esc(f.um)}</td><td class="inv-n">${f.min}</td><td class="inv-n">${f.costo}</td><td class="inv-n">${f.cant || ''}</td><td>${esc(f.bodega)}</td><td>${f.errores.length ? `<span class="inv-chip inv-bad">${esc(f.errores.join(' · '))}</span>` : f.existe ? '<span class="inv-chip inv-aviso">Se actualiza</span>' : '<span class="inv-chip inv-ok">Nuevo</span>'}</td></tr>`).join('') || '<tr><td colspan="9">Sin archivo cargado</td></tr>';
  $('iResumen').textContent = filasImp.length ? `${ok.length} filas válidas de ${filasImp.length}${filasImp.length > 500 ? ' (vista previa de las primeras 500)' : ''}. Las filas con error no se guardan.` : '';
  $('iGuardar').disabled = !ok.length;
}
$('iArchivo').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const X = await cargarXLSX();
    const wb = X.read(await f.arrayBuffer(), { type: 'array' });
    let filas = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', blankrows: false });
    const cab = String(filas[0]?.[0] ?? '').toLowerCase();
    const inicio = /c[oó]digo/.test(cab) ? 1 : 0;
    filas = filas.slice(inicio);
    if (filas.length > MAX_FILAS) return msg(`El archivo tiene ${filas.length} filas; el máximo es ${MAX_FILAS}`, true);
    const vistos = new Set();
    filasImp = filas.map((r, i) => validarFila(r, i + 1 + inicio, vistos));
    msg(''); rImportar();
  } catch (er) { console.error(er); msg('No se pudo leer el archivo', true); }
};
$('iGuardar').onclick = async () => {
  const ok = filasImp.filter(f => !f.errores.length); if (!ok.length) return;
  $('iGuardar').disabled = true;
  try {
    await importarProductosInv(ok, STAFF.uid);
    const lineas = ok.filter(f => f.cant > 0).map(f => ({ tipo: 'Entrada', cod: f.cod, cant: f.cant, costo: f.costo, dest: f.bodega }));
    let folio = '';
    if (lineas.length) {
      const d = new Date(), fecha = [d.getDate(), d.getMonth() + 1].map(n => String(n).padStart(2, '0')).concat(d.getFullYear()).join('-');
      folio = await crearGuiaAjusteInv({ fecha, desc: 'Inventario inicial (importación Excel)', proyecto: '', lineas }, STAFF.uid);
    }
    filasImp = []; $('iArchivo').value = ''; await recargar(); rImportar();
    msg(`${ok.length} productos guardados${folio ? ` · guía ${folio} con ${lineas.length} entradas` : ''}`);
  } catch (e) { console.error(e); msg('No se pudo guardar la importación (¿reglas de Firestore?)', true); $('iGuardar').disabled = false; }
};

// ---------- Pestañas (mismo patrón que maestro.js) ----------
const ORDEN = ['productos', 'existencias', 'tarjeta', 'ajuste', 'proyecto', 'importar'];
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
iniciarCodigos();
mostrar(desdeHash());
const PROY_URL = (new URLSearchParams(location.search).get('proyecto') || '').trim().toUpperCase();

// ---------- Sesión y sidebar (mismo patrón que maestro.js) ----------
const topbar = $('dashTopbarMobile');
const ajustarTopbar = () => { topbar.style.display = innerWidth <= 900 ? 'flex' : 'none'; };
addEventListener('resize', ajustarTopbar);
observarSesionStaff(async (staff) => {
  if (!staff) { location.href = 'login.html'; return; }
  STAFF = staff;
  $('dashCargando').style.display = 'none'; $('dashLayout').style.display = ''; ajustarTopbar();
  $('staffNombre').textContent = staff.nombre || '—'; $('staffRol').textContent = staff.rol || '—';
  try { await recargar(); if (PROY_URL) { opcionesProyecto(PROY_URL); $('gProy').value = PROY_URL; rProyecto(); } } catch (e) { console.error(e); msg('No se pudo cargar el inventario', true); }
});
$('btnCerrarSesion')?.addEventListener('click', async () => { await cerrarSesion(); location.href = 'login.html'; });
const side = $('dashSidebar'), ov = $('sidebarOverlay');
const abrir = () => { side.classList.add('abierto'); ov.classList.add('visible'); };
const cerrar = () => { side.classList.remove('abierto'); ov.classList.remove('visible'); };
$('btnAbrirSidebar')?.addEventListener('click', abrir); $('btnCerrarSidebar')?.addEventListener('click', cerrar); ov?.addEventListener('click', cerrar);
