// Calendario de entregas dentro del editor de cotización.
// Amarillo: entrega estimada de cotizaciones enviadas (lead en «Propuesta enviada» o «Negociación»).
// Verde: instalaciones de proyectos ganados (fecha del proyecto y visitas de instalación de la Agenda).
// Borde negro: la cotización que se está editando.
import { listarLeads, escucharProyectos, escucharCotizacionesVigentes, escucharEventos, obtenerFechaInstalacionLead } from './firestore.js?v=20261216k';

const ENVIADAS = ['Propuesta enviada', 'Negociación'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const local = (s) => { const [a, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(a, m - 1, d); };
const aTexto = (v) => !v ? '' : typeof v === 'string' ? v.slice(0, 10) : (v.toDate ? v.toDate() : new Date(v)).toISOString().slice(0, 10);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const corta = (s) => local(s).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' });

let leadActualId = '';
let leads = new Map(), cotizaciones = [], proyectos = [], eventos = [];
// Fecha de instalación de cada proyecto con la misma regla que usa la ficha del CRM.
const fechasCrm = new Map();
async function actualizarFechasCrm() {
  await Promise.all(proyectos.map(async p => {
    const lead = leads.get(p.leadOrigenId) || [...leads.values()].find(l => l.proyectoVinculado === p.codigo);
    if (!lead) return;
    try { fechasCrm.set(p.codigo, await obtenerFechaInstalacionLead(lead)); } catch (err) { console.error(err); }
  }));
  pintar();
}
let mes = null, elegido = '', ultimoInicio = '';
let caja = null;

const campoInicio = () => document.getElementById('cotFechaEntregaInicio');
const campoFin = () => document.getElementById('cotFechaEntregaFin');

/** Todos los rangos a pintar: { tipo, desde, hasta, nombre }. */
function rangos() {
  const out = [];
  const vistos = new Set();
  const agregar = (tipo, a, b, nombre) => {
    let desde = a || b, hasta = b || a;
    if (!desde) return;
    if (desde > hasta) desde = hasta;
    const clave = [tipo, desde, hasta, nombre].join('|');
    if (!vistos.has(clave)) { vistos.add(clave); out.push({ tipo, desde, hasta, nombre }); }
  };
  cotizaciones.forEach(c => {
    const lead = leads.get(c.leadId);
    if (!lead || c.leadId === leadActualId) return;
    if (ENVIADAS.includes(lead.etapa)) agregar('cotizada', c.fechaEntregaInicio, c.fechaEntregaFin, lead.nombre);
    else if (lead.etapa === 'Ganado' && !lead.proyectoVinculado) agregar('ganada', c.fechaEntregaInicio, c.fechaEntregaFin, lead.nombre);
  });
  proyectos.forEach(p => {
    const crm = fechasCrm.get(p.codigo);
    const hayCrm = crm && (crm.inicio || crm.fin);
    agregar('ganada', hayCrm ? crm.inicio : aTexto(p.fechaEstimadaInicio), hayCrm ? crm.fin : aTexto(p.fechaEstimadaFin), `${p.codigo} · ${p.cliente || p.nombreCliente || leads.get(p.leadOrigenId)?.nombre || ''}`);
  });
  eventos.filter(e => e.tipo === 'instalacion' && e.estado !== 'cancelado')
    .forEach(e => agregar('ganada', aTexto(e.proximaFecha || e.fecha), '', e.titulo || e.proyectoCodigo || 'Instalación'));
  return out;
}

function pintar() {
  if (!caja) return;
  const inicio = campoInicio().value, fin = campoFin().value || inicio;
  // Al cambiar la fecha estimada, el calendario salta a ese mes.
  if (inicio !== ultimoInicio || !mes) { ultimoInicio = inicio; const d = inicio ? local(inicio) : new Date(); mes = new Date(d.getFullYear(), d.getMonth(), 1); elegido = ''; }
  const todos = rangos();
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
  const lista = (elegido ? enDia(elegido) : todos.filter(r => r.desde <= ultimo && r.hasta >= primero))
    .sort((a, b) => a.desde.localeCompare(b.desde));
  caja.innerHTML = `
    <div class="ce-cab">
      <button type="button" data-mes="-1" aria-label="Mes anterior">‹</button>
      <strong>${mes.toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}</strong>
      <button type="button" data-mes="1" aria-label="Mes siguiente">›</button>
    </div>
    <div class="ce-grilla">${['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'].map(d => `<em>${d}</em>`).join('')}${celdas}</div>
    <div class="ce-leyenda"><span class="cotizada">Cotización enviada</span><span class="ganada">Proyecto ganado</span><span class="actual">Esta cotización</span></div>
    <ul class="ce-lista">${lista.map(r => `<li class="${r.tipo}">${corta(r.desde)}${r.hasta !== r.desde ? ' – ' + corta(r.hasta) : ''} · ${esc(r.nombre)}</li>`).join('') || `<li>${elegido ? 'Día libre.' : 'Sin entregas este mes.'}</li>`}</ul>`;
}

/** Crea el calendario bajo las fechas de la cotización (o lo repinta si ya existe). */
export async function mostrarCalendarioEntregas(leadId) {
  leadActualId = leadId;
  if (caja) { pintar(); return; }
  const ancla = document.querySelector('.cot-datos-documento');
  if (!ancla) return;
  caja = document.createElement('div');
  caja.className = 'ce-caja';
  ancla.after(caja);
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
  try { leads = new Map((await listarLeads()).map(l => [l.id, l])); } catch (err) { console.error(err); }
  escucharCotizacionesVigentes((x) => { cotizaciones = x; pintar(); });
  escucharProyectos((x) => { proyectos = x; pintar(); actualizarFechasCrm(); });
  escucharEventos((x) => { eventos = x; pintar(); });
}
