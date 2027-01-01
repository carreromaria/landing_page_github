import { pintarRutas } from './rutas-cliente.js?v=3';
// ============================================================
// LINENCE — CRM
// Lógica del tablero de leads (crm.html)
// ============================================================
// Reutiliza la misma capa de autenticación (auth.js) y de datos
// (firestore.js) que ya usa el resto del panel interno. No duplica
// nada de eso: solo agrega lo específico del CRM.

import { observarSesionStaff, cerrarSesion } from './auth.js';
import {
  crearLead, escucharLeads, actualizarLead, agregarNotaLead,
  cambiarEtapaLead, marcarLeadGanado, marcarLeadPerdido, reabrirLead,
  listarUsuariosStaff, eliminarLead, crearProyectoConCodigoAutomatico,
  actualizarProyecto, contarProyectosPorRut, listarServiciosActivos,
  obtenerCotizacionVigentePorLead, asignarCodigosLeadFaltantes, listarCotizacionesPorLead,
  listarOpcionesVigentesPorLead, elegirOpcionPrincipal, siguienteLetraOpcion,
  escucharEventosAbiertos, fijarLead, guardarListasMaterialesLead, fechaISOaDateLocal,
  obtenerPlantillaMateriales, guardarPlantillaMateriales,
  compartirListaCompras, marcarItemCompartido, cerrarListaCompartida, escucharListasCompartidasLead,
  guardarEnlaceComprasLead, obtenerFechaInstalacionLead } from './firestore.js?v=20261216k';
import { generarToken } from './utils.js';
import { escucharProyectos } from './firestore.js?v=20261216k';
import { calcularPorcentaje } from './etapas.js';
import { activarNombreFijo } from './nombre-fijo.js?v=1';
import { REGIONES_COMUNAS, comunasDeRegion } from './regiones-comunas.js';
import { mejorarSelect } from './components/dropdown-linence.js';
import { crearNotasMateriales } from './notas-materiales.js?v=17';
import { poblarSelectTipoProyecto } from './tipos-proyecto.js';
import { TIPOS_ACTIVIDAD, estaAbierto, hoyStr, formatoFechaCorta } from './agenda-motor.js';

// ---------- Configuración del pipeline ----------

const ETAPAS = [
  "Nuevo contacto",
  "En conversación",
  "Propuesta enviada",
  "Negociación",
  "Ganado",
  "Perdido"
];

const CANALES = {
  REF: "LANDING PAGE-REF",
  SWR: "SHOWROOM-SWR",
  WSP: "WHATSAPP-WSP",
  INS: "INSTAGRAM-INS",
  FAC: "FACEBOOK-FAC",
  TIK: "TIKTOK-TIK"
};

const DIAS_ALERTA_SIN_CONTACTO = 3;

// ---------- Formato de teléfono chileno (+56 9 XXXXXXXX) ----------
// Se aplica también en Seguimiento (dashboard.js) para que ambos
// formularios guarden el teléfono siempre en el mismo formato.

function formatearTelefonoChile(valor) {
  const texto = String(valor || '').trim();
  let digitos = texto.replace(/\D/g, '');
  // Solo +56 es fijo: el 9 del celular lo escribe la persona (así no se pierde un número que empieza con 9)
  if (texto.startsWith('+56') || (digitos.length > 9 && digitos.startsWith('56'))) digitos = digitos.slice(2);
  digitos = digitos.slice(0, 9);
  return digitos ? `+56 ${digitos[0]}${digitos.length > 1 ? ' ' + digitos.slice(1) : ''}` : '';
}

function activarFormatoTelefono(inputEl) {
  inputEl.addEventListener('input', () => {
    inputEl.value = formatearTelefonoChile(inputEl.value);
  });
}

function telefonoValido(valor) {
  if (!valor) return true; // el campo es opcional
  return /^\+56 9 \d{8}$/.test(valor);
}

// ---------- Formato de presupuesto con separador de miles ----------

function formatearMilesInput(valor) {
  const limpio = (valor || '').replace(/\D/g, '');
  return limpio ? Number(limpio).toLocaleString('es-CL') : '';
}

function activarFormatoMiles(inputEl) {
  inputEl.addEventListener('input', () => {
    inputEl.value = formatearMilesInput(inputEl.value);
  });
}

['lTelefono', 'eTelefono'].forEach(id => activarFormatoTelefono(document.getElementById(id)));
// (antes acá también se activaba formato de miles para 'lPresupuesto'/'ePresupuesto';
// ese campo se quitó del formulario, ver nota en 'Presupuesto total' de la tarjeta)

// ---------- RUT (mismo algoritmo que dashboard.js, para que valide igual) ----------

function limpiarRut(valor) {
  return (valor || '').trim().toUpperCase().replace(/\./g, '').replace(/\s+/g, '');
}

function validarRut(rutLimpio) {
  if (!/^\d{7,8}-[\dK]$/.test(rutLimpio)) return false;
  const [numero, dv] = rutLimpio.split('-');
  let suma = 0;
  let multiplicador = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    suma += Number(numero[i]) * multiplicador;
    multiplicador = multiplicador === 7 ? 2 : multiplicador + 1;
  }
  const resto = 11 - (suma % 11);
  const dvEsperado = resto === 11 ? '0' : resto === 10 ? 'K' : String(resto);
  return dvEsperado === dv;
}

/** Inserta el guión automáticamente antes del dígito verificador mientras se escribe. */
function formatearRutInput(valor) {
  let limpio = (valor || '').replace(/[^0-9kK]/g, '').toUpperCase().slice(0, 9);
  if (limpio.length > 1) {
    return limpio.slice(0, -1) + '-' + limpio.slice(-1);
  }
  return limpio;
}

/** Solo para mostrar: "12345678-9" -> "12.345.678-9" */
function formatearRutParaMostrar(rut) {
  if (!rut || !rut.includes('-')) return rut || '—';
  const [numero, dv] = rut.split('-');
  return `${numero.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${dv}`;
}

function activarFormatoRut(inputEl) {
  inputEl.addEventListener('input', () => {
    const alFinal = inputEl.selectionStart === inputEl.value.length;
    inputEl.value = formatearRutInput(inputEl.value);
    if (alFinal) inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
  });
}

['lRut', 'eRut'].forEach(id => activarFormatoRut(document.getElementById(id)));

// ---------- Dirección estructurada (Región / Comuna / Calle / etc.) ----------

/** Dirección corta para la tarjeta del lead: "CUEVAS 559, DEPTO 12" (calle, número y depto/oficina/casa). */
function formatearDireccionCorta(d) {
  if (!d) return '—';
  const calleNumero = [d.calle, d.numero].map(x => String(x || '').trim()).filter(Boolean).join(' ');
  const partes = [calleNumero, String(d.depto || '').trim()].filter(Boolean);
  return partes.length ? partes.join(', ') : '—';
}

function poblarSelectRegion(prefijo) {
  const select = document.getElementById(prefijo + 'Region');
  if (!select) return;
  select.innerHTML = '<option value="">Selecciona…</option>' +
    REGIONES_COMUNAS.map(r => `<option value="${r.region}">${r.region}</option>`).join('');
}

function poblarSelectComuna(prefijo, regionSeleccionada, comunaAMarcar) {
  const select = document.getElementById(prefijo + 'Comuna');
  if (!select) return;
  const comunas = comunasDeRegion(regionSeleccionada);
  if (!regionSeleccionada || !comunas.length) {
    select.innerHTML = '<option value="">Primero selecciona una región…</option>';
    select.disabled = true;
    return;
  }
  select.innerHTML = '<option value="">Selecciona…</option>' +
    comunas.map(c => `<option value="${c}">${c}</option>`).join('');
  select.disabled = false;
  if (comunaAMarcar && comunas.includes(comunaAMarcar)) select.value = comunaAMarcar;
}

function leerDireccionDelFormulario(prefijo) {
  return {
    region: document.getElementById(prefijo + 'Region').value,
    comuna: document.getElementById(prefijo + 'Comuna').value,
    calle: document.getElementById(prefijo + 'Calle').value.trim().toUpperCase(),
    numero: document.getElementById(prefijo + 'Numero').value.trim(),
    depto: document.getElementById(prefijo + 'Depto').value.trim().toUpperCase(),
    sector: document.getElementById(prefijo + 'Sector').value.trim().toUpperCase(),
    indicaciones: document.getElementById(prefijo + 'Indicaciones').value.trim().toUpperCase()
  };
}

