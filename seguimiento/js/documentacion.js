import { pintarRutas } from './rutas-cliente.js?v=3';
// ============================================================
// LINENCE — Documentación
// Controlador de documentacion.html
// ============================================================
// Busca un proyecto por RUT y genera los documentos del clienteeeeeeeeeee
// listos para descargar en PDF o imprimir. Los datos de cotizaciónnnnnnnn
// (folio, ítems, totales, IVA, abono, forma de pago, fechas de
// entrega y el checklist de la Descripción) se leen SIEMPRE en vivooooooo
// desde el módulo Cotizaciones (colección "cotizaciones", vinculada
// al proyecto por leadOrigenId). Ya no existe el formulario
// provisional de cotización dentro de Documentación.

import { observarSesionStaff, cerrarSesion } from './auth.js';
import {
  buscarProyectosPorRut, obtenerProyecto, actualizarProyecto, obtenerCotizacionVigentePorLead, obtenerLead,
  listarCatalogoDescripcionActivo, listarUsuariosStaff, sincronizarFechaInstalacionProyecto
} from './firestore.js?v=20261216k';
import { mejorarSelect } from './components/dropdown-linence.js';
import { ETAPAS } from './etapas.js?v=2';
// Diseño de los documentos oficiales (CT, DC, encabezado y pie) e impresión:
// un solo archivo compartido con el módulo Cotizaciones.
import {
  htmlCotizacion, htmlDescripcion, htmlEncabezado, htmlPie, filasMaterialesColores,
  prepararAlturasParaImprimir, imprimirDocumentoPdf, nombreArchivoDocumento, prepararDocumentosParaServidor
} from './documentos-cotizacion.js?v=35';
// PDF generado en el servidor para celulares (en computador se sigue imprimiendo igual).
import { esCelular, descargarPdfServidor } from './pdf-servidor.js';

let PROYECTO_ACTUAL = null;
let STAFF_ACTUAL = null;
let catalogoDescripcionActivo = []; // catálogo de Materiales/Herrajes/Cubiertas/Accesorios, para el documento DC
let usuariosStaffCache = null; // para resolver lead.vendedorAsignado (uid) a un nombre, ver nombreVendedorPorUid()

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ============================================================
// Guardia de sesión (idéntica a dashboard.html/crm.html)
// ============================================================
observarSesionStaff((staff) => {
  if (!staff) {
    window.location.href = 'login.html';
    return;
  }
  STAFF_ACTUAL = staff;
  document.getElementById('staffNombre').textContent = staff.nombre || staff.email;
  document.getElementById('staffRol').textContent = staff.rol === 'admin' ? 'Administrador' : 'Staff';
  document.getElementById('dashCargando').style.display = 'none';
  document.getElementById('dashLayout').style.display = 'flex';
  document.getElementById('dashTopbarMobile').style.display = '';

  // Acceso directo desde otras pantallas (ej. la ficha del lead en el CRM):
  // documentacion.html?rut=6.212.718-K precarga el RUT en el buscador y
  // dispara la búsqueda sola. Va acá (después de confirmar la sesión) y no
  // antes, porque buscarProyectoPorRut necesita al staff ya autenticado.
  // documentacion.html?codigo=LIN-00004 abre ESE proyecto exacto (sirve cuando un
  // cliente tiene varios proyectos, donde buscar por RUT traería solo el más reciente).
  const parametrosUrl = new URLSearchParams(window.location.search);
  const codigoUrl = parametrosUrl.get('codigo');
  const rutUrl = parametrosUrl.get('rut');
  if (codigoUrl) {
    abrirProyectoPorCodigo(codigoUrl);
  } else if (rutUrl) {
    document.getElementById('inputRutBuscar').value = rutUrl;
    buscarYMostrarProyectoPorRut(limpiarRut(rutUrl));
  }
});

document.getElementById('btnCerrarSesion').addEventListener('click', async () => {
  await cerrarSesion();
  window.location.href = 'login.html';
});

// ---------- Sidebar off-canvas (mobile), igual que en dashboard.js ----------
const dashSidebar = document.getElementById('dashSidebar');
const sidebarOverlay = document.getElementById('sidebarOverlay');
function abrirSidebar() { dashSidebar.classList.add('abierto'); sidebarOverlay.classList.add('abierto'); }
function cerrarSidebarMobile() { dashSidebar.classList.remove('abierto'); sidebarOverlay.classList.remove('abierto'); }
document.getElementById('btnAbrirSidebar').addEventListener('click', abrirSidebar);
document.getElementById('btnCerrarSidebar').addEventListener('click', cerrarSidebarMobile);
sidebarOverlay.addEventListener('click', cerrarSidebarMobile);

// ---------- Toasts (misma UI que dashboard.html) ----------
function mostrarToast(mensaje, tipo = 'exito') {
  if (!mensaje) return;
  const contenedor = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = 'toast ' + tipo;
  toast.innerHTML = `<span class="toast-icono">${tipo === 'error' ? '⚠️' : '✓'}</span><span>${mensaje}</span>`;
  contenedor.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('visible'));
  // Los mensajes largos necesitan más tiempo en pantalla para poder leerse.
  const duracion = Math.min(9000, Math.max(3200, String(mensaje).length * 55));
  setTimeout(() => {
    toast.classList.remove('visible');
    setTimeout(() => toast.remove(), 300);
  }, duracion);
}

// ============================================================
// Helpers generales
// ============================================================
function limpiarRut(valor) {
  return (valor || '').trim().toUpperCase().replace(/\./g, '').replace(/\s+/g, '');
}

function formatearRutVisible(rutLimpio) {
  if (!rutLimpio) return '—';
  const [numero, dv] = rutLimpio.split('-');
  if (!numero) return rutLimpio;
  const conPuntos = numero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return dv ? `${conPuntos}-${dv}` : conPuntos;
}

function formatearCLP(valor) {
  const n = Math.round(Number(valor) || 0);
  return '$' + n.toLocaleString('es-CL');
}

