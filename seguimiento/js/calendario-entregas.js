// Calendario de entregas: pestaña «Entregas» de la Agenda y editor de cotización.
// Amarillo: entrega estimada de todo lead con cotización que aún no está ganado ni perdido.
// Rojo: proyectos ganados (misma regla de fecha que la ficha del CRM) e instalaciones de la Agenda.
// Borde negro: la cotización que se está editando.
import { escucharLeads, escucharProyectos, escucharCotizacionesVigentes, escucharEventos, elegirOpcionPrincipal } from './firestore.js?v=20261216k';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const local = (s) => { const [a, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(a, m - 1, d); };
const aTexto = (v) => !v ? '' : typeof v === 'string' ? v.slice(0, 10) : (v.toDate ? v.toDate() : new Date(v)).toISOString().slice(0, 10);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const corta = (s) => local(s).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' });

let leadActualId = '';
let leads = new Map(), cotizaciones = [], proyectos = [], eventos = [];
const listos = new Set(); // fuentes ya recibidas: no se pinta a medias
let mes = null, elegido = '', ultimoInicio = '';
let caja = null;

// En la Agenda no hay cotización abierta: los campos no existen.
const campoInicio = () => document.getElementById('cotFechaEntregaInicio')?.value || '';
const campoFin = () => document.getElementById('cotFechaEntregaFin')?.value || '';
let enAgenda = false;

/**
 * Fecha de instalación con la misma regla que la ficha del CRM: la cotización principal
 * y, si en Documentación se editó «desde» o «hasta», esa edición manda.
 */
function fechaDe(vigente, proyecto) {
  const docs = proyecto?.datosDocumentos || {};
  let inicio = docs.fechaInstalacionInicio || vigente?.fechaEntregaInicio || vigente?.fechaEntregaFin || '';
  let fin = docs.fechaInstalacion || vigente?.fechaEntregaFin || vigente?.fechaEntregaInicio || '';
  if (!inicio && !fin) { inicio = aTexto(proyecto?.fechaEstimadaInicio); fin = aTexto(proyecto?.fechaEstimadaFin); }
  return { inicio: inicio || fin, fin: fin || inicio };
}

/** Todos los rangos a pintar: { tipo, desde, hasta, nombre }. */
function rangos() {
  const out = [];
  const agregar = (tipo, a, b, nombre, leadId) => {
    let desde = a || b, hasta = b || a;
    if (!desde) return;
    if (desde > hasta) desde = hasta;
    out.push({ tipo, desde, hasta, nombre, leadId });
  };
  const usados = new Set();
  leads.forEach(lead => {
    const proyecto = proyectos.find(p => p.codigo === lead.proyectoVinculado || p.leadOrigenId === lead.id);
    if (proyecto) usados.add(proyecto.codigo);
    const ganado = !!proyecto || lead.etapa === 'Ganado';
    if (!ganado && (lead.etapa === 'Perdido' || lead.id === leadActualId || /^plantilla/i.test(lead.nombre || ''))) return;
    const vigente = elegirOpcionPrincipal(cotizaciones.filter(c => c.leadId === lead.id));
    const { inicio, fin } = fechaDe(vigente, proyecto);
    agregar(ganado ? 'ganada' : 'cotizada', inicio, fin, proyecto ? `${proyecto.codigo} · ${lead.nombre}` : lead.nombre, lead.id);
  });
  proyectos.filter(p => !usados.has(p.codigo)).forEach(p => {
    const { inicio, fin } = fechaDe(null, p);
    agregar('ganada', inicio, fin, `${p.codigo} · ${p.cliente || ''}`);
  });
  eventos.filter(e => e.tipo === 'instalacion' && e.estado !== 'cancelado')
    .forEach(e => agregar('ganada', aTexto(e.proximaFecha || e.fecha), '', e.titulo || e.proyectoCodigo || 'Instalación',
      e.leadId || proyectos.find(p => p.codigo === e.proyectoCodigo)?.leadOrigenId));
  return out;
}

/** Aviso junto a las fechas de la cotización si se cruzan con un proyecto ganado. */
function avisarCruces(todos, inicio, fin) {
  const campo = document.querySelector('.cot-campo-entrega');
  if (!campo) return;
  let aviso = campo.querySelector('.ce-aviso');
  const cruces = !inicio ? [] : todos.filter(r => r.tipo === 'ganada' && r.leadId !== leadActualId && r.desde <= fin && inicio <= r.hasta)
    .sort((a, b) => a.desde.localeCompare(b.desde));
  if (!cruces.length) { aviso?.remove(); return; }
  if (!aviso) {
    aviso = document.createElement('div');
    aviso.className = 'ce-aviso';
    aviso.setAttribute('role', 'alert');
    campo.append(aviso);
  }
  aviso.innerHTML = `<strong>⚠️ Estas fechas se cruzan con ${cruces.length === 1 ? 'un proyecto ganado' : 'instalaciones ya comprometidas'}:</strong>
    <ul>${cruces.map(r => `<li>${corta(r.desde)}${r.hasta !== r.desde ? ' – ' + corta(r.hasta) : ''} · ${esc(r.nombre)}</li>`).join('')}</ul>`;
}

function pintar() {
  if (!caja) return;
  const inicio = campoInicio(), fin = campoFin() || inicio;
  // Al cambiar la fecha estimada, el calendario salta a ese mes.
  if (inicio !== ultimoInicio || !mes) { ultimoInicio = inicio; const d = inicio ? local(inicio) : new Date(); mes = new Date(d.getFullYear(), d.getMonth(), 1); elegido = ''; }
  const todos = rangos();
  avisarCruces(todos, inicio, fin);
  const enDia = (dia) => todos.filter(r => r.desde <= dia && dia <= r.hasta);
  const dias = new Date(mes.getFullYear(), mes.getMonth() + 1, 0).getDate();
  let celdas = '<span></span>'.repeat((mes.getDay() + 6) % 7);
  for (let n = 1; n <= dias; n++) {
    const dia = iso(new Date(mes.getFullYear(), mes.getMonth(), n));
    const r = enDia(dia);
    const v = r.some(x => x.tipo === 'ganada'), a = r.some(x => x.tipo === 'cotizada');
    const clases = [v && a ? 'ambas' : v ? 'ganada' : a ? 'cotizada' : '', inicio && inicio <= dia && dia <= fin ? 'actual' : '', dia === elegido ? 'elegido' : ''].join(' ');
    celdas += `<button type="button" class="ce-dia ${clases}" data-dia="${dia}">${n}</button>`;
  }
  const primero = iso(mes), ultimo = iso(new Date(mes.getFullYear(), mes.getMonth(), dias));
  const cargando = !['leads', 'cotizaciones', 'proyectos'].every(k => listos.has(k));
  const lista = (elegido ? enDia(elegido) : todos.filter(r => r.desde <= ultimo && r.hasta >= primero))
    .sort((a, b) => a.desde.localeCompare(b.desde));
  caja.innerHTML = `
    <div class="ce-cab">
      <button type="button" data-mes="-1" aria-label="Mes anterior">‹</button>
      <strong>${mes.toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}</strong>
      <button type="button" data-mes="1" aria-label="Mes siguiente">›</button>
    </div>
    <div class="ce-grilla">${['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'].map(d => `<em>${d}</em>`).join('')}${celdas}</div>
    <div class="ce-leyenda"><span class="cotizada">Cotización sin confirmar</span><span class="ganada">Proyecto ganado</span>${enAgenda ? '' : '<span class="actual">Esta cotización</span>'}</div>
    <ul class="ce-lista">${cargando ? '<li>Cargando fechas…</li>' : lista.map(r => `<li class="${r.tipo}">${corta(r.desde)}${r.hasta !== r.desde ? ' – ' + corta(r.hasta) : ''} · ${enAgenda && r.leadId ? `<a href="crm.html?lead=${encodeURIComponent(r.leadId)}">${esc(r.nombre)}</a>` : esc(r.nombre)}</li>`).join('') || `<li>${elegido ? 'Día libre.' : 'Sin entregas este mes.'}</li>`}</ul>`;
}

/** Crea el calendario bajo las fechas de la cotización (o lo repinta si ya existe). */
export function mostrarCalendarioEntregas(leadId, destino) {
  leadActualId = leadId;
  if (caja) { pintar(); return; }
  const ancla = destino || document.querySelector('.cot-datos-documento');
  if (!ancla) return;
  enAgenda = !!destino;
  caja = document.createElement('div');
  caja.className = 'ce-caja';
  if (destino) destino.append(caja); else ancla.after(caja);
  caja.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-mes]');
    if (nav) { mes = new Date(mes.getFullYear(), mes.getMonth() + Number(nav.dataset.mes), 1); elegido = ''; pintar(); return; }
    const d = e.target.closest('[data-dia]');
    if (d) { elegido = elegido === d.dataset.dia ? '' : d.dataset.dia; pintar(); }
  });
  ['cotFechaEntregaInicio', 'cotFechaEntregaFin', 'cotDiasHabilesEntrega', 'cotValidaDesde'].forEach(id => {
    const el = document.getElementById(id);
    ['input', 'change'].forEach(t => el?.addEventListener(t, () => setTimeout(pintar)));
  });
  pintar();
  // Todo en vivo: cualquier cambio en un lead, cotización o proyecto repinta el calendario.
  const error = (err) => console.error('Calendario de entregas:', err);
  escucharLeads((x) => { leads = new Map(x.map(l => [l.id, l])); listos.add('leads'); pintar(); }, error);
  escucharCotizacionesVigentes((x) => { cotizaciones = x; listos.add('cotizaciones'); pintar(); }, error);
  escucharProyectos((x) => { proyectos = x; listos.add('proyectos'); pintar(); }, error);
  escucharEventos((x) => { eventos = x; pintar(); }, error);
}