function escribirDireccionEnFormulario(prefijo, d) {
  const region = d?.region || '';
  document.getElementById(prefijo + 'Region').value = region;
  poblarSelectComuna(prefijo, region, d?.comuna || '');
  document.getElementById(prefijo + 'Calle').value = d?.calle || '';
  document.getElementById(prefijo + 'Numero').value = d?.numero || '';
  document.getElementById(prefijo + 'Depto').value = d?.depto || '';
  document.getElementById(prefijo + 'Sector').value = d?.sector || '';
  document.getElementById(prefijo + 'Indicaciones').value = d?.indicaciones || '';
}

['l', 'e'].forEach(prefijo => {
  poblarSelectRegion(prefijo);
  document.getElementById(prefijo + 'Region').addEventListener('change', (e) =>
    poblarSelectComuna(prefijo, e.target.value));
});

// ---------- Estado ----------

let STAFF_ACTUAL = null;
let usuariosStaff = [];
let leadsActuales = [];
let leadSeleccionadoId = null;

// Próxima actividad agendada de cada lead (visita, toma de medidas, reunión…): se muestra en su tarjeta.
let eventoProximoPorLead = new Map();
let dejarDeEscucharEventos = null;

function calcularProximoEventoPorLead(eventos) {
  const hoy = hoyStr();
  const mapa = new Map();
  (eventos || []).forEach(ev => {
    if (!ev.leadId || !ev.proximaFecha) return;
    if (ev.categoria && ev.categoria !== 'actividad') return;
    if (ev.estado === 'borrador' || !estaAbierto(ev.estado)) return;
    if (ev.proximaFecha < hoy) return;                       // solo lo que está por venir (o es hoy)
    const clave = `${ev.proximaFecha} ${ev.todoElDia ? '99:99' : (ev.horaInicio || '99:99')}`;
    const actual = mapa.get(ev.leadId);
    if (!actual || clave < actual.clave) mapa.set(ev.leadId, { ev, clave });
  });
  return new Map([...mapa].map(([id, v]) => [id, v.ev]));
}

function escucharEventosParaTarjetas() {
  dejarDeEscucharEventos?.();
  dejarDeEscucharEventos = escucharEventosAbiertos(
    (eventos) => { eventoProximoPorLead = calcularProximoEventoPorLead(eventos); programarKanban(); },
    () => { /* sin eventos la tarjeta simplemente no muestra la actividad */ }
  );
}

// Agenda del cliente: visita, toma de medidas y reunión de diseño se agendan aquí, antes de que exista el proyecto.
// El bloque lo dibuja el componente compartido (el mismo que usa Proyectos); las actividades quedan en la
// colección "eventos" con el id del lead y, si el lead ya tiene proyecto vinculado, se ven también allí.
// Se carga al usarse (import dinámico): si el archivo del componente no estuviera subido, el CRM funciona igual.
const configAgendaCliente = {
  id: 'agendaCliente',
  titulo: 'Agenda del cliente',
  // Antes de ganar el lead: solo los 3 botones de preventa. Con el lead ya Ganado: todos los botones de la agenda.
  tipos: (clave) => clave.ganado ? 'todos' : ['visita_cliente', 'toma_medidas', 'reunion_diseno'],
  conOtraActividad: (clave) => !!clave.ganado,
  estiloCrm: true,
  textoVacio: 'Aún no hay actividades agendadas para este cliente.',
  textoError: 'No se pudo leer la agenda de este cliente.',
  // Va entre los datos del cliente y la sección Cotización. Usa el contenedor de crm.html si existe;
  // si no, se ubica solo antes del título "Cotización" (así funciona aunque crm.html no se haya actualizado).
  insertar: (seccion) => {
    const contenedor = document.getElementById('agendaClienteContenedor');
    if (contenedor) { contenedor.appendChild(seccion); return; }
    const tituloCotizacion = document.querySelector('#vistaDetalleLead .crm-bitacora-titulo');
    if (!tituloCotizacion) return false;
    tituloCotizacion.parentNode.insertBefore(seccion, tituloCotizacion);
  },
  urlNueva: (clave, tipo) => `agenda.html?nuevo=1&lead=${encodeURIComponent(clave.leadId)}${tipo ? `&tipo=${tipo}` : ''}`,
  suscribir: (fs, clave, alDatos, alError) => fs.escucharEventosDeLead(clave.leadId, clave.proyectoCodigo, alDatos, alError)
};
const agendaCliente = {
  instancia: null,
  claveActual: null,
  mostrar(clave) {
    this.claveActual = clave;
    import('./agenda-actividades.js')
      .then(m => {
        this.instancia ||= m.crearAgendaActividades(configAgendaCliente);
        if (this.claveActual === clave) this.instancia.mostrar(clave);   // por si se cerró la ficha mientras cargaba
      })
      .catch(err => console.warn('Agenda del cliente no disponible:', err));
  },
  ocultar() {
    this.claveActual = null;
    this.instancia?.ocultar();
  }
};
let primeraCargaLeadsHecha = false;
let dejarDeEscucharLeads = null;

let serviciosCatalogo = []; // catálogo de servicios activo (código ↔ nombre)

// ---------- Referencias DOM ----------

const dashCargando = document.getElementById('dashCargando');
const dashLayout = document.getElementById('dashLayout');
const dashTopbarMobile = document.getElementById('dashTopbarMobile');
const staffNombreEl = document.getElementById('staffNombre');
const staffRolEl = document.getElementById('staffRol');

const vistaKanban = document.getElementById('vistaKanban');
const vistaDetalleLead = document.getElementById('vistaDetalleLead');
const crmKanban = document.getElementById('crmKanban');

const buscadorLead = document.getElementById('buscadorLead');
const filtroCanal = document.getElementById('filtroCanal');
const filtroVendedor = document.getElementById('filtroVendedor');

const toastContainer = document.getElementById('toastContainer');

// ---------- Dropdown estándar Linence ----------
// Mismo componente visual/de teclado que "Cambiar etapa". El <select>
// original de cada campo sigue existiendo (oculto) y sigue funcionando
// exactamente igual para el resto de este archivo: se puede seguir
// leyendo `.value`, asignándolo directo, o escuchando 'change'/'input'.

mejorarSelect('#filtroCanal', { ancho: 'auto' });
mejorarSelect('#filtroVendedor', { ancho: 'auto' });

['lRegion', 'lComuna', 'lCanal', 'lTipoCodigo', 'lVendedor', 'eRegion', 'eComuna', 'eCanal', 'eTipoCodigo', 'eVendedor']
  .forEach(id => mejorarSelect('#' + id));

// ---------- Guardia de sesión (mismo patrón que dashboard.html) ----------

observarSesionStaff((staff) => {
  if (!staff) {
    window.location.href = 'login.html';
    return;
  }
  STAFF_ACTUAL = staff;
  staffNombreEl.textContent = staff.nombre || '—';
  staffRolEl.textContent = staff.rol || '—';

  dashCargando.style.display = 'none';
  dashLayout.style.display = '';
  actualizarVisibilidadTopbar();

  inicializar();
});

function actualizarVisibilidadTopbar() {
  dashTopbarMobile.style.display = window.innerWidth <= 900 ? 'flex' : 'none';
}
window.addEventListener('resize', actualizarVisibilidadTopbar);

// ---------- Sidebar mobile ----------

const btnAbrirSidebar = document.getElementById('btnAbrirSidebar');
const btnCerrarSidebar = document.getElementById('btnCerrarSidebar');
const sidebarOverlay = document.getElementById('sidebarOverlay');
const dashSidebar = document.getElementById('dashSidebar');

function abrirSidebar() {
  dashSidebar.classList.add('abierto');
  sidebarOverlay.classList.add('visible');
}
function cerrarSidebar() {
  dashSidebar.classList.remove('abierto');
  sidebarOverlay.classList.remove('visible');
}
btnAbrirSidebar?.addEventListener('click', abrirSidebar);
btnCerrarSidebar?.addEventListener('click', cerrarSidebar);
sidebarOverlay?.addEventListener('click', cerrarSidebar);

document.getElementById('btnCerrarSesion').addEventListener('click', async () => {
  await cerrarSesion();
  window.location.href = 'login.html';
});