function formatearFechaLarga(isoFecha) {
  if (!isoFecha) return '____________________';
  const [anio, mes, dia] = isoFecha.split('-');
  const fecha = new Date(Number(anio), Number(mes) - 1, Number(dia));
  return fecha.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Garantía comercial que elige María en el panel de datos (6, 12 o 18 meses; por defecto 6)
const GARANTIA_TEXTOS = { 6: 'seis (6) meses', 12: 'doce (12) meses', 18: 'dieciocho (18) meses' };

function mesesGarantia(valor) {
  const m = Number(valor);
  return GARANTIA_TEXTOS[m] ? m : 6;
}

function textoGarantia(valor) {
  return GARANTIA_TEXTOS[mesesGarantia(valor)];
}

function fechaGarantiaHasta(isoFecha, meses = 6) {
  if (!isoFecha) return '____________________';
  const [anio, mes, dia] = isoFecha.split('-');
  const fecha = new Date(Number(anio), Number(mes) - 1, Number(dia));
  fecha.setMonth(fecha.getMonth() + mesesGarantia(meses));
  return fecha.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * Nombre del cliente tal como sale en los documentos. Mantiene el nombre
 * histórico `tituloCase` (lo usan varios generadores), pero ahora devuelve
 * MAYÚSCULA para que todos los documentos queden uniformes.
 */
function tituloCase(texto) {
  return (texto || '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('es-CL');
}

function formatearDireccionSimple(direccion) {
  if (!direccion) return '____________________';
  if (typeof direccion === 'string') return direccion.toLocaleUpperCase('es-CL');
  const partes = [
    [direccion.calle, direccion.numero].filter(Boolean).join(' '),
    direccion.depto,
    direccion.sector,
    direccion.comuna
  ].filter(Boolean);
  return partes.join(', ').toLocaleUpperCase('es-CL') || '____________________';
}

/**
 * Arma el código de un documento.
 *
 *  - CT (Cotización) y DC (Descripción) conservan el número de la cotización,
 *    porque van en pareja (CT-COC-00023 / DC-COC-00023).
 *  - El resto de los documentos (CB, RA, CV, MU, CG, ER…) usan el número del
 *    proyecto ganado: proyecto LIN-00004 de tipo cocina → CV-COC-00004.
 *  - Proyectos antiguos, creados antes del "tipo de mueble", conservan su
 *    código de siempre (el número de la cotización) para no alterar documentos
 *    que el cliente ya recibió o firmó.
 */
function codigoDocumento(prefijo, proyecto) {
  const esDeCotizacion = prefijo === 'CT' || prefijo === 'DC';
  const numeroProyecto = (String(proyecto.codigo || '').match(/(\d+)$/) || [])[1];
  const tipo = proyecto.tipoProyectoCodigo;
  if (!esDeCotizacion && tipo && numeroProyecto) {
    return `${prefijo}-${tipo}-${numeroProyecto.padStart(5, '0')}`;
  }

  const base = proyecto.codigoCotizacion || '';
  const match = base.match(/^[A-Z]+-([A-Z]+)-(\d+)$/);
  if (match) return `${prefijo}-${match[1]}-${match[2]}`;
  return `${prefijo}-${proyecto.codigo || ''}`;
}

// ============================================================
// Búsqueda de proyecto por RUT
// ============================================================
async function buscarYMostrarProyectoPorRut(rutLimpio) {
  document.getElementById('docNoEncontrado').classList.remove('visible');
  document.getElementById('docClienteResultado').classList.remove('visible');
  document.getElementById('docAvisoCotizacion').style.display = 'none';
  document.getElementById('docDatosPanel').style.display = 'none';
  ocultarListaProyectos();

  if (!rutLimpio) {
    mostrarToast('Escribe un RUT para buscar.', 'error');
    return;
  }

  try {
    const proyectos = await buscarProyectosPorRut(rutLimpio);
    if (!proyectos.length) {
      PROYECTO_ACTUAL = null;
      ocultarListaProyectos();
      document.getElementById('docNoEncontrado').classList.add('visible');
      renderizarDocsGrid();
      return;
    }
    if (proyectos.length === 1) {
      ocultarListaProyectos();
      await mostrarProyecto(proyectos[0]);
      return;
    }
    // Varios proyectos con el mismo RUT: se muestran para elegir, sin abrir ninguno solo.
    PROYECTO_ACTUAL = null;
    renderizarDocsGrid();
    mostrarListaProyectos(proyectos);
  } catch (err) {
    console.error(err);
    mostrarToast('No pudimos buscar el proyecto. Intenta de nuevo.', 'error');
  }
}

/** Carga en pantalla un proyecto ya encontrado (por RUT o por código). */
async function mostrarProyecto(proyecto) {
  PROYECTO_ACTUAL = proyecto;
  mostrarResultadoCliente(proyecto);
  // Al abrir el proyecto, Seguimiento queda con la misma fecha (cubre proyectos que nacieron sin ella)
  sincronizarFechaInstalacionProyecto(proyecto.codigo).catch(err => console.error('No pudimos actualizar la fecha en Seguimiento:', err));
  const p = await prepararProyectoConCotizacion(proyecto);
  mostrarAvisoCotizacion(p);
  poblarFormDatos(p.datosEfectivos);
  document.getElementById('docDatosPanel').style.display = 'block';
  renderizarDocsGrid();
}

function ocultarListaProyectos() {
  const lista = document.getElementById('docProyectosLista');
  lista.style.display = 'none';
  lista.innerHTML = '';
}

/** Tarjetas para elegir entre los proyectos de un mismo cliente. */
function mostrarListaProyectos(proyectos, codigoActivo = '') {
  const lista = document.getElementById('docProyectosLista');
  const tarjetas = proyectos.map(p => {
    const etapa = (ETAPAS[p.etapaActualIndex] ?? ETAPAS[0])?.nombre || '';
    const creado = p.creadoEn?.toDate ? p.creadoEn.toDate().toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    const meta = [etapa && `Etapa: ${etapa}`, p.codigoCotizacion && `Cotización ${p.codigoCotizacion}`, creado && `Creado ${creado}`]
      .filter(Boolean).map(escapeHtml).join('<br>');
    return `
      <button type="button" class="doc-proyecto-card${p.codigo === codigoActivo ? ' activo' : ''}" data-codigo="${escapeHtml(p.codigo)}">
        <span class="codigo">${escapeHtml(p.codigo)}</span>
        <span class="tipo">${escapeHtml(p.tipoProyecto || 'Sin tipo')}</span>
        <span class="meta">${meta}</span>
        <span class="accion">Ver documentación →</span>
      </button>`;
  }).join('');
  lista.innerHTML = `
    <p class="doc-proyectos-titulo">Este cliente tiene ${proyectos.length} proyectos. Elige de cuál quieres ver la documentación:</p>
    <div class="doc-proyectos-grid">${tarjetas}</div>`;
  lista.style.display = 'block';

  lista.querySelectorAll('.doc-proyecto-card').forEach(btn => {
    btn.addEventListener('click', async () => {
      const elegido = proyectos.find(p => p.codigo === btn.dataset.codigo);
      if (!elegido) return;
      lista.querySelectorAll('.doc-proyecto-card').forEach(b => b.classList.toggle('activo', b === btn));
      try {
        await mostrarProyecto(elegido);
        document.getElementById('docClienteResultado').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch (err) {
        console.error(err);
        mostrarToast('No pudimos abrir el proyecto. Intenta de nuevo.', 'error');
      }
    });
  });
}

/** Acceso directo por código de proyecto (LIN-XXXXX), ej. desde Proyectos o el CRM. */
async function abrirProyectoPorCodigo(codigo) {
  document.getElementById('docNoEncontrado').classList.remove('visible');
  ocultarListaProyectos();
  try {
    const proyecto = await obtenerProyecto(codigo);
    if (!proyecto) {
      PROYECTO_ACTUAL = null;
      document.getElementById('docNoEncontrado').classList.add('visible');
      renderizarDocsGrid();
      return;
    }
    document.getElementById('inputRutBuscar').value = formatearRutVisible(limpiarRut(proyecto.rut || ''));
    await mostrarProyecto(proyecto);
  } catch (err) {
    console.error(err);
    mostrarToast('No pudimos abrir el proyecto. Intenta de nuevo.', 'error');
  }
}

document.getElementById('formBuscarRut').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rutLimpio = limpiarRut(document.getElementById('inputRutBuscar').value);
  await buscarYMostrarProyectoPorRut(rutLimpio);
});

// ============================================================
// Cotización real (módulo Cotizaciones) → datos para los documentos
// ============================================================

/** "7,40" → 7.4 (en Cotizaciones la cantidad se guarda como texto con coma). */
function parsearCantidad(valor) {
  return parseFloat(String(valor ?? '').replace(',', '.')) || 0;
}

/** Date → "YYYY-MM-DD" en hora local (evita el desfase de toISOString). */
function isoLocal(fecha) {
  const a = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const d = String(fecha.getDate()).padStart(2, '0');
  return `${a}-${m}-${d}`;
}

/**
 * Convierte la cotización vigente (formato del módulo Cotizaciones) al
 * formato `cotizacion` que ya usan todos los generadores de documentos.
 *
 * - Lo que existe en Cotizaciones (folio, ítems, totales, IVA, abono,
 *   forma de pago, fechas de entrega, validez) SIEMPRE manda.
 * - Lo que Cotizaciones todavía no captura (fecha de contrato, plazo,
 *   horas, medio de pago, banco, fecha de pago, instalación,
 *   observaciones, instalador) se conserva desde lo que ya estuviera
 *   guardado en el proyecto, para no perder datos antiguos.
 */
function combinarCotizacion(base = {}, vigente) {
  if (!vigente) return base;

  const items = (vigente.items || []).map(it => {
    const cantidadNum = parsearCantidad(it.cantidad);
    const valorUnitario = Number(it.valorUnitario) || 0;
    return {
      codigo: it.codigo || '',
      descripcion: it.descripcion || '',
      cantidad: it.cantidad || '',
      cantidadNum,
      valorUnitario,
      total: Number(it.total) || Math.round(cantidadNum * valorUnitario)
    };
  });

  const aplicaIva = !!vigente.aplicaIva;
  const subtotal = Number(vigente.totalGeneral) || 0;
  const iva = aplicaIva ? (Number(vigente.ivaMonto) || 0) : 0;
  // totalConIva siempre guarda el total final de la cotización (con IVA, o neto si es sin IVA).
  // Las cotizaciones antiguas sin ese dato conservan el cálculo de antes.
  const total = vigente.totalConIva != null
    ? Number(vigente.totalConIva)
    : (aplicaIva ? subtotal + iva : subtotal);
  // Pagos anotados en la cotización; si no hay, el abono según el porcentaje.
  const pagado = Number(vigente.registroCta || 0) + Number(vigente.abonoRecibido || 0);
  const abonoMonto = pagado || Number(vigente.abono) || 0;

  return {
    ...base,
    numero: vigente.numero,
    fechaCotizacion: vigente.creadoEn?.toDate ? isoLocal(vigente.creadoEn.toDate()) : (base.fechaCotizacion || ''),
    validaDesde: vigente.validaDesde || '',
    proyecto: vigente.proyecto || '',
    descripcionOpcion: vigente.descripcionOpcion || '',
    items,
    aplicaIva,
    subtotal,
    iva,
    total,
    abonoPorcentaje: vigente.porcentajeAbono ?? base.abonoPorcentaje,
    abonoMonto,
    saldoMonto: total - abonoMonto,
    formaPago: vigente.formaPago || base.formaPago || '',
    fechaEntregaInicio: vigente.fechaEntregaInicio || '',
    fechaEntregaFin: vigente.fechaEntregaFin || ''
  };
}

/**
 * Devuelve una copia del proyecto lista para generar documentos:
 * trae la cotización vigente FRESCA desde Firestore (así, si algo cambió
 * en Cotizaciones después de buscar el RUT, se refleja al abrir la vista
 * previa) y deja:
 *   - p.cotizacionReal → el documento crudo de la colección "cotizaciones" (o null)
 *   - p.cotizacion     → los datos ya adaptados que usan los generadores
 *   - p.codigoCotizacion → el folio real, para que CB-/CV-/DC-... salgan con el mismo número
 */
async function prepararProyectoConCotizacion(proyecto) {
  let vigente = null;
  let lead = null;
  let errorCotizacion = false;

  await obtenerUsuariosStaffCacheados();

  if (proyecto.leadOrigenId) {
    const [resVigente, resLead] = await Promise.allSettled([
      obtenerCotizacionVigentePorLead(proyecto.leadOrigenId),
      obtenerLead(proyecto.leadOrigenId)
    ]);
    if (resVigente.status === 'fulfilled') {
      vigente = resVigente.value;
    } else {
      console.error('No se pudo cargar la cotización desde el módulo Cotizaciones:', resVigente.reason);
      errorCotizacion = true;
    }
    if (resLead.status === 'fulfilled') {
      lead = resLead.value;
    } else {
      console.error('No se pudo cargar el lead de origen:', resLead.reason);
    }
  }

  const datosEfectivos = datosDocumentosEfectivos(proyecto, vigente);

  return {
    ...proyecto,
    codigoCotizacion: vigente?.numero || proyecto.codigoCotizacion,
    cotizacionReal: vigente,
    lead,
    errorCotizacion,
    datosEfectivos,
    // Cotización real + datos de contrato/abono/instalación ya resueltos
    cotizacion: { ...combinarCotizacion(proyecto.cotizacion, vigente), ...datosEfectivos }
  };
}

/** Carga (una sola vez, con caché) la lista de staff para resolver el vendedor asignado del lead. */
async function obtenerUsuariosStaffCacheados() {
  if (usuariosStaffCache) return usuariosStaffCache;
  try {
    usuariosStaffCache = await listarUsuariosStaff();
  } catch (err) {
    console.error('No se pudo cargar la lista de vendedores:', err);
    usuariosStaffCache = [];
  }
  return usuariosStaffCache;
}

/** Resuelve lead.vendedorAsignado (uid) a un nombre, igual que nombreVendedor() en crm.js. */
function nombreVendedorPorUid(uid) {
  if (!uid) return '—';
  const u = (usuariosStaffCache || []).find(s => s.uid === uid);
  return u ? (u.nombre || uid) : '—';
}

/**
 * Datos del cliente para los documentos CT y DC. Salen del LEAD, igual
 * que en el módulo Cotizaciones, para que ambos módulos impriman
 * exactamente lo mismo. Si el proyecto no tiene lead vinculado, se usan
 * los datos del proyecto.
 */
function datosClienteDocumento(p) {
  if (p.lead) return { ...p.lead, vendedorNombre: nombreVendedorPorUid(p.lead.vendedorAsignado) };
  return {
    nombre: tituloCase(p.cliente),
    telefono: p.telefono,
    rut: formatearRutVisible(p.rut),
    direccion: formatearDireccionSimple(p.direccion)
  };
}

/** Franja informativa bajo la ficha del cliente (reemplaza al panel provisional). */
function mostrarAvisoCotizacion(p) {
  const aviso = document.getElementById('docAvisoCotizacion');
  const leadId = PROYECTO_ACTUAL?.leadOrigenId;
  const v = p.cotizacionReal;
  let contenido;

  if (v) {
    contenido = `✓ Cotización <strong>${escapeHtml(v.numero)}</strong> (versión ${escapeHtml(v.version ?? 1)})${v.descripcionOpcion ? ` — opción ${escapeHtml(v.opcion || 'A')}: ${escapeHtml(v.descripcionOpcion)}` : ''} cargada desde el módulo Cotizaciones. <a class="doc-btn-ver" href="cotizaciones.html?leadId=${encodeURIComponent(leadId)}${v.opcion ? `&opcion=${encodeURIComponent(v.opcion)}` : ''}">Ver / editar</a>`;
  } else if (p.errorCotizacion) {
    contenido = '⚠️ No pudimos leer la cotización de este proyecto. Recarga la página e intenta de nuevo.';
  } else if (leadId) {
    contenido = `Este proyecto todavía no tiene cotización. Créala en el módulo Cotizaciones y aparecerá aquí sola. <a class="doc-btn-ver" href="cotizaciones.html?leadId=${encodeURIComponent(leadId)}">Crear cotización</a>`;
  } else {
    contenido = 'Este proyecto no está vinculado a un lead del CRM, así que no se puede traer su cotización automáticamente.';
  }

  aviso.innerHTML = contenido;
  aviso.style.display = 'block';
}

// ============================================================
// Datos de contrato, abono e instalación
// ============================================================
// Son los datos que el módulo Cotizaciones NO captura y que necesitan
// el Contrato, el Comprobante de Abono, el Acta de Entrega, el Manual
// y la Garantía. Viven en el proyecto (campo `datosDocumentos`) y no en
// la cotización a propósito: la cotización se versiona y se reemplaza,
// pero el abono y la instalación pertenecen al proyecto.
//
// Prioridad de cada dato: lo guardado en `datosDocumentos` → lo que ya
// hubiera en el antiguo formulario provisional (`proyecto.cotizacion`)
// → un valor sugerido calculado desde el propio proyecto/cotización.

const CAMPOS_DATOS = {
  fechaContrato:    { id: 'ddFechaContrato',    etiqueta: 'fecha del contrato' },
  plazoDias:        { id: 'ddPlazoDias',        etiqueta: 'plazo de ejecución' },
  autorizaImagenes: { id: 'ddAutorizaImagenes', etiqueta: 'uso de imágenes' },
  garantiaMeses:    { id: 'ddGarantiaMeses',    etiqueta: 'garantía comercial' },
  medioPago:        { id: 'ddMedioPago',        etiqueta: 'medio de pago' },
  banco:            { id: 'ddBanco',            etiqueta: 'banco' },
  fechaPago:        { id: 'ddFechaPago',        etiqueta: 'fecha del pago del abono' },
  fechaInstalacionInicio: { id: 'ddFechaInstalacionInicio', etiqueta: 'fecha de instalación (desde)' },
  fechaInstalacion: { id: 'ddFechaInstalacion', etiqueta: 'fecha de instalación' },
  horaInicio:       { id: 'ddHoraInicio',       etiqueta: 'hora de inicio' },
  horaTermino:      { id: 'ddHoraTermino',      etiqueta: 'hora de término' },
  instalador:       { id: 'ddInstalador',       etiqueta: 'instalador responsable' },
  relacionCliente:  { id: 'ddRelacionCliente',  etiqueta: 'relación de quien recibe con el cliente' },
  otrosElementos:   { id: 'ddOtrosElementos',   etiqueta: 'otros elementos entregados' },
  observaciones:    { id: 'ddObservaciones',    etiqueta: 'observaciones' }
};

const esVacio = (v) => v === undefined || v === null || v === '' || v === 0;

function fechaDeTimestamp(ts) {
  return ts?.toDate ? isoLocal(ts.toDate()) : '';
}

/** Valores sugeridos: salen del propio proyecto y de la cotización, no se inventan. */
function datosPorDefecto(proyecto, vigente) {
  return {
    // El proyecto se crea cuando el cliente acepta (lead "Ganado"): esa es la fecha del contrato.
    fechaContrato: fechaDeTimestamp(proyecto.creadoEn) || fechaDeTimestamp(vigente?.creadoEn),
    // Los días hábiles de la cotización vigente; 16 solo si la cotización no los tiene
    plazoDias: Number(vigente?.diasHabilesEntrega) > 0 ? Number(vigente.diasHabilesEntrega) : 16,
    // Garantía comercial en meses: la elige María (6, 12 o 18); parte en 6
    garantiaMeses: 6,
    // Fin del plazo de entrega comprometido en la cotización.
    // Rango de instalación: parte del plazo de entrega que se fijó en la cotización del CRM.
    // "Hasta" es la fecha que usan los documentos (MU, CG, ER).
    fechaInstalacionInicio: vigente?.fechaEntregaInicio || vigente?.fechaEntregaFin || '',
    fechaInstalacion: vigente?.fechaEntregaFin || vigente?.fechaEntregaInicio || '',
    instalador: 'Abraham Quintero',
    relacionCliente: 'Titular del proyecto'
  };
}

function datosDocumentosEfectivos(proyecto, vigente) {
  const legado = proyecto.cotizacion || {};
  const guardado = proyecto.datosDocumentos || {};
  const defecto = datosPorDefecto(proyecto, vigente);
  const resultado = {};
  Object.keys(CAMPOS_DATOS).forEach(k => {
    // El plazo de la cotización manda sobre el dato antiguo del proyecto; lo que se edite aquí, sobre ambos
    const anterior = k === 'plazoDias' && Number(vigente?.diasHabilesEntrega) > 0 ? '' : legado[k];
    const valor = [guardado[k], anterior, defecto[k]].find(v => !esVacio(v));
    resultado[k] = valor === undefined ? '' : valor;
  });
  return resultado;
}

function poblarFormDatos(datos = {}) {
  Object.entries(CAMPOS_DATOS).forEach(([k, { id }]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const valor = String(datos[k] ?? '');
    // Un dato antiguo que no está en la lista se agrega como opción, para no perderlo
    if (el.tagName === 'SELECT' && valor && ![...el.options].some(o => o.value === valor)) {
      el.add(new Option(valor, valor));
      el._lnDropdown?.setOpciones([...el.options].map(o => ({ valor: o.value, texto: o.textContent })));
    }
    el.value = valor;
  });
  document.getElementById('formDatosDoc').style.display = 'none';
  document.getElementById('flechaDatosDoc').textContent = '⌄';
  document.getElementById('datosDocError').textContent = '';
}

mejorarSelect('#ddAutorizaImagenes', { ancho: 'auto' });
mejorarSelect('#ddGarantiaMeses', { ancho: 'auto' });
mejorarSelect('#ddMedioPago', { ancho: 'auto' });

/** Abre o cierra la sección completa (cabecera, botón "Cerrar sección" y guardado usan lo mismo). */
function fijarPanelDatos(abrir) {
  document.getElementById('formDatosDoc').style.display = abrir ? 'block' : 'none';
  document.getElementById('flechaDatosDoc').textContent = abrir ? '⌃' : '⌄';
}

document.getElementById('datosDocToggle').addEventListener('click', () => {
  fijarPanelDatos(document.getElementById('formDatosDoc').style.display === 'none');
});

document.getElementById('btnCerrarDatosDoc').addEventListener('click', () => {
  fijarPanelDatos(false);
  document.getElementById('docDatosPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

/** Abre el panel y resalta los campos que faltan para generar un documento. */
function abrirPanelDatos(faltantes) {
  document.getElementById('formDatosDoc').style.display = 'block';
  document.getElementById('flechaDatosDoc').textContent = '⌃';
  faltantes.forEach(k => {
    const el = document.getElementById(CAMPOS_DATOS[k].id);
    el.style.outline = '2px solid var(--gold)';
    el.style.outlineOffset = '1px';
    el.addEventListener('input', () => { el.style.outline = ''; }, { once: true });
  });
  const primero = document.getElementById(CAMPOS_DATOS[faltantes[0]].id);
  primero.scrollIntoView({ behavior: 'smooth', block: 'center' });
  primero.focus({ preventScroll: true });
}

document.getElementById('formDatosDoc').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!PROYECTO_ACTUAL) return;
  const errorEl = document.getElementById('datosDocError');
  errorEl.textContent = '';

  try {
    // Solo se guarda lo que difiere del valor sugerido: así, mientras no lo
    // cambies, la fecha de instalación sigue a la fecha de entrega de la cotización.
    const p = await prepararProyectoConCotizacion(PROYECTO_ACTUAL);
    const defecto = datosPorDefecto(PROYECTO_ACTUAL, p.cotizacionReal);
    const datosDocumentos = {};
    Object.entries(CAMPOS_DATOS).forEach(([k, { id }]) => {
      let valor = String(document.getElementById(id).value ?? '').trim();
      if (k === 'plazoDias') valor = Number(valor) > 0 ? String(Number(valor)) : '';
      datosDocumentos[k] = (valor === String(defecto[k] ?? '')) ? '' : (k === 'plazoDias' ? Number(valor) : valor);
    });
    await actualizarProyecto(PROYECTO_ACTUAL.codigo, { datosDocumentos });
    PROYECTO_ACTUAL.datosDocumentos = datosDocumentos;
    // La fecha de instalación también debe verse en Seguimiento y en la vista del cliente
    await sincronizarFechaInstalacionProyecto(PROYECTO_ACTUAL.codigo).catch(err => console.error('No pudimos actualizar la fecha en Seguimiento:', err));
    mostrarToast('Datos guardados. Ya puedes abrir los documentos.');
    fijarPanelDatos(false);
  } catch (err) {
    console.error(err);
    errorEl.textContent = 'No pudimos guardar los datos. Intenta de nuevo.';
  }
});

function mostrarResultadoCliente(p) {
  document.getElementById('docClienteNombre').textContent = tituloCase(p.cliente) || 'Sin nombre';
  document.getElementById('docClienteMeta').textContent =
    `${p.codigo || '—'} · ${p.tipoProyecto || 'Sin tipo'} · RUT ${formatearRutVisible(p.rut)}`;
  pintarRutas(document.getElementById('rutasCliente'), {
    actual: 'documentacion', codigo: p.codigo, leadId: p.leadOrigenId
  });
  document.getElementById('docClienteResultado').classList.add('visible');
}

// ============================================================
// Catálogo de opciones para la Descripción de Cotización (DC)
// ============================================================
// El catálogo (Materiales/Herrajes/Cubiertas/Accesorios) ya no vive
// acá: es el mismo catálogo editable de Firestore que alimenta el
// checklist del módulo Cotizaciones (colección "catalogoDescripcion").
// Acá solo se lee, para pintar el documento DC.

function listaLineas(texto, textoVacio = 'Según cotización aprobada.') {
  const lineas = (texto || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (!lineas.length) return `<li>${textoVacio}</li>`;
  return lineas.map(l => `<li>${l}</li>`).join('');
}

/**
 * ¿Se puede generar este documento? CT y DC exigen la cotización real
 * del módulo Cotizaciones. El resto (contrato, comprobante de abono)
 * también la usa, pero acepta datos antiguos ya guardados en el
 * proyecto (total > 0) para no bloquear proyectos previos al cambio.
 */
function cotizacionDisponible(p, doc) {
  if (p.cotizacionReal) return true;
  if (doc.requiereCotizacionReal) return false;
  return !!(p.cotizacion && p.cotizacion.total > 0);
}

// ============================================================
// Definición de documentos y grilla
// ============================================================
// El orden del array ES el orden de impresión (01 a 11); renderizarDocsGrid()
// numera cada tarjeta según su posición acá, así que para cambiar el orden
// de impresión basta con reordenar estas líneas.
const DOCUMENTOS = [
  { sigla: 'PT',  nombre: 'Portada institucional', activo: true, generar: generarPortada },
  { sigla: 'CB',  nombre: 'Carta de Bienvenida', activo: true, generar: generarCartaBienvenida },
  { sigla: 'CT',  nombre: 'Cotización', activo: true, requiereCotizacion: true, requiereCotizacionReal: true, generar: generarCotizacion },
  { sigla: 'DC',  nombre: 'Descripción de la Cotización', activo: true, requiereCotizacion: true, requiereCotizacionReal: true, generar: generarDescripcionCotizacion },
  { sigla: 'RA',  nombre: 'Comprobante de Recepción de Abono', activo: true, requiereCotizacion: true, campos: ['medioPago', 'banco', 'fechaPago'], generar: generarComprobanteAbono },
  { sigla: 'CV',  nombre: 'Contrato de Venta e Instalación', activo: true, requiereCotizacion: true, campos: ['fechaContrato', 'plazoDias'], generar: generarContratoVenta },
  { sigla: 'MU',  nombre: 'Manual de Uso y Mantención', activo: true, campos: ['fechaInstalacion'], generar: generarManualUso },
  { sigla: 'CG',  nombre: 'Certificado de Garantía Comercial', activo: true, campos: ['fechaInstalacion'], generar: generarCertificadoGarantia },
  { sigla: 'ER',  nombre: 'Acta de Entrega y Recepción Conforme', activo: true, campos: ['fechaInstalacion', 'horaInicio', 'horaTermino', 'instalador', 'relacionCliente'], generar: generarActaEntrega },
  { sigla: 'TP',  nombre: 'Tarjeta de Servicio Postventa', activo: true, generar: generarTarjetaPostventa },
  { sigla: 'EG',  nombre: 'Tarjeta de Evaluación en Google', activo: true, generar: generarTarjetaEvaluacionGoogle }
];

// ============================================================
// LN — Plantilla en blanco (acta, carta u otro documento libre)
// No depende de un cliente: encabezado y pie LINENCE + hoja editable.
// ============================================================
function generarPlantillaBlanco(titulo) {
  const hoy = new Date();
  const iso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
  const codigo = `LN-${iso.replace(/-/g, '')}`;
  const tituloDoc = (titulo || '').trim() || 'Documento';
  return `
    <div class="hoja-documento doc-formal">
      ${encabezadoHoja(tituloDoc, codigo)}
      <div class="hoja-cuerpo hoja-editable" contenteditable="true" spellcheck="true">
        <p>Rancagua, ${formatearFechaLarga(iso)}</p>
        <p><br></p>
      </div>
      ${pieHoja(tituloDoc, codigo)}
    </div>
  `;
}

function abrirPlantillaBlanco() {
  const titulo = document.getElementById('plantillaTitulo').value.trim();
  const html = generarPlantillaBlanco(titulo);
  abrirModalDocumento(html, `LN-${Date.now()}`, nombreArchivoDocumento({ documento: titulo || 'Documento' }));
  const editable = document.querySelector('#hojaDocumentoImprimir .hoja-editable');
  if (editable) {
    // Enter crea párrafos <p> (igual que el resto de los documentos) y el pegado entra como texto simple,
    // para que no se cuele la tipografía ni los colores de Word u otras páginas.
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* sin soporte */ }
    // Tecla Tab = tabulación (Shift+Tab disminuye la sangría), en vez de saltar a otro campo
    editable.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      if (e.shiftKey) { document.execCommand('styleWithCSS', false, true); document.execCommand('outdent'); }
      else insertarTabulacion();
    });
    editable.addEventListener('paste', (e) => {
      e.preventDefault();
      const texto = (e.clipboardData || window.clipboardData).getData('text/plain');
      document.execCommand('insertText', false, texto);
    });
  }
  document.getElementById('barraFormato').style.display = '';
  mostrarToast('Escribe directamente sobre la hoja. Cuando termines, usa Imprimir o Descargar PDF.', 'info');
}