// ---------- Copiar al portapapeles ----------
// Los botones .btn-copiar viven junto a Presupuesto, Abono, Saldo, RUT,
// Teléfono y Correo en la tarjeta resumen del lead. Cada uno trae
// data-copiar="<id del elemento con el valor>".

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.btn-copiar');
  if (!btn) return;

  const destino = document.getElementById(btn.dataset.copiar);
  const texto = destino?.textContent?.trim();
  if (!texto || texto === '—') return;

  try {
    await navigator.clipboard.writeText(texto);
    mostrarToast('Copiado al portapapeles.');
    btn.classList.add('copiado');
    setTimeout(() => btn.classList.remove('copiado'), 1200);
  } catch (err) {
    console.error(err);
    mostrarToast('No se pudo copiar. Selecciona el texto manualmente.', 'error');
  }
});

// ---------- Toast simple ----------

// Estilos en línea a propósito: así el toast nunca depende de que
// dashboard.css no tenga ya una regla .toast con su propia animación
// (que es justo lo que estaba pasando antes).
toastContainer.style.cssText = `
  position:fixed; top:24px; right:24px; z-index:999999;
  display:flex; flex-direction:column; gap:8px; pointer-events:none;
`;

function mostrarToast(mensaje, tipo = 'ok') {
  const el = document.createElement('div');
  el.textContent = mensaje;
  el.style.cssText = `
    background:${tipo === 'error' ? '#c14b32' : '#141213'};
    color:#faf7f2;
    font-family:'Poppins', sans-serif;
    font-size:13.5px;
    padding:12px 18px;
    border-radius:8px;
    box-shadow:0 10px 26px rgba(20,18,19,0.28);
    border-left:3px solid #d6a52c;
    opacity:1;
    transform:translateY(0);
    transition:opacity .25s ease, transform .25s ease;
    pointer-events:auto;
  `;
  toastContainer.appendChild(el);

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-6px)';
    setTimeout(() => el.remove(), 300);
  }, 7000);
}

// ---------- Inicialización ----------

async function inicializar() {
  try {
    usuariosStaff = await listarUsuariosStaff();
    poblarSelectsVendedor();
  } catch (err) {
    console.error('Error cargando staff:', err);
  }

  try {
    serviciosCatalogo = await listarServiciosActivos();
  } catch (err) {
    console.error('Error cargando catálogo de servicios:', err);
    mostrarToast('No se pudo cargar el catálogo de servicios.', 'error');
  }

  escucharEventosParaTarjetas();
  escucharAvanceProyectos();
  dejarDeEscucharLeads = escucharLeads(
    (leads) => {
      leadsActuales = leads;
      programarKanban();
      if (!primeraCargaLeadsHecha) {
        primeraCargaLeadsHecha = true;
        // Los leads antiguos reciben su número L-XXXXX la primera vez (por orden de creación)
        asignarCodigosLeadFaltantes(leads).catch(err => console.error('No pudimos numerar los leads:', err));
        abrirLeadDesdeUrl();
      }
    },
    () => mostrarToast('No se pudieron cargar los leads.', 'error')
  );
}

function poblarSelectsVendedor() {
  const opciones = usuariosStaff
    .map(u => `<option value="${u.uid}">${escapeHtml(u.nombre || u.uid)}</option>`)
    .join('');
  filtroVendedor.insertAdjacentHTML('beforeend', opciones);
  document.getElementById('lVendedor').insertAdjacentHTML('beforeend', opciones);
  document.getElementById('eVendedor').insertAdjacentHTML('beforeend', opciones);
}

function nombreVendedor(uid) {
  if (!uid) return '—';
  const u = usuariosStaff.find(u => u.uid === uid);
  return u ? (u.nombre || uid) : '—';
}

// ---------- Utilidades ----------

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function formatearPresupuesto(valor) {
  if (!valor && valor !== 0) return '—';
  return '$' + Number(valor).toLocaleString('es-CL');
}

function diasSinContacto(lead) {
  const fecha = lead.fechaUltimoContacto?.toDate?.() || lead.creadoEn?.toDate?.();
  if (!fecha) return null;
  const ms = Date.now() - fecha.getTime();
  return Math.floor(ms / (1000 * 60 * 60 * 24));
}

// ---------- Filtros ----------

function leadsFiltrados() {
  const texto = buscadorLead.value.trim().toLowerCase();
  const canal = filtroCanal.value;
  const vendedor = filtroVendedor.value;

  return leadsActuales.filter(lead => {
    if (canal && lead.canalOrigen !== canal) return false;
    if (vendedor && lead.vendedorAsignado !== vendedor) return false;
    if (texto) {
      const enNombre = (lead.nombre || '').toLowerCase().includes(texto);
      const enTelefono = (lead.telefono || '').toLowerCase().includes(texto);
      const enCodigo = (lead.codigoLead || '').toLowerCase().includes(texto);
      if (!enNombre && !enTelefono && !enCodigo) return false;
    }
    return true;
  });
}

[buscadorLead, filtroCanal, filtroVendedor].forEach(el => {
  el.addEventListener('input', renderKanban);
});

// ---------- Render del tablero ----------

// «Ganado» se muestra en dos columnas según el avance del proyecto vinculado.
// Es solo visual: la etapa guardada del lead sigue siendo «Ganado».
let proyectosTerminados = new Set();
function escucharAvanceProyectos() {
  escucharProyectos((proyectos) => {
    proyectosTerminados = new Set(proyectos
      .filter(p => calcularPorcentaje(p.etapaActualIndex, p.estadoEtapaActual) === 100)
      .map(p => p.codigo));
    programarKanban();
  });
}

const esTerminado = (lead) => proyectosTerminados.has(lead.proyectoVinculado);

const COLUMNAS = ETAPAS.flatMap(etapa => etapa === 'Ganado'
  ? [{ titulo: 'En proceso', incluye: l => l.etapa === etapa && !esTerminado(l) },
     { titulo: 'Terminado', incluye: l => l.etapa === etapa && esTerminado(l) }]
  : [{ titulo: etapa, incluye: l => l.etapa === etapa }]);

// Clientes, proyectos y agenda llegan casi juntos: el tablero se redibuja una sola vez.
let kanbanPendiente = null;
function programarKanban() {
  clearTimeout(kanbanPendiente);
  kanbanPendiente = setTimeout(renderKanban, 120);
}

function renderKanban() {
  const leads = leadsFiltrados();

  crmKanban.innerHTML = COLUMNAS.map(({ titulo, incluye }) => {
    // Las tarjetas fijadas van primero (la última fijada, arriba); el resto conserva su orden
    const leadsEtapa = leads.filter(incluye).sort((a, b) => {
      if (!!a.fijado !== !!b.fijado) return a.fijado ? -1 : 1;
      if (a.fijado && b.fijado) return (b.fijadoEn?.toMillis?.() || 0) - (a.fijadoEn?.toMillis?.() || 0);
      return 0;
    });
    const tarjetas = leadsEtapa.length
      ? leadsEtapa.map(tarjetaHtml).join('')
      : `<p class="crm-vacio-columna">Sin leads aquí.</p>`;

    return `
      <div class="crm-columna">
        <div class="crm-columna-titulo">
          <span>${titulo}</span>
          <span class="crm-columna-contador">· ${leadsEtapa.length}</span>
        </div>
        ${tarjetas}
      </div>
    `;
  }).join('');

  crmKanban.querySelectorAll('[data-lead-id]').forEach(card => {
    card.addEventListener('click', () => abrirDetalleLead(card.dataset.leadId));
  });
  crmKanban.querySelectorAll('.crm-card-pin').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation(); // fijar no debe abrir la ficha
      const id = btn.closest('[data-lead-id]').dataset.leadId;
      const lead = leadsActuales.find(l => l.id === id);
      if (!lead) return;
      btn.disabled = true;
      try {
        await fijarLead(id, !lead.fijado);
      } catch (err) {
        console.error(err);
        btn.disabled = false;
        mostrarToast('No se pudo fijar la tarjeta. Intenta de nuevo.', 'error');
      }
    });
    btn.addEventListener('keydown', (e) => e.stopPropagation());
  });
}

function tarjetaHtml(lead) {
  const dias = diasSinContacto(lead);
  const esCierre = lead.etapa === 'Ganado' || lead.etapa === 'Perdido';
  const claseCierre = lead.etapa === 'Ganado' ? (esTerminado(lead) ? 'es-ganado' : 'es-ganado es-en-proceso') : lead.etapa === 'Perdido' ? 'es-perdido' : '';
  const alertaClase = (!esCierre && dias !== null && dias >= DIAS_ALERTA_SIN_CONTACTO) ? 'alerta' : '';

  let tiempoTexto = '—';
  if (lead.etapa === 'Ganado' && lead.proyectoVinculado) {
    tiempoTexto = `${escapeHtml(lead.proyectoVinculado)} vinculado`;
  } else if (dias !== null) {
    tiempoTexto = dias === 0 ? 'hoy' : `hace ${dias} día${dias === 1 ? '' : 's'}`;
  }

  // Ubicación del proyecto (comuna; si no hay, la región) y próxima actividad agendada
  const dir = lead.direccion || {};
  const ubicacion = dir.comuna || dir.region || '';
  const evento = eventoProximoPorLead.get(lead.id);
  let eventoHtml = '';
  if (evento) {
    const tipo = TIPOS_ACTIVIDAD[evento.tipo] || { nombre: evento.titulo || 'Actividad', icono: '📋' };
    const hora = evento.horaInicio && !evento.todoElDia ? ` ${evento.horaInicio}` : '';
    eventoHtml = `<div class="crm-card-evento" title="${escapeHtml(evento.titulo || tipo.nombre)}">${tipo.icono} ${escapeHtml(tipo.nombre)} · ${escapeHtml(formatoFechaCorta(evento.proximaFecha))}${escapeHtml(hora)}</div>`;
  }

  return `
    <div class="crm-card ${claseCierre} ${lead.fijado ? 'es-fijada' : ''}" data-lead-id="${lead.id}" tabindex="0">
      <button type="button" class="crm-card-pin ${lead.fijado ? 'activo' : ''}" aria-pressed="${lead.fijado ? 'true' : 'false'}" title="${lead.fijado ? 'Quitar de fijadas' : 'Fijar arriba'}" aria-label="${lead.fijado ? 'Quitar tarjeta fijada' : 'Fijar tarjeta arriba'}">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="${lead.fijado ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/></svg>
      </button>
      ${lead.codigoLead ? `<div class="crm-card-codigo">${escapeHtml(lead.codigoLead)}</div>` : ''}
      <div class="crm-card-nombre">${escapeHtml(lead.nombre)}</div>
      <div class="crm-card-meta">${escapeHtml(lead.tipoProyecto || '—')}${ubicacion ? `<span class="crm-card-ubicacion">${escapeHtml(ubicacion)}</span>` : ''}</div>
      ${eventoHtml}
      <div class="crm-card-tiempo ${alertaClase}">${tiempoTexto}</div>
    </div>
  `;
}

// ---------- Enlace directo a una tarjeta ----------
// crm.html?lead=<id del lead>  (también acepta el número, ej. ?lead=L-00004)
// lo usan Proyectos, Documentación y Cotizaciones para viajar a la ficha exacta del cliente.

function abrirLeadDesdeUrl() {
  const parametro = new URLSearchParams(window.location.search).get('lead');
  if (!parametro) return;
  const buscado = parametro.trim().toLowerCase();
  const lead = leadsActuales.find(l => l.id === parametro || (l.codigoLead || '').toLowerCase() === buscado);
  if (lead) {
    abrirDetalleLead(lead.id);
  } else {
    mostrarToast('No encontramos esa tarjeta en el CRM.', 'error');
  }
  // Se limpia la URL para que al recargar no vuelva a abrirse sola
  history.replaceState(null, '', window.location.pathname);
}

// ---------- Nombre fijo al hacer scroll (ficha del lead) ----------
activarNombreFijo({
  vista: document.getElementById('vistaDetalleLead'),
  titulo: document.getElementById('detalleNombre'),
  codigo: document.getElementById('detalleCodigoLead')
});

// ---------- Plegar "Datos del cliente" (solo teléfono; el botón no se ve en pantallas grandes) ----------

const tarjetaDetalle = document.querySelector('.crm-detalle-card');
const btnPlegarDatos = document.getElementById('btnPlegarDatos');

function aplicarPlegadoDatos(plegado) {
  tarjetaDetalle.classList.toggle('colapsada', plegado);
  btnPlegarDatos.setAttribute('aria-expanded', String(!plegado));
}


btnPlegarDatos.addEventListener('click', () => {
  const plegado = !tarjetaDetalle.classList.contains('colapsada');
  aplicarPlegadoDatos(plegado);
});

// ---------- Notas y materiales (solo leads Ganados) ----------
const notasMateriales = crearNotasMateriales({
  contenedor: document.getElementById('notasMaterialesContenedor'),
  guardar: guardarListasMaterialesLead,
  obtenerPredeterminado: obtenerPlantillaMateriales,
  guardarPredeterminado: guardarPlantillaMateriales,
  compartirLista: compartirListaCompras,
  marcarCompartido: marcarItemCompartido,
  cerrarCompartida: cerrarListaCompartida,
  escucharCompartidas: escucharListasCompartidasLead,
  guardarEnlaceTodas: guardarEnlaceComprasLead,
  guardarEnlaceTodo: (id, token) => actualizarLead(id, { compartidaTodoToken: token }),
  avisar: (mensaje, tipo) => mostrarToast(mensaje, tipo)
});

// ---------- Vista de detalle ----------

function abrirDetalleLead(id, { refresco = false } = {}) {
  const lead = leadsActuales.find(l => l.id === id);
  if (!lead) return;

  leadSeleccionadoId = id;

  // En el teléfono la ficha abre con "Datos del cliente" y "Notas y materiales" cerrados
  if (!refresco) {
    aplicarPlegadoDatos(true);
    notasMateriales.plegar();
  }

  document.getElementById('detalleEtapaBadge').textContent = lead.etapa;
  const codigoLeadEl = document.getElementById('detalleCodigoLead');
  codigoLeadEl.textContent = lead.codigoLead || '';
  codigoLeadEl.style.display = lead.codigoLead ? '' : 'none';
  document.getElementById('detalleNombre').textContent = lead.nombre;
  document.getElementById('detalleMetaProyecto').textContent =
    `${lead.tipoProyecto || '—'} · ${CANALES[lead.canalOrigen] || lead.canalOrigen || '—'}`;
  document.getElementById('detalleFechaInstalacion').textContent = '—'; // se llena en cargarFechaInstalacion()
  document.getElementById('detallePresupuesto').textContent = '—'; // se llena con el Total de la cotización, ver cargarResumenCotizacion()
  document.getElementById('detalleSaldo').textContent = '—';
  document.getElementById('detalleRut').textContent = formatearRutParaMostrar(lead.rut);
  document.getElementById('detalleVendedor').textContent = nombreVendedor(lead.vendedorAsignado);
  document.getElementById('detalleTelefono').textContent = lead.telefono || '—';
  document.getElementById('detalleEmail').textContent = lead.email || '—';
  document.getElementById('detalleDireccion').textContent = formatearDireccionCorta(lead.direccion);
  document.getElementById('detalleFechaCreacion').textContent = formatearFechaHora(lead.creadoEn);
  document.getElementById('detalleFechaEtapa').textContent = formatearFechaHora(lead.etapaActualizadaEn || lead.creadoEn);

  pintarRutas(document.getElementById('rutasCliente'), {
    actual: 'crm', codigo: lead.proyectoVinculado, leadId: lead.id, rut: lead.rut
  });

  const selectEtapaWrap = document.querySelector('.crm-select-etapa-wrap');
  const esCierre = lead.etapa === 'Ganado' || lead.etapa === 'Perdido';
  selectEtapaWrap.style.display = esCierre ? 'none' : '';
  marcarEtapaSeleccionada(esCierre ? 'Nuevo contacto' : lead.etapa);

  document.getElementById('accionesCierre').style.display = esCierre ? 'none' : '';

  // Lead perdido: se ofrece reabrirlo y se muestra por qué se perdió
  const esPerdido = lead.etapa === 'Perdido';
  document.getElementById('wrapReabrir').style.display = esPerdido ? '' : 'none';
  const avisoPerdido = document.getElementById('avisoPerdido');
  if (esPerdido) {
    const fechaPerdido = lead.fechaGanadoOPerdido ? formatearFechaHora(lead.fechaGanadoOPerdido) : '';
    avisoPerdido.innerHTML = `
      <strong>Lead perdido${fechaPerdido && fechaPerdido !== '—' ? ' · ' + escapeHtml(fechaPerdido) : ''}</strong>
      ${lead.motivoPerdida ? `<span>Motivo: ${escapeHtml(lead.motivoPerdida)}</span>` : ''}
      <span>Si el cliente cambió de decisión, usa “Reabrir lead” para devolverlo al tablero.</span>`;
    avisoPerdido.style.display = '';
  } else {
    avisoPerdido.style.display = 'none';
    avisoPerdido.innerHTML = '';
  }

  const zonaEliminar = document.getElementById('zonaEliminarLead');
  zonaEliminar.style.display = (STAFF_ACTUAL?.rol === 'admin') ? '' : 'none';
  document.getElementById('nombreConfirmacionLead').textContent = lead.nombre;
  document.getElementById('pasoUnoEliminarLead').style.display = '';
  document.getElementById('pasoDosEliminarLead').style.display = 'none';
  document.getElementById('inputConfirmacionNombreLead').value = '';
  document.getElementById('eliminarLeadError').textContent = '';
  document.getElementById('eliminarLeadError').classList.remove('visible');
  document.getElementById('btnConfirmarEliminacionLead').disabled = true;

  renderNotas(lead.notas || []);
  cargarFechaInstalacion(lead);
  cargarResumenCotizacion(lead);

  vistaKanban.style.display = 'none';
  vistaDetalleLead.style.display = '';
  vistaDetalleLead.scrollIntoView({ behavior: 'smooth', block: 'start' });
  agendaCliente.mostrar({ leadId: id, proyectoCodigo: lead.proyectoVinculado || null, ganado: lead.etapa === 'Ganado' });
  notasMateriales.mostrar(lead);
}