/**
 * Barra de formato de la Plantilla en blanco: negrita, cursiva, subrayado, color
 * (dorado institucional / negro), alineación y listas. Los botones no le quitan el
 * foco ni la selección al texto, y el formato queda como estilo en línea dentro de
 * la hoja, así que sale igual en la impresión y en el PDF.
 */
const barraFormato = document.getElementById('barraFormato');
barraFormato.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });

/** Cambia mayúsculas/minúsculas solo del texto seleccionado, sin perder su formato. */
function cambiarMayusculas(editable, aMayusculas) {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed || !editable.contains(sel.anchorNode)) {
    mostrarToast('Selecciona primero el texto que quieres cambiar.', 'info');
    return;
  }
  const rango = sel.getRangeAt(0);
  const raiz = rango.commonAncestorContainer.nodeType === 3 ? rango.commonAncestorContainer.parentNode : rango.commonAncestorContainer;
  const recorrido = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  const nodos = [];
  while (recorrido.nextNode()) { if (rango.intersectsNode(recorrido.currentNode)) nodos.push(recorrido.currentNode); }
  nodos.forEach((n) => {
    const ini = n === rango.startContainer ? rango.startOffset : 0;
    const fin = n === rango.endContainer ? rango.endOffset : n.nodeValue.length;
    const tramo = n.nodeValue.slice(ini, fin);
    const nuevo = aMayusculas ? tramo.toLocaleUpperCase('es-CL') : tramo.toLocaleLowerCase('es-CL');
    n.nodeValue = n.nodeValue.slice(0, ini) + nuevo + n.nodeValue.slice(fin);
  });
}