function renderNotas(notas) {
  const lista = document.getElementById('listaNotas');
  const vacio = document.getElementById('notasVacio');

  if (!notas.length) {
    lista.innerHTML = '';
    vacio.style.display = '';
    return;
  }
  vacio.style.display = 'none';

  const ordenadas = [...notas].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
  lista.innerHTML = ordenadas.map(n => `
    <div class="crm-nota">
      <div class="crm-nota-texto">${escapeHtml(n.texto)}</div>
      <div class="crm-nota-meta">${escapeHtml(n.autor || '—')} · ${formatearFechaNota(n.fecha)}</div>
    </div>
  `).join('');
}

function formatearFechaNota(iso) {
  try {
    return new Date(iso).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/** Formatea un Timestamp de Firestore como fecha+hora legible (es-CL). */
function formatearFechaHora(timestamp) {
  const fecha = timestamp?.toDate?.();
  if (!fecha) return '—';
  return fecha.toLocaleDateString('es-CL', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

document.getElementById('btnVolverKanban').addEventListener('click', () => {
  leadSeleccionadoId = null;
  vistaDetalleLead.style.display = 'none';
  agendaCliente.ocultar();
  notasMateriales.ocultar();
  vistaKanban.style.display = '';
});

// ---------- Cotización ----------
// La cotización ya NO vive dentro del lead: vive en su propia
// colección "cotizaciones", vinculada por leadId. Acá solo se
// muestra un resumen de la cotización vigente (si existe) y se
// navega al módulo Cotizaciones para crear/editar. Si el lead tiene
// varias opciones (A, B, C… — ej. cubierta de cuarzo vs. postformado),
// se muestra una fila por opción.

const cotizacionResumenVacio = document.getElementById('cotizacionResumenVacio');
const cotizacionResumenExistente = document.getElementById('cotizacionResumenExistente');
const btnIrACotizacionNueva = document.getElementById('btnIrACotizacionNueva');
const cotizacionListaOpciones = document.getElementById('cotizacionListaOpciones');
const btnNuevaOpcionCotizacion = document.getElementById('btnNuevaOpcionCotizacion');

// ---------- Fecha de instalación (arriba del resumen) ----------

const MESES_FICHA = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** '2027-01-07' + '2027-01-10' → '7 al 10 de enero de 2027' (un solo día: '7 de enero de 2027'). */
function formatearRangoInstalacion(inicio, fin) {
  if (!inicio && !fin) return '—';
  const a = new Date((inicio || fin) + 'T00:00:00');
  const b = new Date((fin || inicio) + 'T00:00:00');
  if (isNaN(a) || isNaN(b)) return '—';
  const largo = d => `${d.getDate()} de ${MESES_FICHA[d.getMonth()]} de ${d.getFullYear()}`;
  if (a.getTime() === b.getTime()) return largo(a);
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) {
    return `${a.getDate()} al ${b.getDate()} de ${MESES_FICHA[b.getMonth()]} de ${b.getFullYear()}`;
  }
  if (a.getFullYear() === b.getFullYear()) {
    return `${a.getDate()} de ${MESES_FICHA[a.getMonth()]} al ${b.getDate()} de ${MESES_FICHA[b.getMonth()]} de ${b.getFullYear()}`;
  }
  return `${largo(a)} al ${largo(b)}`;
}

let leadFechaInstalacionId = null;

async function cargarFechaInstalacion(lead) {
  const el = document.getElementById('detalleFechaInstalacion');
  leadFechaInstalacionId = lead.id;
  try {
    const { inicio, fin } = await obtenerFechaInstalacionLead(lead);
    if (leadFechaInstalacionId !== lead.id) return; // mientras tanto se abrió otro lead
    el.textContent = formatearRangoInstalacion(inicio, fin);
  } catch (err) {
    console.error('No pudimos cargar la fecha de instalación:', err);
  }
}

async function cargarResumenCotizacion(lead) {
  cotizacionResumenVacio.style.display = 'none';
  cotizacionResumenExistente.style.display = 'none';
  cotizacionListaOpciones.innerHTML = '';
  document.getElementById('detalleAbono').textContent = '—';
  document.getElementById('detallePresupuesto').textContent = '—';
  document.getElementById('detalleSaldo').textContent = '—';

  const enlaceBase = `cotizaciones.html?leadId=${encodeURIComponent(lead.id)}`;
  btnIrACotizacionNueva.href = enlaceBase;

  try {
    const opciones = await listarOpcionesVigentesPorLead(lead.id);

    if (opciones.length === 0) {
      cotizacionResumenVacio.style.display = '';
      return;
    }

    // Presupuesto total, Abono y Saldo salen de la opción principal:
    // la aprobada, o la más reciente si ninguna está aprobada.
    const principal = elegirOpcionPrincipal(opciones);
    // Si hay pagos anotados (registro de cuenta + abono recibido), mandan sobre el % planificado.
    const pagado = Number(principal.registroCta || 0) + Number(principal.abonoRecibido || 0);
    const pctPagado = Number(principal.totalConIva) ? Math.round(pagado / Number(principal.totalConIva) * 100) : 0;
    document.getElementById('detalleAbono').textContent =
      `$${(pagado || principal.abono || 0).toLocaleString('es-CL')} (${pagado ? pctPagado : principal.porcentajeAbono || 0}%)`;
    document.getElementById('detallePresupuesto').textContent = formatearPresupuesto(principal.totalConIva);

    // Saldo = lo que queda por pagar (total − abono) y su porcentaje (100% − % de abono).
    // Se recalcula solo si cambia el abono de la cotización.
    if (principal.totalConIva || principal.totalConIva === 0) {
      const saldo = Math.max(0, Number(principal.totalConIva) - (pagado || Number(principal.abono || 0)));
      const pctSaldo = Math.min(100, Math.max(0, Math.round((100 - (pagado ? pctPagado : Number(principal.porcentajeAbono || 0))) * 100) / 100));
      document.getElementById('detalleSaldo').textContent =
        `$${saldo.toLocaleString('es-CL')} (${pctSaldo.toLocaleString('es-CL')}%)`;
    }

    const variasOpciones = opciones.length > 1;
    cotizacionListaOpciones.innerHTML = opciones.map(o => {
      const mostrarOpcion = variasOpciones || !!o.descripcionOpcion;
      const lineaOpcion = mostrarOpcion
        ? `<span class="crm-cotizacion-opcion">Opción ${escapeHtml(o.opcion)}${o.descripcionOpcion ? ' · ' + escapeHtml(o.descripcionOpcion) : ''}${o.aprobada ? ' <span class="crm-cotizacion-aprobada">✓ Aprobada</span>' : ''}</span>`
        : '';
      return `
        <div class="crm-cotizacion-card">
          <div class="crm-cotizacion-card-header">
            <div class="crm-cotizacion-info">
              <span class="crm-cotizacion-folio">${escapeHtml(o.numero)} (v${o.version})</span>
              ${lineaOpcion}
              <span class="crm-cotizacion-monto">${formatearPresupuesto(o.totalConIva)}</span>
            </div>
            <a href="${enlaceBase}&opcion=${encodeURIComponent(o.opcion)}" class="btn-secundario crm-cotizacion-ver">Ver / editar</a>
          </div>
        </div>`;
    }).join('');

    btnNuevaOpcionCotizacion.href = `${enlaceBase}&opcion=${encodeURIComponent(siguienteLetraOpcion(opciones))}`;
    cotizacionResumenExistente.style.display = '';
  } catch (err) {
    console.error('Error cargando cotización del lead:', err);
    cotizacionResumenVacio.style.display = '';
  }
}

// ---------- Dropdown propio: cambiar etapa ----------

const dropdownEtapa = document.getElementById('dropdownEtapa');
const dropdownEtapaTrigger = document.getElementById('dropdownEtapaTrigger');
const dropdownEtapaLista = document.getElementById('dropdownEtapaLista');
const dropdownEtapaValor = document.getElementById('dropdownEtapaValor');

function marcarEtapaSeleccionada(etapa) {
  dropdownEtapaLista.querySelectorAll('li').forEach(li => {
    li.classList.toggle('seleccionado', li.dataset.valor === etapa);
  });
}

function abrirDropdownEtapa() {
  dropdownEtapaLista.hidden = false;
  dropdownEtapa.classList.add('abierto');
  dropdownEtapaTrigger.setAttribute('aria-expanded', 'true');
}
function cerrarDropdownEtapa() {
  dropdownEtapaLista.hidden = true;
  dropdownEtapa.classList.remove('abierto');
  dropdownEtapaTrigger.setAttribute('aria-expanded', 'false');
}

dropdownEtapaTrigger.addEventListener('click', () => {
  dropdownEtapaLista.hidden ? abrirDropdownEtapa() : cerrarDropdownEtapa();
});

document.addEventListener('click', (e) => {
  if (!dropdownEtapa.contains(e.target)) cerrarDropdownEtapa();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') cerrarDropdownEtapa();
});

dropdownEtapaLista.addEventListener('click', async (e) => {
  const li = e.target.closest('li[data-valor]');
  if (!li || !leadSeleccionadoId) return;

  const nuevaEtapa = li.dataset.valor;
  cerrarDropdownEtapa();
  marcarEtapaSeleccionada(nuevaEtapa);
  document.getElementById('detalleEtapaBadge').textContent = nuevaEtapa;

  try {
    await cambiarEtapaLead(leadSeleccionadoId, nuevaEtapa);
    mostrarToast(`Etapa actualizada a "${nuevaEtapa}".`);
  } catch (err) {
    console.error(err);
    mostrarToast('No se pudo cambiar la etapa.', 'error');
  }
});

document.getElementById('btnAgregarNota').addEventListener('click', async () => {
  const input = document.getElementById('inputNuevaNota');
  const texto = input.value.trim();
  if (!texto || !leadSeleccionadoId) return;

  try {
    await agregarNotaLead(leadSeleccionadoId, { texto, autor: STAFF_ACTUAL.nombre || '' });
    input.value = '';
    mostrarToast('Nota agregada.');
  } catch (err) {
    console.error(err);
    mostrarToast('No se pudo agregar la nota.', 'error');
  }
});

// ---------- Textos de entrada siempre en MAYÚSCULA ----------
// Para que tarjetas, fichas y PDF queden uniformes. Se convierte mientras
// se escribe (conservando la posición del cursor) y de nuevo al guardar.
// Email, teléfono, RUT y las notas de bitácora se dejan tal cual.
function activarMayusculas(ids) {
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
      const inicio = el.selectionStart;
      const fin = el.selectionEnd;
      const mayus = el.value.toLocaleUpperCase('es-CL');
      if (mayus !== el.value) {
        el.value = mayus;
        try { el.setSelectionRange(inicio, fin); } catch (_) { /* inputs sin selección */ }
      }
    });
  });
}
activarMayusculas([
  'lNombre', 'lTipoProyecto', 'lCalle', 'lDepto', 'lSector', 'lIndicaciones',
  'eNombre', 'eTipoProyecto', 'eCalle', 'eDepto', 'eSector', 'eIndicaciones'
]);

// ---------- Modal: nuevo lead ----------

const modalNuevoLead = document.getElementById('modalNuevoLead');
const formNuevoLead = document.getElementById('formNuevoLead');

document.getElementById('btnNuevoLead').addEventListener('click', () => {
  formNuevoLead.reset();
  poblarSelectTipoProyecto(document.getElementById('lTipoCodigo'));
  duplicadoAvisado = false;
  document.getElementById('modalLeadError').textContent = '';
  document.getElementById('modalLeadError').classList.remove('visible');
  modalNuevoLead.classList.add('visible');
});
document.getElementById('btnCancelarNuevoLead').addEventListener('click', () => {
  modalNuevoLead.classList.remove('visible');
});

// ---------- Aviso de lead duplicado ----------
// Un mismo cliente puede tener varios proyectos, así que NO se bloquea: se avisa
// y se pide confirmar volviendo a presionar "Crear lead".
let duplicadoAvisado = false;

const soloDigitos = (valor) => String(valor || '').replace(/\D/g, '');

function buscarLeadsDuplicados(datos) {
  const telefono = soloDigitos(datos.telefono).slice(-8); // sin el +56 9
  return leadsActuales.filter(l => {
    const mismoRut = datos.rut && l.rut && limpiarRut(l.rut) === datos.rut;
    const mismoTelefono = telefono.length === 8 && soloDigitos(l.telefono).slice(-8) === telefono;
    return mismoRut || mismoTelefono;
  });
}

['lRut', 'lTelefono'].forEach(id => {
  document.getElementById(id).addEventListener('input', () => { duplicadoAvisado = false; });
});

formNuevoLead.addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById('modalLeadError');
  errorEl.textContent = '';
  errorEl.classList.remove('visible');

  const datos = {
    nombre: document.getElementById('lNombre').value.trim().toLocaleUpperCase('es-CL'),
    telefono: document.getElementById('lTelefono').value.trim(),
    email: document.getElementById('lEmail').value.trim(),
    rut: limpiarRut(document.getElementById('lRut').value),
    direccion: leerDireccionDelFormulario('l'),
    canalOrigen: document.getElementById('lCanal').value,
    tipoProyecto: document.getElementById('lTipoProyecto').value.trim().toLocaleUpperCase('es-CL'),
    tipoProyectoCodigo: document.getElementById('lTipoCodigo').value,
    vendedorAsignado: document.getElementById('lVendedor').value || null,
    notaInicial: document.getElementById('lNotaInicial').value.trim(),
    creadoPorNombre: STAFF_ACTUAL?.nombre || ''
  };

  if (!datos.nombre || !datos.canalOrigen || !datos.tipoProyecto || !datos.tipoProyectoCodigo) {
    errorEl.textContent = 'Completa nombre, canal de origen, tipo de mueble (código) y tipo de proyecto.';
    errorEl.classList.add('visible');
    return;
  }

  if (datos.rut && !validarRut(datos.rut)) {
    errorEl.textContent = 'El RUT ingresado no es válido. Revisa el formato (ej. 12.345.678-9).';
    errorEl.classList.add('visible');
    return;
  }

  if (datos.numCotizacion && datos.numCotizacion.length !== 5) {
    errorEl.textContent = 'El N° de cotización debe tener exactamente 5 dígitos.';
    errorEl.classList.add('visible');
    return;
  }

  if (!telefonoValido(datos.telefono)) {
    errorEl.textContent = 'El teléfono debe tener el formato +56 9 XXXXXXXX (9 dígitos después del +56, comenzando con 9).';
    errorEl.classList.add('visible');
    return;
  }

  const duplicados = buscarLeadsDuplicados(datos);
  if (duplicados.length && !duplicadoAvisado) {
    duplicadoAvisado = true;
    const detalle = duplicados.slice(0, 3)
      .map(l => `${l.codigoLead ? l.codigoLead + ' · ' : ''}${l.nombre} (${l.etapa})`)
      .join(' — ');
    errorEl.textContent = `Ya existe${duplicados.length > 1 ? 'n' : ''} ${duplicados.length} lead${duplicados.length > 1 ? 's' : ''} con el mismo RUT o teléfono: ${detalle}. Si es otro proyecto del mismo cliente, vuelve a presionar "Crear lead" para continuar.`;
    errorEl.classList.add('visible');
    return;
  }

  try {
    await crearLead(datos, STAFF_ACTUAL.uid);
    modalNuevoLead.classList.remove('visible');
    mostrarToast('Lead creado.');
  } catch (err) {
    console.error(err);
    errorEl.textContent = 'No se pudo crear el lead. Intenta de nuevo.';
    errorEl.classList.add('visible');
  }
});