/** Sube o baja el tamaño de letra del texto seleccionado (2 px por toque, entre 8 y 48). */
function cambiarTamano(editable, delta) {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed || !editable.contains(sel.anchorNode)) {
    mostrarToast('Selecciona primero el texto que quieres agrandar o achicar.', 'info');
    return;
  }
  const base = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
  const actual = parseFloat(getComputedStyle(base).fontSize) || 13;
  const nuevo = Math.min(48, Math.max(8, Math.round(actual + delta)));
  document.execCommand('styleWithCSS', false, false);
  document.execCommand('fontSize', false, '7'); // el navegador marca el tramo con <font size="7">...
  const spans = [];
  editable.querySelectorAll('font[size="7"]').forEach((f) => { // ...y se cambia por el tamaño exacto
    const span = document.createElement('span');
    span.style.fontSize = nuevo + 'px';
    while (f.firstChild) span.appendChild(f.firstChild);
    f.replaceWith(span);
    spans.push(span);
  });
  if (spans.length) { // se vuelve a seleccionar el texto para poder seguir subiendo o bajando
    const r = document.createRange();
    r.setStartBefore(spans[0]);
    r.setEndAfter(spans[spans.length - 1]);
    sel.removeAllRanges();
    sel.addRange(r);
  }
}

/** Tabulación: un espacio fijo de media pulgada en el punto donde está el cursor. */
function insertarTabulacion() {
  document.execCommand('insertHTML', false, '<span style="display:inline-block;width:0.5in;">&nbsp;</span>');
}

barraFormato.addEventListener('click', (e) => {
  const boton = e.target.closest('button[data-cmd], button[data-accion]');
  if (!boton) return;
  const editable = document.querySelector('#hojaDocumentoImprimir .hoja-editable');
  if (!editable) return;
  const sel = window.getSelection();
  if (!sel.anchorNode || !editable.contains(sel.anchorNode)) editable.focus();
  if (boton.dataset.accion) {
    const a = boton.dataset.accion;
    try {
      if (a === 'mayus') cambiarMayusculas(editable, true);
      else if (a === 'minus') cambiarMayusculas(editable, false);
      else if (a === 'mas') cambiarTamano(editable, 2);
      else if (a === 'menos') cambiarTamano(editable, -2);
      else if (a === 'tab') insertarTabulacion();
    } catch (err) { console.warn('No se pudo aplicar el cambio.', err); }
    return;
  }
  try {
    document.execCommand('styleWithCSS', false, true);
    document.execCommand(boton.dataset.cmd, false, boton.dataset.valor || null);
  } catch (err) { console.warn('No se pudo aplicar el formato.', err); }
});

/**
 * Antes de imprimir o generar el PDF: quita los párrafos vacíos y saltos de línea que
 * quedaron al final del texto. Cuentan como contenido y pueden empujar el pie a una
 * hoja de más (queda una hoja casi en blanco).
 */
function limpiarFinalPlantilla() {
  const editable = document.querySelector('#hojaDocumentoImprimir .hoja-editable');
  if (!editable) return;
  const vacio = (n) => n.nodeType === 3
    ? !n.textContent.trim()
    : (n.nodeType === 1 && !n.textContent.trim() && !n.querySelector('img, table, hr'));
  let ultimo = editable.lastChild;
  while (ultimo && vacio(ultimo) && editable.childNodes.length > 1) {
    editable.removeChild(ultimo);
    ultimo = editable.lastChild;
  }
  // un <br> suelto al final del último párrafo también suma una línea
  const ult = editable.lastElementChild;
  if (ult && ult.lastChild && ult.lastChild.nodeName === 'BR' && ult.textContent.trim()) ult.removeChild(ult.lastChild);
}
document.getElementById('btnAbrirPlantilla').addEventListener('click', abrirPlantillaBlanco);

function renderizarDocsGrid() {
  const grid = document.getElementById('docsGrid');
  grid.innerHTML = '';
  DOCUMENTOS.forEach((doc, indice) => {
    const numero = String(indice + 1).padStart(2, '0');
    const card = document.createElement('div');
    card.className = 'doc-card' + (doc.activo ? '' : ' doc-pendiente');
    card.innerHTML = `
      <div class="doc-card-top">
        <span class="doc-sigla">${doc.sigla}</span>
        ${doc.activo ? '' : '<span class="badge-proximamente">Próximamente</span>'}
      </div>
      <h3>${doc.nombre}</h3>
      <div class="doc-card-botones" style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
        <button type="button" class="btn-secundario btn-vista-previa" ${doc.activo ? '' : 'disabled'}>Vista previa</button>
        <span class="doc-numero-orden" title="Orden de impresión: ${numero} de ${DOCUMENTOS.length}" style="display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; width:26px; height:26px; border-radius:50%; background:#D3BB8C; color:#141213; font-family:'Poppins', sans-serif; font-size:12px; font-weight:700;">${numero}</span>
      </div>
    `;
    if (doc.activo) {
      card.querySelector('.btn-vista-previa').addEventListener('click', async () => {
        if (!PROYECTO_ACTUAL) {
          mostrarToast('Primero busca un cliente por RUT.', 'error');
          return;
        }
        // Se vuelve a leer la cotización vigente en cada vista previa,
        // así siempre sale lo último que se guardó en Cotizaciones.
        const p = await prepararProyectoConCotizacion(PROYECTO_ACTUAL);
        if (doc.requiereCotizacion && !cotizacionDisponible(p, doc)) {
          mostrarToast(
            p.errorCotizacion
              ? 'No pudimos leer la cotización de este proyecto. Intenta de nuevo.'
              : 'Este proyecto todavía no tiene una cotización en el módulo Cotizaciones. Créala ahí y vuelve a intentar.',
            'error'
          );
          return;
        }
        // Cada documento declara qué datos necesita para salir completo,
        // sin líneas en blanco para llenar a lápiz.
        const faltantes = (doc.campos || []).filter(k => esVacio(p.datosEfectivos[k]));
        if (faltantes.length) {
          abrirPanelDatos(faltantes);
          mostrarToast(
            `Para generar "${doc.nombre}" falta: ${faltantes.map(k => CAMPOS_DATOS[k].etiqueta).join(', ')}. Complétalo arriba en "Datos de contrato, abono e instalación", guarda y vuelve a abrirlo.`,
            'error'
          );
          return;
        }
        // generar() puede ser async (el DC lee el catálogo en vivo) o sync (el resto).
        const html = await doc.generar(p);
        abrirModalDocumento(html, `${doc.sigla}-${PROYECTO_ACTUAL.codigo}`, nombreArchivoDocumento({
          documento: doc.nombre,
          cliente: p.cliente || p.lead?.nombre,
          // la versión solo existe en los documentos que salen de la cotización
          version: doc.requiereCotizacionReal ? p.cotizacionReal?.version : undefined,
          // texto que diferencia la opción (ej. "Cubierta de Cuarzo"), solo en los documentos de la cotización
          extra: doc.requiereCotizacionReal ? p.cotizacionReal?.textoArchivo : undefined
        }));
      });
    }
    grid.appendChild(card);
  });
}
renderizarDocsGrid();

// ============================================================
// Encabezado y pie de página reutilizables (misma línea gráfica
// en todos los documentos — igual a las plantillas Word de LINENCE:
// encabezado negro/dorado SOLO en la primera hoja, pie dorado/negro
// con los íconos de contacto SOLO en la última hoja, y marca de agua
// en todas las hojas). El pie repite el mismo título y código del
// encabezado.
// ============================================================
function encabezadoHoja(titulo, codigo) {
  return htmlEncabezado(titulo, codigo);
}

function pieHoja(titulo, codigo) {
  return htmlPie(titulo, codigo);
}

// ============================================================
// CB — Carta de Bienvenida
// ============================================================
function generarCartaBienvenida(p) {
  const nombreCliente = tituloCase(p.cliente) || '____________________';
  const codigo = codigoDocumento('CB', p);

  return `
    <div class="hoja-documento doc-formal">
      ${encabezadoHoja('Carta de Bienvenida', codigo)}
      <div class="hoja-cuerpo">
        <h2>Carta de Bienvenida</h2>
        <p><strong>Estimado(a) Cliente: ${nombreCliente}</strong></p>

        <p>En nombre de todo el equipo de <strong>LINENCE SpA</strong>, queremos agradecer sinceramente la confianza que ha depositado en nosotros para desarrollar un proyecto tan importante para usted.</p>

        <p>Cada espacio que diseñamos y fabricamos representa mucho más que mobiliario. Es el resultado de un proceso en el que combinamos diseño, ingeniería, precisión y dedicación, con el propósito de crear ambientes funcionales, elegantes y duraderos que acompañen a nuestros clientes por muchos años.</p>

        <p>Nuestro compromiso no finaliza con la instalación del proyecto. A partir de este momento, comienza una nueva etapa en la que seguiremos disponibles para brindarle orientación, soporte y acompañamiento cuando lo necesite. La calidad de nuestros productos va de la mano con un servicio postventa responsable y cercano.</p>

        <p>Con el objetivo de facilitar el cuidado de su mobiliario y mantener sus condiciones originales, ponemos a su disposición la presente documentación, la cual forma parte del expediente oficial de su proyecto:</p>

        <ul>
          <li>Portada institucional.</li>
          <li>Carta de Bienvenida.</li>
          <li>Cotización.</li>
          <li>Descripción de la Cotización.</li>
          <li>Comprobante de Recepción de Abono.</li>
          <li>Contrato de Venta e Instalación.</li>
          <li>Manual de Uso y Mantención.</li>
          <li>Certificado de Garantía Comercial.</li>
          <li>Acta de Entrega y Recepción Conforme..</li>
        </ul>

        <p>Le recomendamos conservar estos documentos, ya que contienen información relevante sobre las especificaciones técnicas del proyecto, las condiciones de la garantía comercial y las recomendaciones para la correcta conservación del mobiliario.</p>

        <p>En LINENCE creemos que los mejores proyectos nacen de la confianza, el compromiso y la atención a los detalles. Esa filosofía guía nuestro trabajo en cada etapa del proceso, desde el diseño inicial hasta la entrega final. Esperamos que disfrute plenamente de su nuevo espacio y que este refleje la calidad, funcionalidad y estilo que inspiraron su proyecto.</p>

        <p>Agradecemos nuevamente su preferencia y esperamos seguir acompañándolo en sus futuros proyectos.</p>

        <p>Reciba un cordial saludo.</p>
      </div>
      ${pieHoja('Carta de Bienvenida', codigo)}
    </div>
  `;
}