// ---------- Modal: editar datos del lead ----------

const modalEditarLead = document.getElementById('modalEditarLead');
const formEditarLead = document.getElementById('formEditarLead');

document.getElementById('btnEditarLead').addEventListener('click', () => {
  const lead = leadsActuales.find(l => l.id === leadSeleccionadoId);
  if (!lead) return;

  document.getElementById('eNombre').value = (lead.nombre || '').toLocaleUpperCase('es-CL');
  document.getElementById('eTelefono').value = lead.telefono || '';
  document.getElementById('eEmail').value = lead.email || '';
  document.getElementById('eRut').value = lead.rut || '';
  escribirDireccionEnFormulario('e', lead.direccion);
  document.getElementById('eCanal').value = lead.canalOrigen || '';
  document.getElementById('eTipoProyecto').value = (lead.tipoProyecto || '').toLocaleUpperCase('es-CL');
  const selTipoE = document.getElementById('eTipoCodigo');
  const notaTipoE = document.getElementById('eTipoCodigoNota');
  selTipoE.disabled = false;
  notaTipoE.style.display = 'none';
  poblarSelectTipoProyecto(selTipoE, lead.tipoProyectoCodigo || '').then(async () => {
    // Con una cotización emitida, el tipo de mueble queda fijo: el código de los
    // documentos (CT-COC-…) ya lo usa y cambiarlo dejaría códigos inconsistentes.
    try {
      const cotizaciones = await listarCotizacionesPorLead(lead.id);
      if (cotizaciones.length) {
        selTipoE.disabled = true;
        notaTipoE.textContent = `El tipo de mueble ya no se puede cambiar: este lead tiene la cotización ${cotizaciones[0].numero} emitida.`;
        notaTipoE.style.display = '';
      }
    } catch (err) {
      console.error('No pudimos revisar las cotizaciones del lead:', err);
    }
  });
  document.getElementById('eVendedor').value = lead.vendedorAsignado || '';
  document.getElementById('modalEditarError').textContent = '';
  document.getElementById('modalEditarError').classList.remove('visible');

  modalEditarLead.classList.add('visible');
});

document.getElementById('btnCancelarEditarLead').addEventListener('click', () => {
  modalEditarLead.classList.remove('visible');
});

formEditarLead.addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById('modalEditarError');
  errorEl.textContent = '';
  errorEl.classList.remove('visible');

  const datos = {
    nombre: document.getElementById('eNombre').value.trim().toLocaleUpperCase('es-CL'),
    telefono: document.getElementById('eTelefono').value.trim(),
    email: document.getElementById('eEmail').value.trim(),
    rut: limpiarRut(document.getElementById('eRut').value),
    direccion: leerDireccionDelFormulario('e'),
    canalOrigen: document.getElementById('eCanal').value,
    tipoProyecto: document.getElementById('eTipoProyecto').value.trim().toLocaleUpperCase('es-CL'),
    // Leads antiguos pueden no tener tipo de mueble: solo se guarda si se eligió uno
    ...(document.getElementById('eTipoCodigo').value ? { tipoProyectoCodigo: document.getElementById('eTipoCodigo').value } : {}),
    vendedorAsignado: document.getElementById('eVendedor').value || null
  };

  if (!datos.nombre || !datos.canalOrigen || !datos.tipoProyecto) {
    errorEl.textContent = 'Completa nombre, canal de origen y tipo de proyecto.';
    errorEl.classList.add('visible');
    return;
  }

  if (datos.rut && !validarRut(datos.rut)) {
    errorEl.textContent = 'El RUT ingresado no es válido. Revisa el formato (ej. 12.345.678-9).';
    errorEl.classList.add('visible');
    return;
  }

  if (datos.numCotizacion && datos.numCotizacion.length !== 5) {
    errorEl.textContent = 'El N° de cotización debe tener exactamente 5 dígitos.';
    errorEl.classList.add('visible');
    return;
  }

  if (!telefonoValido(datos.telefono)) {
    errorEl.textContent = 'El teléfono debe tener el formato +56 9 XXXXXXXX (9 dígitos después del +56, comenzando con 9).';
    errorEl.classList.add('visible');
    return;
  }

  try {
    await actualizarLead(leadSeleccionadoId, datos);

    // Si este lead ya está vinculado a un proyecto en Seguimiento, le
    // pasamos los mismos cambios para que ambos lados queden sincronizados.
    // Si falla (por ejemplo el proyecto ya no existe), no bloquea el
    // guardado del lead: solo se avisa en consola.
    const leadActual = leadsActuales.find(l => l.id === leadSeleccionadoId);
    let sincronizado = false;
    if (leadActual?.proyectoVinculado) {
      try {
        await actualizarProyecto(leadActual.proyectoVinculado, {
          cliente: datos.nombre.toUpperCase(),
          telefono: datos.telefono,
          email: datos.email.toUpperCase(),
          rut: datos.rut,
          direccion: datos.direccion,
          canalOrigen: datos.canalOrigen,
          tipoProyecto: datos.tipoProyecto.toUpperCase(),
          ...(datos.tipoProyectoCodigo ? { tipoProyectoCodigo: datos.tipoProyectoCodigo } : {}),
          responsable: nombreResponsableDesdeLead({ ...leadActual, vendedorAsignado: datos.vendedorAsignado })
        });
        sincronizado = true;
      } catch (errSync) {
        console.error('No pudimos sincronizar el proyecto vinculado:', errSync);
      }
    }

    modalEditarLead.classList.remove('visible');
    abrirDetalleLead(leadSeleccionadoId, { refresco: true }); // tras editar, no volver a cerrar
    mostrarToast(sincronizado
      ? `Datos actualizados. Proyecto ${leadActual.proyectoVinculado} sincronizado.`
      : 'Datos actualizados.');
  } catch (err) {
    console.error(err);
    errorEl.textContent = 'No se pudo guardar. Intenta de nuevo.';
    errorEl.classList.add('visible');
  }
});

// ---------- Modal: marcar ganado ----------

const modalGanado = document.getElementById('modalGanado');

document.getElementById('btnMarcarGanado').addEventListener('click', () => {
  document.getElementById('ganadoError').textContent = '';
  document.getElementById('ganadoError').classList.remove('visible');
  modalGanado.classList.add('visible');
});
document.getElementById('btnCancelarGanado').addEventListener('click', () => {
  modalGanado.classList.remove('visible');
});

/**
 * Arma el objeto de un proyecto nuevo a partir de un lead, con el mismo
 * formato que usa el formulario manual "Nuevo proyecto" de Seguimiento
 * (mismos nombres de campo, mismas mayúsculas). RUT y dirección quedan
 * vacíos a propósito: se completan después directo en Seguimiento.
 */
/**
 * Seguimiento guarda "responsable" como el NOMBRE del staff (no su uid;
 * ver poblarSelectResponsable en dashboard.js). El CRM en cambio guarda
 * vendedorAsignado como uid (lo necesita para el select y los filtros).
 * Esta función traduce uid → nombre antes de crear el proyecto.
 */
function nombreResponsableDesdeLead(lead) {
  const staff = usuariosStaff.find(u => u.uid === lead.vendedorAsignado);
  if (staff) return staff.nombre || staff.email || '';
  return STAFF_ACTUAL.nombre || STAFF_ACTUAL.email || '';
}

async function armarProyectoDesdeLead(lead) {
  const cotizacionVigente = await obtenerCotizacionVigentePorLead(lead.id);

  return {
    cliente: (lead.nombre || '').toUpperCase(),
    rut: lead.rut || '',
    telefono: lead.telefono || '',
    email: (lead.email || '').toUpperCase(),
    tipoProyecto: (lead.tipoProyecto || '').toUpperCase(),
    tipoProyectoCodigo: lead.tipoProyectoCodigo || '',
    categoria: 'Bronce',
    cantidadProyectosCliente: 1,
    responsable: nombreResponsableDesdeLead(lead),
    direccion: lead.direccion || { region: '', comuna: '', calle: '', numero: '', depto: '', sector: '', indicaciones: '' },
    // La fecha estimada sale del plazo de entrega de la cotización vigente
    fechaEstimadaInicio: fechaISOaDateLocal(cotizacionVigente?.fechaEntregaInicio || cotizacionVigente?.fechaEntregaFin),
    fechaEstimadaFin: fechaISOaDateLocal(cotizacionVigente?.fechaEntregaFin || cotizacionVigente?.fechaEntregaInicio),
    canalOrigen: lead.canalOrigen || '',
    codigoCotizacion: cotizacionVigente?.numero || '',
    observaciones: 'CREADO AUTOMÁTICAMENTE DESDE CRM.',
    token: generarToken(),
    leadOrigenId: lead.id,
    leadCreadoEn: lead.creadoEn || null
  };
}

document.getElementById('btnConfirmarGanado').addEventListener('click', async () => {
  const errorEl = document.getElementById('ganadoError');
  const btn = document.getElementById('btnConfirmarGanado');
  const lead = leadsActuales.find(l => l.id === leadSeleccionadoId);
  if (!lead) return;

  errorEl.textContent = '';
  errorEl.classList.remove('visible');
  btn.disabled = true;
  btn.textContent = 'Creando…';

  try {
    const datosProyecto = await armarProyectoDesdeLead(lead);

    if (datosProyecto.rut && validarRut(datosProyecto.rut)) {
      try {
        const cantidadExistente = await contarProyectosPorRut(datosProyecto.rut);
        const total = cantidadExistente + 1; // +1 por el que se está creando ahora
        datosProyecto.cantidadProyectosCliente = total;
        datosProyecto.categoria = total >= 5 ? 'Élite' : total >= 2 ? 'Oro' : 'Bronce';
      } catch (errCategoria) {
        console.error('No pudimos calcular la categoría automáticamente:', errCategoria);
      }
    }

    const codigo = await crearProyectoConCodigoAutomatico(datosProyecto, STAFF_ACTUAL.uid);
    await marcarLeadGanado(leadSeleccionadoId, codigo);

    modalGanado.classList.remove('visible');
    vistaDetalleLead.style.display = 'none';
  agendaCliente.ocultar();
    vistaKanban.style.display = '';
    mostrarToast(`Proyecto ${codigo} creado. Lead marcado como ganado.`);
  } catch (err) {
    console.error(err);
    errorEl.textContent = 'No se pudo crear el proyecto. Intenta de nuevo.';
    errorEl.classList.add('visible');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Crear proyecto y marcar ganado';
  }
});


// ---------- Modal: marcar perdido ----------

const modalPerdido = document.getElementById('modalPerdido');

document.getElementById('btnMarcarPerdido').addEventListener('click', () => {
  document.getElementById('inputMotivoPerdido').value = '';
  document.getElementById('perdidoError').textContent = '';
  document.getElementById('perdidoError').classList.remove('visible');
  modalPerdido.classList.add('visible');
});
document.getElementById('btnCancelarPerdido').addEventListener('click', () => {
  modalPerdido.classList.remove('visible');
});

document.getElementById('btnConfirmarPerdido').addEventListener('click', async () => {
  const errorEl = document.getElementById('perdidoError');
  const motivo = document.getElementById('inputMotivoPerdido').value.trim();

  if (!motivo) {
    errorEl.textContent = 'Cuéntanos brevemente el motivo.';
    errorEl.classList.add('visible');
    return;
  }

  try {
    const leadPerdido = leadsActuales.find(l => l.id === leadSeleccionadoId);
    await marcarLeadPerdido(leadSeleccionadoId, motivo, leadPerdido?.etapa || null);
    modalPerdido.classList.remove('visible');
    vistaDetalleLead.style.display = 'none';
  agendaCliente.ocultar();
    vistaKanban.style.display = '';
    mostrarToast('Lead marcado como perdido.');
  } catch (err) {
    console.error(err);
    errorEl.textContent = 'No se pudo guardar. Intenta de nuevo.';
    errorEl.classList.add('visible');
  }
});

// ---------- Modal: reabrir lead perdido ----------

const modalReabrir = document.getElementById('modalReabrir');
const ETAPAS_REABRIR = ETAPAS.filter(e => e !== 'Ganado' && e !== 'Perdido');
mejorarSelect('#selectEtapaReabrir');

document.getElementById('btnReabrirLead').addEventListener('click', () => {
  const lead = leadsActuales.find(l => l.id === leadSeleccionadoId);
  if (!lead) return;

  // Si se sabe en qué fase estaba antes de perderse, se propone esa; si no, "En conversación"
  const sugerida = ETAPAS_REABRIR.includes(lead.etapaAnterior) ? lead.etapaAnterior : 'En conversación';
  document.getElementById('selectEtapaReabrir').value = sugerida;
  document.getElementById('reabrirSubtitulo').textContent = ETAPAS_REABRIR.includes(lead.etapaAnterior)
    ? `Estaba en "${lead.etapaAnterior}" antes de perderse. Puedes elegir otra fase si prefieres.`
    : 'Vuelve el lead al tablero para seguir trabajándolo.';
  document.getElementById('inputMotivoReabrir').value = '';
  document.getElementById('reabrirError').textContent = '';
  document.getElementById('reabrirError').classList.remove('visible');
  modalReabrir.classList.add('visible');
});

document.getElementById('btnCancelarReabrir').addEventListener('click', () => {
  modalReabrir.classList.remove('visible');
});

document.getElementById('btnConfirmarReabrir').addEventListener('click', async () => {
  const errorEl = document.getElementById('reabrirError');
  const lead = leadsActuales.find(l => l.id === leadSeleccionadoId);
  const etapaDestino = document.getElementById('selectEtapaReabrir').value;
  const nota = document.getElementById('inputMotivoReabrir').value.trim();

  if (!lead || !ETAPAS_REABRIR.includes(etapaDestino)) {
    errorEl.textContent = 'Elige a qué fase vuelve el lead.';
    errorEl.classList.add('visible');
    return;
  }

  try {
    console.info('[CRM] Reabriendo lead', leadSeleccionadoId, '→', etapaDestino);
    await reabrirLead(leadSeleccionadoId, etapaDestino, {
      motivoPerdida: lead.motivoPerdida || '',
      nota,
      autor: STAFF_ACTUAL?.nombre || ''
    });
    modalReabrir.classList.remove('visible');
    vistaDetalleLead.style.display = 'none';
    agendaCliente.ocultar();
    vistaKanban.style.display = '';
    console.info('[CRM] Lead reabierto');
    mostrarToast(`Lead reabierto en "${etapaDestino}".`);
  } catch (err) {
    console.error('[CRM] No se pudo reabrir el lead:', err);
    errorEl.textContent = `No se pudo reabrir (${err?.code || err?.message || 'error desconocido'}). Intenta de nuevo.`;
    errorEl.classList.add('visible');
  }
});

// ---------- Eliminar lead (solo admin) ----------

document.getElementById('btnIniciarEliminacionLead').addEventListener('click', () => {
  document.getElementById('pasoUnoEliminarLead').style.display = 'none';
  document.getElementById('pasoDosEliminarLead').style.display = '';
});

document.getElementById('btnCancelarEliminacionLead').addEventListener('click', () => {
  document.getElementById('pasoDosEliminarLead').style.display = 'none';
  document.getElementById('pasoUnoEliminarLead').style.display = '';
});

document.getElementById('inputConfirmacionNombreLead').addEventListener('input', (e) => {
  const lead = leadsActuales.find(l => l.id === leadSeleccionadoId);
  const coincide = lead && e.target.value.trim() === lead.nombre;
  document.getElementById('btnConfirmarEliminacionLead').disabled = !coincide;
});

document.getElementById('btnConfirmarEliminacionLead').addEventListener('click', async () => {
  const errorEl = document.getElementById('eliminarLeadError');
  try {
    await eliminarLead(leadSeleccionadoId);
    leadSeleccionadoId = null;
    vistaDetalleLead.style.display = 'none';
  agendaCliente.ocultar();
    vistaKanban.style.display = '';
    mostrarToast('Lead eliminado.');
  } catch (err) {
    console.error(err);
    errorEl.textContent = 'No se pudo eliminar. Verifica que tengas permisos de administrador.';
    errorEl.classList.add('visible');
  }
});