// ============================================================
// CV — Contrato de Venta e Instalación
// ============================================================
function generarContratoVenta(p) {
  const cot = p.cotizacion || {};
  const nombreCliente = tituloCase(p.cliente) || '____________________';
  const rutCliente = formatearRutVisible(p.rut);
  const domicilioCliente = formatearDireccionSimple(p.direccion);
  const tipoMobiliario = p.tipoProyecto || '____________________';
  const codigo = codigoDocumento('CV', p);
  const fechaContrato = formatearFechaLarga(cot.fechaContrato);
  const total = formatearCLP(cot.total);
  const abonoPct = cot.abonoPorcentaje ?? 60;
  const saldoPct = 100 - abonoPct;
  const plazoDias = cot.plazoDias || 16;
  // Si ya se definió en "Datos de contrato", sale marcada; si no, queda ( ) para marcar en la firma.
  const casillaImagenes = (opcion) => cot.autorizaImagenes === opcion ? '(X)' : '( )';
  // Materiales y colores que el cliente eligió (se registran en el editor de Cotizaciones).
  // Si la cotización no los tiene (proyectos antiguos), queda el texto genérico de siempre.
  const filasMC = filasMaterialesColores(p.cotizacionReal);
  const itemsColorCV = filasMC.length
    ? filasMC.map(f => `<li>${escapeHtml(f.elemento || '—')}: ${escapeHtml(f.material || '—')}${f.acabado ? ' ' + escapeHtml(f.acabado.toLowerCase()) : ''}, color ${escapeHtml(f.color || '—')}${f.codigo ? ' (código ' + escapeHtml(f.codigo) + ')' : ''}.</li>`).join('')
    : '<li>Color: Según muestra aprobada.</li>';

  return `
    <div class="hoja-documento doc-formal">
      ${encabezadoHoja('Contrato de Venta e Instalación', codigo)}
      <div class="hoja-cuerpo">
        <h2>Contrato de Venta e Instalación</h2>
        <p class="hoja-subtitulo">Fabricación e Instalación de ${tipoMobiliario}</p>

        <p><strong>PRIMERA</strong>: <u>COMPARECENCIA</u>. Con fecha ${fechaContrato}, en la ciudad de Rancagua-Chile, comparecen, por una parte, LINENCE SpA, RUN N° 78.446.739-2, con domicilio en Av. Salvador Allende 0131, calle Los Almendros, Local 33, representada por su Gerente General, Maria Carrero Peralta, en adelante "LINENCE". Por otra parte, el cliente, ${nombreCliente}, RUN N° ${rutCliente}, domicilio en ${domicilioCliente}, en adelante "EL CLIENTE".</p>

        <p>Ambas partes acuerdan celebrar el presente Contrato de Venta e Instalación de Mobiliario a Medida, el cual se regirá por las siguientes cláusulas.</p>

        <p><strong>SEGUNDA</strong>: <u>OBJETIVO DEL CONTRATO.</u> LINENCE se obliga a fabricar, suministrar, transportar e instalar un <strong>${tipoMobiliario} fabricado a medida</strong>, conforme a las especificaciones técnicas, planos, renders, cotización y demás antecedentes aprobados por el Cliente.</p>

        <p>El Cliente se obliga a recibir el proyecto y pagar el precio convenido en las condiciones establecidas en este contrato.</p>

        <p><strong>TERCERA</strong>: <u>DOCUMENTOS INTEGRANTES</u>. Forman parte integrante del presente contrato:</p>
        <ul>
          <li>Cotización aceptada.</li>
          <li>Planos aprobados (si existen).</li>
          <li>Renders aprobados (si existen).</li>
          <li>Especificaciones técnicas.</li>
          <li>Ficha Técnica del Proyecto.</li>
          <li>Órdenes de Cambio (si existen).</li>
          <li>Certificado de Garantía Comercial.</li>
          <li>Manual de Uso y Mantención.</li>
          <li>Anexo Técnico.</li>
        </ul>
        <p>En caso de discrepancia, prevalecerá el presente contrato y, posteriormente, los documentos anexos en el orden antes señalado.</p>

        <p><strong>CUARTA:</strong> <u>DESCRIPCIÓN DEL PROYECTO</u>. LINENCE fabricará e instalará un ${tipoMobiliario} con las siguientes características:</p>
        <ul>
          <li>Tipo de mobiliario: ${tipoMobiliario}.</li>
          <li>Fabricación a medida.</li>
          <li>Materiales: Según cotización aprobada.</li>
          ${itemsColorCV}
          <li>Herrajes: Según especificación técnica.</li>
          <li>Cubierta: Según cotización (si aplica).</li>
          <li>Lavamanos: Según cotización (si aplica).</li>
          <li>Grifería: Según cotización (si aplica).</li>
        </ul>
        <p>Cualquier modificación deberá realizarse conforme a la Cláusula XI.</p>

        <p><strong>QUINTA:</strong> <u>PRECIO</u>. El valor total del proyecto asciende a: ${total}. Este valor incluye únicamente los trabajos expresamente indicados en la cotización aceptada. No se consideran trabajos adicionales que no hayan sido presupuestados.</p>

        <p><strong>SEXTA:</strong> <u>FORMA DE PAGO</u>. El Cliente se obliga a pagar el precio del proyecto de la siguiente forma:</p>
        <ul>
          <li>Abono inicial: ${abonoPct} %</li>
          <li>Saldo final: ${saldoPct} %</li>
        </ul>
        <p>Cada pago será respaldado mediante el correspondiente comprobante de Recepción de Abono o documento tributario, según corresponda. El incumplimiento de estas obligaciones podrá dar lugar a la improcedencia de la garantía.</p>

        <p><strong>SÉPTIMA:</strong> <u>PLAZO DE EJECUCIÓN</u>. El plazo estimado para la fabricación e instalación será de <strong>${plazoDias} días hábiles</strong>, contados desde: la recepción del abono inicial; la aprobación definitiva del diseño (cuando corresponda); y la confirmación de disponibilidad del lugar de instalación. Los plazos podrán modificarse por causas no imputables a LINENCE, incluyendo fuerza mayor, retrasos de proveedores o solicitudes de modificación realizadas por el Cliente.</p>

        <p><strong>OCTAVA:</strong> <u>OBLIGACIONES DE LINENCE.</u> LINENCE se compromete a: fabricar el mobiliario conforme a las especificaciones aprobadas; utilizar materiales de calidad; instalar el proyecto mediante personal calificado; mantener informado al Cliente sobre el avance del proyecto; entregar la documentación correspondiente al finalizar la instalación; y otorgar la Garantía Comercial en los términos establecidos en el documento respectivo.</p>

        <p><strong>NOVENA:</strong> <u>OBLIGACIONES DEL CLIENTE.</u> El Cliente se obliga a: pagar el precio convenido; permitir el acceso al inmueble; disponer de un espacio libre para la instalación; contar con instalaciones eléctricas y sanitarias operativas cuando corresponda; revisar el proyecto al momento de la entrega; y firmar el Acta de Entrega y Recepción Conforme, dejando constancia de cualquier observación.</p>

        <p><strong>DÉCIMA</strong>: <u>CONDICIONES DEL LUGAR DE INSTALACIÓN.</u> El Cliente declara que el lugar destinado a la instalación se encontrará en condiciones adecuadas para ejecutar los trabajos contratados, en particular: muros terminados; piso terminado y nivelado; conexiones sanitarias disponibles (si corresponde); conexiones eléctricas disponibles (si corresponde); y área libre de obstáculos. Si estas condiciones no se cumplen, LINENCE podrá reprogramar la instalación sin que ello constituya un incumplimiento contractual.</p>

        <p><strong>DÉCIMA PRIMERA:</strong> <u>MODIFICACIONES DEL PROYECTO.</u> Toda modificación solicitada por el Cliente deberá formalizarse por escrito mediante una Orden de Cambio emitida por LINENCE. Las modificaciones podrán generar variaciones en el precio, el plazo de ejecución, los materiales o las especificaciones técnicas. Ninguna modificación será ejecutada sin la aceptación expresa del Cliente.</p>

        <p><strong>DÉCIMA SEGUNDA:</strong> <u>ENTREGA DEL PROYECTO.</u> Finalizada la instalación, las partes suscribirán el Acta de Entrega y Recepción Conforme. Si existieren observaciones menores que no afecten el uso normal del mobiliario, estas quedarán registradas en el Acta con un plazo acordado para su corrección.</p>

        <p><strong>DÉCIMA TERCERA:</strong> <u>GARANTÍA COMERCIAL.</u> LINENCE otorgará una Garantía Comercial de ${textoGarantia(cot.garantiaMeses)}, contados desde la fecha de recepción conforme del proyecto, de acuerdo con las condiciones establecidas en el Certificado de Garantía Comercial entregado al Cliente. Esta garantía es complementaria y no limita los derechos que la legislación chilena reconoce a los consumidores.</p>

        <p><strong>DÉCIMA CUARTA:</strong> <u>LIMITACIONES.</u> No constituirán incumplimiento contractual: variaciones naturales de color, veta o textura propias de los materiales; tolerancias normales de fabricación e instalación; y cambios producidos por condiciones ambientales o de iluminación.</p>

        <p><strong>DÉCIMA QUINTA</strong>: <u>TERMINACIÓN ANTICIPADA.</u> En caso de que el Cliente decida desistir del proyecto una vez iniciada la fabricación, deberá pagar los costos efectivamente incurridos por LINENCE hasta la fecha de la comunicación, incluyendo materiales adquiridos, trabajos ejecutados y demás gastos directamente asociados al proyecto.</p>

        <p><strong>DÉCIMA SEXTA:</strong> <u>PROTECCIÓN DE DATOS PERSONALES.</u> Los datos proporcionados por el Cliente serán utilizados exclusivamente para la ejecución del proyecto, la gestión administrativa y el servicio postventa, de conformidad con la normativa chilena aplicable.</p>

        <p><strong>DÉCIMA SÉPTIMA:</strong> <u>AUTORIZACIÓN PARA USO DE IMÁGENES.</u> El Cliente manifiesta: ${casillaImagenes('si')} Autorizo a LINENCE a utilizar fotografías del proyecto terminado con fines publicitarios e institucionales, resguardando mi privacidad. ${casillaImagenes('no')} No autorizo dicho uso.</p>

        <p><strong>DÉCIMA OCTAVA:</strong> <u>LEGISLACIÓN APLICABLE Y SOLUCIÓN DE CONTROVERSIAS.</u> El presente contrato se regirá por las leyes de la República de Chile. Las partes procurarán resolver cualquier diferencia mediante negociación directa y de buena fe. Si ello no fuere posible, la controversia será sometida a los tribunales de justicia competentes, sin perjuicio de los derechos que la legislación chilena reconoce al consumidor.</p>

        <p><strong>DÉCIMA NOVENA:</strong> <u>ACEPTACIÓN.</u> Las partes declaran haber leído íntegramente el presente contrato, comprender su contenido y aceptar todas sus cláusulas. Se firma en dos ejemplares de igual tenor y fecha, quedando uno en poder de cada parte.</p>

        <div class="ln-salto-hoja">
          <p><strong>RECEPCIÓN:</strong></p>
          <p>Cliente: ${nombreCliente}</p>
          <p>RUT: ${rutCliente}</p>
          <p>Fecha: ${fechaContrato}</p>
          <div class="espacio-firma"></div>
          <p>Firma: ____________________&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Huella:</p>

          <p><strong>LINENCE SpA:</strong></p>
          <p>Representante: María Carrero Peralta</p>
          <p>RUT: 26.429.618-8</p>
          <p>Fecha: ${fechaContrato}</p>
          <p>Cargo: Gerente General</p>
          <div class="espacio-firma"></div>
          <p>Firma: ____________________&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Huella:</p>
        </div>
      </div>
      ${pieHoja('Contrato de Venta e Instalación', codigo)}
    </div>
  `;
}

// ============================================================
// PT — Portada institucional
// ============================================================
function generarPortada(p) {
  const nombreCliente = tituloCase(p.cliente) || '____________________';
  return `
    <div class="hoja-documento doc-sin-formato doc-portada" style="background:var(--ink); color:#fff; align-items:center; justify-content:center; text-align:center; padding:60px 40px;">
      <img src="assets/img/logo-wordmark-claro.png" alt="Linence" style="height:70px; margin-bottom:26px;">
      <div style="font-size:13px; letter-spacing:0.15em; opacity:0.7; margin-bottom:60px;">FÁBRICA DE MUEBLES MODERNOS</div>
      <div style="font-size:26px; font-weight:600; letter-spacing:0.04em; color:var(--gold); margin-bottom:8px;">DOCUMENTACIÓN</div>
      <div style="font-size:18px; letter-spacing:0.1em; margin-bottom:50px;">DEL PROYECTO</div>
      <div style="font-size:14px; opacity:0.85;">${nombreCliente}</div>
      <div style="font-size:12px; opacity:0.6; margin-top:4px;">Código de Proyecto: ${p.codigo || ''}</div>
    </div>
  `;
}

// ============================================================
// CT — Cotización
// ============================================================
function generarCotizacion(p) {
  // Es el mismo documento que se descarga en el módulo Cotizaciones:
  // el diseño sale de js/documentos-cotizacion.js (fuente única).
  return `<div class="pdf-doc">${htmlCotizacion({
    cotizacion: p.cotizacionReal,
    cliente: datosClienteDocumento(p)
  })}</div>`;
}

// ============================================================
// DC — Descripción de la Cotización
// ============================================================
// Trae su checklist de la cotización real del módulo Cotizaciones
// (p.cotizacionReal, leída en vivo justo antes de abrir la vista
// previa). Usa el mismo formato dorado/negro (clases .pdf-doc /
// .pdf-dc-*) que la plantilla de Cotizaciones, para que sea
// exactamente el mismo documento en los dos módulos.
async function generarDescripcionCotizacion(p) {
  // Se relee el catálogo cada vez, así las opciones nuevas agregadas
  // en Cotizaciones aparecen sin tener que recargar esta página.
  try {
    catalogoDescripcionActivo = await listarCatalogoDescripcionActivo();
  } catch (err) {
    console.error(err);
  }

  return `<div class="pdf-doc">${htmlDescripcion({
    cotizacion: p.cotizacionReal,
    cliente: datosClienteDocumento(p),
    catalogo: catalogoDescripcionActivo
  })}</div>`;
}

// ============================================================
// MU — Manual de Uso y Mantención
// ============================================================
function generarManualUso(p) {
  const cot = p.cotizacion || {};
  const codigo = codigoDocumento('MU', p);
  return `
    <div class="hoja-documento doc-formal">
      ${encabezadoHoja('Manual de Uso y Mantención', codigo)}
      <div class="hoja-cuerpo">
        <h2>Manual de Uso y Mantención del Mobiliario</h2>
        <p class="hoja-subtitulo">Recomendaciones para la conservación y vida útil del proyecto</p>

        <p>Con fecha ${formatearFechaLarga(cot.fechaInstalacion)}, en la ciudad de Rancagua-Chile, se presenta el siguiente manual de uso y mantención del mobiliario siguiendo las políticas internas de LINENCE SpA.</p>

        <p><strong>PRIMERA: OBJETIVO.</strong> El presente Manual de Uso y Mantención tiene por finalidad proporcionar al cliente las recomendaciones necesarias para el correcto uso, limpieza, conservación y mantenimiento del mobiliario fabricado e instalado por LINENCE SpA. La correcta aplicación de estas recomendaciones contribuirá a preservar la funcionalidad, apariencia y vida útil del proyecto, además de facilitar el ejercicio de la garantía comercial otorgada por la empresa. Este manual forma parte de la documentación oficial entregada al cliente y debe conservarse junto con el Contrato de Venta, el Acta de Entrega y el Certificado de Garantía.</p>

        <p><strong>SEGUNDA: ALCANCE.</strong> Las presentes recomendaciones son aplicables a todos los muebles fabricados e instalados por LINENCE SpA, incluyendo, entre otros: cocinas, clósets, walk-in closets, muebles de baño, centros de entretenimiento, home office, muebles de oficina, muebles comerciales, mobiliario a medida y elementos complementarios instalados por LINENCE SpA.</p>

        <p><strong>TERCERA: RECOMENDACIONES GENERALES DE USO.</strong> El mobiliario ha sido diseñado para un uso residencial o comercial normal, según el proyecto contratado. Para preservar su correcto funcionamiento se recomienda: abrir y cerrar puertas y cajones de forma suave, evitando golpes bruscos; no utilizar cajones, puertas o repisas como apoyo para subir personas o soportar cargas distintas a las previstas; evitar impactos con objetos contundentes; no colgar elementos pesados en puertas o cajones; no arrastrar objetos sobre las superficies del mobiliario; y evitar que niños jueguen sobre el mobiliario o utilicen cajones abiertos como escalones.</p>

        <p><strong>CUARTA: LIMPIEZA DEL MOBILIARIO.</strong> Para la limpieza habitual se recomienda utilizar un paño de microfibra o un paño suave ligeramente humedecido, secar inmediatamente cualquier exceso de humedad y utilizar únicamente detergentes neutros o productos de limpieza no abrasivos. No utilizar: virutillas, esponjas metálicas, lijas, cloro concentrado, amoniaco, acetona, solventes industriales, limpiadores en polvo ni productos corrosivos, ya que pueden deteriorar las superficies, afectar las terminaciones y disminuir la vida útil del mobiliario.</p>

        <p><strong>QUINTA: HUMEDAD Y TEMPERATURA.</strong> La madera industrializada y los tableros melamínicos son sensibles a la exposición prolongada a la humedad. Se recomienda secar inmediatamente cualquier derrame de líquidos, no permitir acumulación de agua sobre cubiertas, uniones o cantos, mantener los espacios correctamente ventilados, evitar condensación permanente y reparar oportunamente filtraciones provenientes de techos, muros o instalaciones sanitarias. La exposición continua a humedad excesiva puede producir deformaciones, hinchamiento de tableros, desprendimiento de cantos y deterioro de las terminaciones.</p>

        <p><strong>SEXTA: EXPOSICIÓN AL SOL.</strong> La exposición permanente y directa a la radiación solar puede generar alteraciones naturales en el color, brillo o acabado de determinados materiales. Cuando sea posible, se recomienda utilizar cortinas, persianas o filtros solares. Estas alteraciones corresponden al envejecimiento natural de los materiales y no constituyen un defecto de fabricación.</p>

        <p><strong>SÉPTIMA: BISAGRAS, CORREDERAS Y HERRAJES.</strong> Los sistemas de apertura utilizados por LINENCE SpA. son componentes de precisión. Para prolongar su vida útil: no forzar la apertura más allá del recorrido normal, evitar cierres bruscos, no utilizar puertas o cajones para soportar peso adicional y mantener libres de suciedad las correderas y bisagras. Si se detecta un funcionamiento irregular, se recomienda contactar a LINENCE SpA. antes de intervenir el mecanismo.</p>

        <p><strong>OCTAVA: CARGAS RECOMENDADAS.</strong> Para evitar deformaciones estructurales: distribuir uniformemente el peso sobre repisas y cajones, evitar concentrar cargas excesivas en un solo punto y no sobrepasar la capacidad prevista para cada módulo. Cuando existan muebles destinados a soportar equipos específicos, deberán utilizarse únicamente para dicho propósito.</p>

        <p><strong>NOVENA: ELECTRODOMÉSTICOS Y OTROS ELEMENTOS.</strong> Los electrodomésticos, griferías, lavaplatos, sistemas de iluminación, cubiertas y demás elementos suministrados por terceros deberán utilizarse conforme a las instrucciones entregadas por sus respectivos fabricantes. LINENCE SpA. no es responsable por fallas originadas en dichos productos.</p>

        <p><strong>DÉCIMA: MANTENIMIENTO PREVENTIVO.</strong> Se recomienda efectuar una revisión visual del mobiliario cada seis meses, verificando: nivelación general, correcto cierre de puertas, funcionamiento de cajones, estado de bisagras, estado de correderas, estado de fijaciones visibles y condición de sellos y siliconas, cuando existan. La detección temprana de anomalías contribuye a prolongar la vida útil del proyecto.</p>

        <p><strong>DÉCIMA PRIMERA: RECOMENDACIONES PARA COCINA.</strong> En muebles de cocina se recomienda especialmente: utilizar siempre campana extractora durante la cocción, evitar exposición prolongada al vapor, no apoyar ollas o recipientes calientes directamente sobre superficies no diseñadas para altas temperaturas, limpiar inmediatamente aceites y grasas, y revisar periódicamente posibles filtraciones bajo el lavaplatos.</p>

        <p><strong>DÉCIMA SEGUNDA: RECOMENDACIONES PARA BAÑO.</strong> En mobiliario de baño se recomienda: mantener una adecuada ventilación del recinto, secar las superficies luego de una exposición prolongada al agua, evitar que el agua permanezca acumulada sobre cubiertas o muebles, y revisar periódicamente el estado de sifones, llaves y conexiones sanitarias.</p>

        <p><strong>DÉCIMA TERCERA: INTERVENCIONES.</strong> No se recomienda perforar, desmontar, modificar o trasladar el mobiliario sin autorización de LINENCE SpA. Toda intervención realizada por terceros podrá afectar la estabilidad del proyecto y dejar sin efecto la cobertura establecida en el Certificado de Garantía respecto de los elementos intervenidos.</p>

        <p><strong>DÉCIMA CUARTA: SERVICIO POSVENTA.</strong> Ante cualquier consulta relacionada con el funcionamiento del mobiliario, el cliente podrá contactar a LINENCE SpA. a través de sus canales oficiales. Cuando corresponda, la empresa podrá coordinar una visita técnica para evaluar el requerimiento y determinar la solución más adecuada.</p>

        <p><strong>DÉCIMA QUINTA: DECLARACIÓN DEL CLIENTE.</strong> El cliente declara haber recibido el presente Manual de Uso y Mantención y manifiesta comprender la importancia de seguir las recomendaciones aquí contenidas para preservar las condiciones óptimas del mobiliario instalado.</p>

        <div class="ln-salto-hoja">
          ${tablaDatosProyecto(p)}
        </div>
      </div>
      ${pieHoja('Manual de Uso y Mantención', codigo)}
    </div>
  `;
}

// ============================================================
// CG — Certificado de Garantía Comercial
// ============================================================
function generarCertificadoGarantia(p) {
  const cot = p.cotizacion || {};
  const codigo = codigoDocumento('CG', p);
  return `
    <div class="hoja-documento doc-formal">
      ${encabezadoHoja('Certificado de Garantía Comercial', codigo)}
      <div class="hoja-cuerpo">
        <h2>Certificado de Garantía Comercial</h2>
        <p class="hoja-subtitulo">Fabricación e Instalación de Mobiliario</p>

        <p>Con fecha ${formatearFechaLarga(cot.fechaInstalacion)}, en la ciudad de Rancagua-Chile, se presenta el siguiente Certificado de Garantía Comercial siguiendo las políticas internas de LINENCE SpA.</p>

        <p><strong>PRIMERA: OBJETIVO.</strong> El presente Certificado de Garantía Comercial tiene por objeto establecer las condiciones bajo las cuales LINENCE SpA otorga garantía respecto de los muebles fabricados e instalados por la empresa, definiendo su alcance, cobertura, exclusiones, procedimiento de atención y demás condiciones aplicables. Este documento constituye una garantía comercial voluntaria, independiente del Contrato de Venta o Prestación de Servicios suscrito entre las partes, y regula exclusivamente las obligaciones asumidas por LINENCE en materia de postventa. Su emisión tiene por finalidad otorgar seguridad al cliente respecto de la calidad del trabajo ejecutado y establecer un procedimiento transparente para la atención de eventuales incidencias derivadas de defectos de fabricación o instalación.</p>

        <p><strong>SEGUNDA: DEFINICIONES.</strong> <strong>Empresa:</strong> LINENCE SpA. <strong>Cliente:</strong> Persona natural o jurídica que contrata la fabricación e instalación del proyecto. <strong>Proyecto:</strong> Conjunto de muebles, accesorios y elementos fabricados e instalados por LINENCE conforme al contrato, presupuesto o cotización aceptada. <strong>Defecto de Fabricación:</strong> Falla originada durante el proceso de fabricación que afecte la funcionalidad, resistencia o terminación del mobiliario. <strong>Defecto de Instalación:</strong> Falla atribuible exclusivamente a la ejecución de la instalación realizada por personal autorizado de LINENCE SpA. <strong>Garantía Comercial:</strong> Compromiso voluntario asumido por LINENCE SpA para reparar o reemplazar los elementos cubiertos por este documento, en las condiciones aquí establecidas.</p>

        <p><strong>TERCERA: VIGENCIA DE LA GARANTÍA.</strong> LINENCE SpA otorga una Garantía Comercial de ${textoGarantia(cot.garantiaMeses)}, contados desde la fecha de entrega e instalación conforme del proyecto. La garantía será válida únicamente respecto del cliente que figure en el contrato o documento tributario correspondiente y no será transferible a terceros, salvo autorización expresa y por escrito de LINENCE. La presente garantía es complementaria a los derechos que pudieren corresponder al consumidor conforme a la legislación chilena vigente y, en ningún caso, limita, restringe o sustituye aquellos derechos de carácter irrenunciable.</p>

        <p><strong>CUARTA: ALCANCE DE LA GARANTÍA.</strong> La garantía comprenderá exclusivamente defectos atribuibles a la fabricación o instalación ejecutadas por LINENCE SpA. Entre otros, se considerarán cubiertos: defectos estructurales derivados del proceso de fabricación; desprendimiento de cantos por falla de fabricación; defectos en uniones y ensambles estructurales; desajuste de puertas, cajones o frentes provocado por errores de instalación; fallas en bisagras, correderas, sistemas de apertura o cierre cuya causa sea imputable a la fabricación o instalación; corrección de nivelaciones y alineaciones originadas por una instalación deficiente; y defectos de terminación ocasionados durante el proceso productivo. Verificada la procedencia de la garantía, LINENCE SpA podrá, según corresponda: a) reparar el elemento afectado; b) reemplazar la pieza defectuosa; o c) aplicar la solución técnica que resulte más adecuada. La determinación de la solución corresponderá exclusivamente al criterio técnico de LINENCE SpA.</p>

        <p><strong>QUINTA: EXCLUSIONES DE LA GARANTÍA.</strong> La presente garantía no cubrirá daños o desperfectos ocasionados por: golpes, impactos o accidentes; rayaduras, cortes o perforaciones; uso distinto al previsto para el mobiliario; sobrecarga de peso superior a la capacidad estructural del mueble; humedad excesiva, condensación, filtraciones o inundaciones; incendios, sismos, temporales, fenómenos naturales u otros casos fortuitos o de fuerza mayor; manipulación, desmontaje, traslado o reparación realizada por terceros no autorizados por LINENCE; modificaciones efectuadas por el cliente posteriores a la instalación; instalación de accesorios adicionales no contemplados en el proyecto original; utilización de productos químicos agresivos o elementos abrasivos; exposición permanente y directa a radiación solar; y desgaste normal derivado del uso cotidiano. Asimismo, quedan excluidos de esta garantía los productos suministrados por terceros, tales como: electrodomésticos, lavaplatos, encimeras, hornos, campanas, griferías, artefactos sanitarios, cubiertas de piedra natural, cuarzo, porcelánico u otros materiales similares, sistemas de iluminación y accesorios o componentes de marcas externas. En estos casos será aplicable únicamente la garantía otorgada por el fabricante o proveedor correspondiente.</p>

        <p><strong>SEXTA: OBLIGACIONES DEL CLIENTE.</strong> Para mantener vigente la presente garantía, el cliente deberá: utilizar el mobiliario conforme a su finalidad; mantener condiciones adecuadas de humedad, ventilación y temperatura; limpiar las superficies utilizando únicamente paños suaves y productos de limpieza neutros; evitar el contacto prolongado con agua sobre tableros, cantos y uniones; no efectuar modificaciones sin autorización escrita de LINENCE SpA; y permitir la inspección técnica cuando ésta sea requerida para evaluar una solicitud de garantía. El incumplimiento de estas obligaciones podrá dar lugar a la improcedencia de la garantía.</p>

        <p><strong>SÉPTIMA: PROCEDIMIENTO PARA HACER EFECTIVA LA GARANTÍA.</strong> Toda solicitud deberá realizarse por medio de los canales oficiales de atención de LINENCE SpA. El cliente deberá proporcionar, a lo menos: nombre completo, número de contrato, presupuesto o cotización, dirección del proyecto, descripción detallada del inconveniente y registro fotográfico del defecto observado. Una vez recibida la solicitud, LINENCE SpA acusará recepción y coordinará la evaluación técnica correspondiente.</p>

        <p><strong>OCTAVA: INSPECCIÓN TÉCNICA.</strong> LINENCE SpA podrá efectuar una inspección técnica presencial o remota con el objeto de determinar el origen del desperfecto informado. La procedencia o improcedencia de la garantía será determinada exclusivamente sobre la base del informe emitido por el área técnica de la empresa. La negativa injustificada del cliente a permitir dicha inspección impedirá establecer la causa del desperfecto y podrá dar lugar al rechazo de la solicitud de garantía.</p>

        <p><strong>NOVENA: REPARACIÓN O REEMPLAZO.</strong> Cuando la garantía resulte procedente, LINENCE SpA ejecutará la reparación o reemplazo dentro de un plazo razonable, considerando la complejidad del trabajo, disponibilidad de materiales, fabricación de piezas y programación de instalaciones. Las reparaciones efectuadas bajo garantía no extenderán ni renovarán el plazo original de vigencia.</p>

        <p><strong>DÉCIMA: LIMITACIÓN DE RESPONSABILIDAD.</strong> La responsabilidad de LINENCE SpA se limitará exclusivamente a la reparación, ajuste o reemplazo de los elementos cubiertos por la presente garantía. En ningún caso la empresa responderá por daños indirectos, lucro cesante, pérdida de uso, perjuicios comerciales, daños ocasionados a bienes distintos del mobiliario ni cualquier otra consecuencia derivada de hechos ajenos a su responsabilidad.</p>

        <p><strong>DÉCIMA PRIMERA: LEGISLACIÓN APLICABLE.</strong> El presente Certificado de Garantía se regirá por las leyes de la República de Chile, especialmente por las disposiciones contenidas en el Código Civil, la Ley N.º 19.496 sobre Protección de los Derechos de los Consumidores y las demás normas legales que resulten aplicables. Si alguna disposición de este documento fuere declarada contraria a normas legales de carácter imperativo, dicha circunstancia no afectará la validez de las restantes cláusulas, las cuales continuarán plenamente vigentes.</p>

        <p><strong>DÉCIMA SEGUNDA: ACEPTACIÓN.</strong> Con su firma, el cliente declara: haber recibido el proyecto conforme a lo contratado; haber inspeccionado visualmente el mobiliario instalado; haber recibido las recomendaciones básicas de uso y mantención; y haber leído, comprendido y aceptado íntegramente las condiciones del presente Certificado de Garantía.</p>

        ${tablaDatosProyecto(p)}

        <p><strong>RECEPCIÓN — Cliente:</strong></p>
        <p>Nombre: ${tituloCase(p.cliente)}</p>
        <p>Fecha: ${formatearFechaLarga(cot.fechaInstalacion)}</p>
        <div class="espacio-firma-cg"></div>
        <p>Firma: ____________________&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Huella:</p>

        <p><strong>LINENCE SpA:</strong></p>
        <p>Representante: María Carrero Peralta</p>
        <p>Fecha: ${formatearFechaLarga(cot.fechaInstalacion)}&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Cargo: Gerente General</p>
        <div class="espacio-firma-cg"></div>
        <p>Firma: ____________________&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Huella:</p>
      </div>
      ${pieHoja('Certificado de Garantía Comercial', codigo)}
    </div>
  `;
}

// ============================================================
// ER — Acta de Entrega y Recepción Conforme
// ============================================================
function generarActaEntrega(p) {
  const cot = p.cotizacion || {};
  const codigo = codigoDocumento('ER', p);
  const numeroCotizacion = cot.numero || codigoDocumento('CT', p);
  // Solo si la cotización tiene materiales y colores registrados, se agrega al control
  // el punto para que el cliente verifique lo recibido contra lo que eligió.
  const hayMaterialesColores = filasMaterialesColores(p.cotizacionReal).length > 0;

  const checklist = (items) => items.map(i => `<li>☐ ${i}</li>`).join('');

  return `
    <div class="hoja-documento doc-formal">
      ${encabezadoHoja('Acta de Entrega y Recepción Conforme', codigo)}
      <div class="hoja-cuerpo">
        <h2>Acta de Entrega y Recepción Conforme</h2>
        <p class="hoja-subtitulo">Proyecto de Fabricación e Instalación de Mobiliario</p>

        <p><strong>PRIMERA</strong>: <u>OBJETO</u>. La presente acta tiene por objeto dejar constancia de la entrega formal del proyecto ejecutado por LINENCE SpA, acreditando que el cliente recibió el mobiliario fabricado e instalado conforme a las condiciones pactadas, luego de efectuar la inspección correspondiente. Asimismo, este documento registra las observaciones efectuadas durante la entrega, los compromisos asumidos por las partes, cuando corresponda, y la conformidad final del cliente. La presente Acta forma parte del expediente oficial del proyecto y complementa el Contrato de Venta e Instalación, el Certificado de Garantía Comercial, el Manual de Uso y Mantención y Descripción de la Cotización.</p>

        <p><strong>SEGUNDA</strong>: <u>IDENTIFICACIÓN DEL PROYECTO.</u></p>
        <p>
          Código del Proyecto: ${p.codigo || '—'}<br>
          Cliente: ${tituloCase(p.cliente)}<br>
          RUT: ${formatearRutVisible(p.rut)}<br>
          Proyecto: ${p.tipoProyecto || '—'}<br>
          Dirección de Instalación: ${formatearDireccionSimple(p.direccion)}<br>
          Contrato / Cotización: ${numeroCotizacion}<br>
          Fecha de Instalación: ${formatearFechaLarga(cot.fechaInstalacion)}<br>
          Hora de Inicio: ${cot.horaInicio || '____'} Hrs&nbsp;&nbsp;&nbsp; Hora de Término: ${cot.horaTermino || '____'} Hrs
        </p>

        <p><strong>TERCERA</strong>: <u>PERSONAL RESPONSABLE.</u></p>
        <p><strong>Por LINENCE SpA:</strong><br>
        Jefe de Proyecto: María Carrero Peralta.<br>
        Instalador Responsable: ${escapeHtml(cot.instalador)}.</p>
        <p><strong>Por el Cliente:</strong><br>
        Persona que recibe el proyecto: ${tituloCase(p.cliente)}<br>
        Relación con el Cliente: ${escapeHtml(cot.relacionCliente)}</p>

        <p><strong>CUARTA:</strong> <u>VERIFICACIÓN DEL PROYECTO</u>. Se deja constancia de que el cliente realizó una inspección visual y funcional del proyecto junto al representante de LINENCE.</p>
        <p><strong>Control de Verificación</strong></p>
        <ul>${checklist(['Dimensiones conforme al proyecto.', 'Nivelación del mobiliario.', 'Correcta fijación de módulos.', 'Funcionamiento de puertas.', 'Funcionamiento de cajones.', 'Regulación de bisagras.', 'Funcionamiento de correderas.', 'Terminaciones revisadas.', 'Cantos inspeccionados.', 'Cubiertas instaladas correctamente.', ...(hayMaterialesColores ? ['Materiales y colores conforme a lo elegido en la Descripción de Cotización.'] : []), 'Sellos y siliconas revisados.', 'Limpieza final realizada.', 'Área de trabajo entregada en condiciones adecuadas.'])}</ul>

        <p><strong>QUINTA:</strong> <u>ELEMENTOS ENTREGADOS.</u> Se deja constancia de la entrega de los siguientes elementos:</p>
        <ul>${checklist(['Llaves.', 'Controles remotos.', 'Accesorios adicionales.', 'Repuestos (si aplica).', ...(cot.otrosElementos ? [`Otros: ${escapeHtml(cot.otrosElementos)}`] : [])])}</ul>

        <p><strong>SEXTA:</strong> <u>DOCUMENTACIÓN ENTREGADA.</u> El cliente declara haber recibido los siguientes documentos:</p>
        <ul>${checklist(['Contrato de Venta e Instalación.', 'Descripción de Fabricación e Instalación de Mobiliario.', 'Certificado de Garantía Comercial.', 'Manual de Uso y Mantención.', 'Acta de Entrega y Recepción Conforme.'])}</ul>

        <p><strong>SÉPTIMA:</strong> <u>OBSERVACIONES.</u> ${cot.observaciones ? escapeHtml(cot.observaciones) : '☐ Se deja constancia de que el proyecto fue recibido sin observaciones.'}</p>

        <p><strong>OCTAVA:</strong> <u>COMPROMISOS PENDIENTES (SI APLICA).</u> ☐ No existen trabajos pendientes al momento de la entrega.</p>

        <p><strong>NOVENA:</strong> <u>DECLARACIÓN DE RECEPCIÓN CONFORME.</u> El Cliente declara que: recibió el proyecto objeto del contrato; realizó una inspección visual y funcional del mobiliario instalado; recibió las explicaciones necesarias respecto del uso y mantención del proyecto; recibió la documentación indicada en esta acta; y conoce el procedimiento para solicitar servicio postventa y hacer efectiva la Garantía Comercial cuando corresponda. La firma de esta Acta acredita la recepción del proyecto en el estado observado al momento de la entrega, sin perjuicio de los derechos que la legislación chilena reconoce al consumidor respecto de defectos que puedan manifestarse con posterioridad.</p>

        <p><strong>DÉCIMA</strong>: <u>REGISTRO FOTOGRÁFICO.</u> Se deja constancia de que LINENCE SpA podrá incorporar al expediente técnico fotografías del proyecto terminado como respaldo de la entrega, respetando la confidencialidad del cliente. Autorización para uso de imágenes con fines corporativos: ☐ Sí autorizo. ☐ No autorizo.</p>

        <p><strong>DÉCIMA PRIMERA:</strong> <u>LEGISLACIÓN APLICABLE.</u> La presente Acta se regirá por las leyes de la República de Chile, especialmente por las disposiciones del Código Civil, la Ley N.º 19.496 sobre Protección de los Derechos de los Consumidores y las demás normas legales que resulten aplicables.</p>

        <p><strong>DÉCIMA SEGUNDA:</strong> <u>FIRMAS.</u> Con su firma, las partes declaran que la información contenida en la presente Acta es fiel expresión de lo ocurrido durante la entrega del proyecto.</p>

        <p><strong>CLIENTE</strong></p>
        <p>Nombre: ${tituloCase(p.cliente)}</p>
        <p>RUT: ${formatearRutVisible(p.rut)}</p>
        <p>Fecha: ${formatearFechaLarga(cot.fechaInstalacion)}</p>
        <div class="espacio-firma"></div>
        <p>Firma: ____________________&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Huella:</p>

        <p><strong>POR LINENCE SpA</strong></p>
        <p>Representante: María Carrero Peralta</p>
        <p>Cargo: Gerente General</p>
        <p>Fecha: ${formatearFechaLarga(cot.fechaInstalacion)}</p>
        <div class="espacio-firma"></div>
        <p>Firma: ____________________&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Huella:</p>
      </div>
      ${pieHoja('Acta de Entrega y Recepción Conforme', codigo)}
    </div>
  `;
}

// ============================================================
// RA — Comprobante de Recepción de Abono
// ============================================================
function generarComprobanteAbono(p) {
  const cot = p.cotizacion || {};
  const codigo = codigoDocumento('RA', p);
  const numeroCotizacion = cot.numero || codigoDocumento('CT', p);

  return `
    <div class="hoja-documento doc-formal">
      ${encabezadoHoja('Recepción Abono', codigo)}
      <div class="hoja-cuerpo">
        <h2>Comprobante de Recepción de Abono</h2>
        <p class="hoja-subtitulo">${p.tipoProyecto || 'Fabricación a medida'}</p>

        <p>Con fecha ${formatearFechaLarga(cot.fechaPago)}, en la ciudad de Rancagua-Chile, se presenta el siguiente comprobante de recepción de abono, siguiendo las políticas internas de LINENCE SpA.</p>

        <p><strong>I. INFORMACIÓN DEL DOCUMENTO</strong><br>Código del Proyecto: ${p.codigo || '—'}</p>

        <p><strong>II. DATOS DEL CLIENTE</strong><br>
        Nombre o Razón Social: ${tituloCase(p.cliente)}<br>
        Rut: ${formatearRutVisible(p.rut)}<br>
        Dirección: ${formatearDireccionSimple(p.direccion)}<br>
        Teléfono: ${p.telefono || '—'}<br>
        Correo: ${(p.email || '').toLowerCase() || '—'}</p>

        <p><strong>III. INFORMACIÓN DEL PROYECTO</strong><br>
        Nombre del Proyecto: ${p.tipoProyecto || '—'}<br>
        Dirección de Instalación: ${formatearDireccionSimple(p.direccion)}<br>
        N° de Cotización: ${numeroCotizacion}</p>

        <p><strong>IV. DETALLE DEL ABONO RECIBIDO</strong><br>
        Monto abonado: ${formatearCLP(cot.abonoMonto)}<br>
        Porcentaje de Abono Recibido: ${cot.total ? Math.round(cot.abonoMonto / cot.total * 100) : (cot.abonoPorcentaje ?? 60)}%<br>
        Monto Total del Proyecto: ${formatearCLP(cot.total)}</p>

        <p><strong>V. MEDIO DE PAGO</strong><br>
        Medio: ${escapeHtml(cot.medioPago)}<br>
        Banco: ${escapeHtml(cot.banco)}<br>
        Fecha del Pago: ${formatearFechaLarga(cot.fechaPago)}</p>

        <p><strong>Los pagos fueron realizados a la siguiente cuenta de:</strong><br>
        LINENCE SPA<br>78.446.739-2<br>Banco de Chile<br>Cuenta Corriente<br>00-200-30432-01<br>pagos@linence.cl</p>

        <p><strong>VI. DESTINO DEL ABONO</strong><br>
        El monto recibido será imputado al proyecto indicado en este comprobante. Este documento acredita la recepción administrativa del abono y no reemplaza la boleta o factura que corresponda emitir conforme a la legislación tributaria chilena.</p>

        <p><strong>VII. OBSERVACIONES</strong><br>${cot.observaciones ? escapeHtml(cot.observaciones) : 'Sin observaciones.'}</p>

        <p><strong>VIII. DECLARACIÓN</strong><br>
        LINENCE SpA deja constancia de haber recibido el monto indicado, el cual será imputado al proyecto señalado. El saldo pendiente deberá pagarse conforme al contrato o cotización aceptada.</p>

        <p><strong>IX. FIRMA</strong><br>
        Linence SpA<br>Representante: María Lourdes Carrero Peralta<br>Cargo: Gerente General<br>Firma: María Carrero</p>
      </div>
      ${pieHoja('Recepción Abono', codigo)}
    </div>
  `;
}

// ============================================================
// TP — Tarjeta de Servicio Postventa
// ============================================================
function generarTarjetaPostventa() {
  return `
    <div class="hoja-documento doc-sin-formato" style="min-height:auto; align-items:center; justify-content:center; padding:60px 30px; gap:30px; flex-direction:row; flex-wrap:wrap;">
      <div style="border:2px solid var(--gold); border-radius:6px; padding:30px 26px; width:280px; text-align:center;">
        <img src="assets/img/logo-wordmark-oscuro.png" onerror="this.src='assets/img/logo-wordmark-claro.png'; this.style.background='var(--ink)'; this.style.padding='6px'" alt="Linence" style="height:36px; margin-bottom:16px;">
        <div style="font-size:16px; font-weight:700; color:var(--ink);">SERVICIO POSTVENTA</div>
        <div style="font-size:13px; color:var(--gold); font-style:italic; margin-top:6px;">Siempre cerca de usted</div>
      </div>
      <div style="border:2px solid var(--gold); border-radius:6px; padding:30px 26px; width:280px; text-align:center;">
        <img src="assets/img/logo-wordmark-oscuro.png" onerror="this.src='assets/img/logo-wordmark-claro.png'; this.style.background='var(--ink)'; this.style.padding='6px'" alt="Linence" style="height:44px; margin-bottom:6px;">
        <div style="font-size:10px; letter-spacing:0.12em; opacity:0.6; margin-top:8px;">FÁBRICA DE MUEBLES MODERNOS</div>
      </div>
    </div>
  `;
}

// ============================================================
// EG — Tarjeta de Evaluación en Google
// ============================================================
function generarTarjetaEvaluacionGoogle(p) {
  // TODO: reemplazar por el link real de reseñas de Google de Linence.
  const linkResena = 'https://g.page/r/REEMPLAZAR-CON-TU-LINK/review';
  const qr = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(linkResena)}`;

  return `
    <div class="hoja-documento doc-sin-formato" style="min-height:auto; align-items:center; justify-content:center; padding:50px 30px; gap:24px; flex-direction:row; flex-wrap:wrap;">
      <div style="border:2px solid var(--gold); border-radius:6px; padding:26px; width:300px;">
        <div style="font-weight:700; font-size:14px; color:var(--ink); margin-bottom:10px;">TU OPINIÓN ES PARTE DE NUESTRA ESENCIA</div>
        <p style="font-size:12px;">Gracias por confiar en <strong>LINENCE.</strong> Queremos conocer tu experiencia y seguir entregando una atención de excelencia.</p>
        <img src="${qr}" alt="QR reseña Google" style="display:block; margin:10px auto;">
        <div style="text-align:center; font-size:12px;"><span style="color:var(--gold); font-weight:700;">EVALÚANOS</span> EN <span style="color:var(--gold); font-weight:700;">GOOGLE</span></div>
        <div style="text-align:center; color:var(--gold); font-size:16px; letter-spacing:3px;">★★★★★</div>
        <p style="text-align:center; font-size:11px; opacity:0.75;">Tu reseña nos ayuda a crecer y a llegar a más personas</p>
      </div>
      <div style="border:2px solid var(--gold); border-radius:6px; padding:26px; width:300px;">
        <div style="font-weight:700; font-size:14px; color:var(--ink); margin-bottom:10px;">SERVICIO POSTVENTA</div>
        <p style="font-size:12px;">Nuestro compromiso continúa después de la entrega.</p>
        <p style="font-size:12px;"><strong style="color:var(--gold);">WhatsApp</strong><br>+56 9 5703 9988</p>
        <p style="font-size:12px;"><strong style="color:var(--gold);">Correo electrónico</strong><br>contacto@linence.cl</p>
        <p style="font-size:12px;"><strong style="color:var(--gold);">Sitio web</strong><br>www.linence.cl</p>
        <p style="font-size:12px;"><strong style="color:var(--gold);">Código de Proyecto</strong><br>${p.codigo || '—'}</p>
      </div>
    </div>
  `;
}

// ============================================================
// Tabla de datos del proyecto, reutilizada al pie de MU y CG
// ============================================================
function tablaDatosProyecto(p) {
  const cot = p.cotizacion || {};
  const numeroCotizacion = cot.numero || codigoDocumento('CT', p);
  return `
    <p><strong>DATOS DEL PROYECTO:</strong></p>
    <p>
      Cliente: ${tituloCase(p.cliente)}<br>
      RUT: ${formatearRutVisible(p.rut)}<br>
      Proyecto: ${p.tipoProyecto || '—'}<br>
      Dirección: ${formatearDireccionSimple(p.direccion)}<br>
      Cotización N°: ${numeroCotizacion}<br>
      Fecha de Entrega e Instalación: ${formatearFechaLarga(cot.fechaInstalacion)}<br>
      Vigencia de la Garantía hasta: ${fechaGarantiaHasta(cot.fechaInstalacion, cot.garantiaMeses)}
    </p>
  `;
}

// Exportadas por si más adelante se quieren usar helpers desde otro documento.
export { formatearFechaLarga, fechaGarantiaHasta, textoGarantia, formatearDireccionSimple, formatearCLP, codigoDocumento, tituloCase };

// ============================================================
// Modal de vista previa / descarga / impresión
// ============================================================
const modalDocumento = document.getElementById('modalDocumento');

let NOMBRE_PDF_ACTUAL = ''; // nombre sugerido al guardar el documento abierto como PDF

function abrirModalDocumento(html, nombreArchivoBase, nombrePdf = '') {
  // La barra de formato es solo de la Plantilla en blanco (abrirPlantillaBlanco la vuelve a mostrar)
  const barra = document.getElementById('barraFormato');
  if (barra) barra.style.display = 'none';
  document.getElementById('hojaDocumentoImprimir').innerHTML = html;
  document.getElementById('hojaDocumentoImprimir').dataset.archivo = nombreArchivoBase;
  NOMBRE_PDF_ACTUAL = nombrePdf;
  modalDocumento.classList.add('open');
}
function cerrarModalDocumento() {
  modalDocumento.classList.remove('open');
}
document.getElementById('btnCerrarModalDoc').addEventListener('click', cerrarModalDocumento);
modalDocumento.addEventListener('click', (e) => { if (e.target === modalDocumento) cerrarModalDocumento(); });

/**
 * Antes de abrir el diálogo de impresión se asegura de que Poppins (todos
 * los pesos que usan los documentos) esté realmente cargada. Así el
 * documento impreso o guardado como PDF sale siempre con la letra corporativa.
 */
async function asegurarPoppins() {
  try {
    await Promise.all(['300', '400', '500', '600', '700'].map(w => document.fonts.load(`${w} 13px Poppins`)));
    await document.fonts.ready;
  } catch (err) {
    console.warn('No se pudo confirmar la carga de Poppins antes de imprimir.', err);
  }
}

/**
 * Imprime el documento abierto. Todos los documentos (con encabezado y pie o
 * sin ellos) usan la misma zona de impresión limpia, compartida con
 * Cotizaciones (imprimirDocumentoPdf, en js/documentos-cotizacion.js): ahí se
 * deja el encabezado en la primera hoja, el pie al final de la última y la
 * marca de agua en todas.
 */
async function imprimirDocumentoActual() {
  limpiarFinalPlantilla();
  await asegurarPoppins();
  const documento = document.querySelector('#hojaDocumentoImprimir > *');
  await imprimirDocumentoPdf(documento, NOMBRE_PDF_ACTUAL);
}

document.getElementById('btnImprimirDoc').addEventListener('click', imprimirDocumentoActual);


/**
 * Botón amarillo "Descargar PDF". En computador: impresión del navegador, igual
 * que siempre. En celular: el PDF se genera en el servidor (sin el pie con la
 * ruta, fecha y página que agrega el teléfono). Si el servidor falla, se avisa
 * y queda el botón "Imprimir" como alternativa.
 */
async function descargarPdfDocumentoActual(boton) {
  if (!esCelular()) {
    avisoGuardarPdf();
    return imprimirDocumentoActual();
  }
  const textoOriginal = boton?.textContent;
  if (boton) { boton.disabled = true; boton.textContent = 'Generando PDF…'; }
  mostrarToast('Generando el PDF… puede tardar unos segundos.', 'info');
  let paso = 'preparar'; // para saber en qué etapa falló si hay un problema
  try {
    limpiarFinalPlantilla();
    await asegurarPoppins();
    const documento = document.querySelector('#hojaDocumentoImprimir > *');
    const datos = await prepararDocumentosParaServidor([documento]);
    paso = 'servidor';
    await descargarPdfServidor(datos, NOMBRE_PDF_ACTUAL);
    mostrarToast('PDF listo.');
  } catch (err) {
    console.error('PDF en servidor (' + paso + '):', err);
    mostrarToast(`No se pudo generar el PDF (${paso}: ${err?.code || err?.message || 'error'}). Intenta de nuevo o usa el botón Imprimir.`, 'error');
  } finally {
    if (boton) { boton.disabled = false; boton.textContent = textoOriginal; }
  }
}

/**
 * Aviso al tocar "Descargar PDF". En computador y Android queda igual que
 * siempre. En iPhone/iPad no existe un "destino de impresión", así que se
 * explica el paso real para guardar el PDF.
 */
function avisoGuardarPdf() {
  const esIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  mostrarToast(esIOS
    ? 'Se abrirá la vista de impresión. Para guardar: separa dos dedos sobre la vista previa y toca Compartir → Guardar en Archivos.'
    : 'Elige "Guardar como PDF" en el destino de impresión.', 'info');
}

document.getElementById('btnDescargarDoc').addEventListener('click', () => {
  // "Descargar PDF" pasado a usar la impresión nativa del navegador en
  // vez de html2pdf.js: después de 4 intentos distintos el generador
  // seguía cortando contenido y dejando saltos en blanco en documentos
  // de varias páginas, sin poder reproducir/depurar el motivo acá.
  // El diálogo de impresión con destino "Guardar como PDF" usa la
  // paginación real del navegador — no depende de esa librería.
  descargarPdfDocumentoActual(document.getElementById('btnDescargarDoc'));
});
