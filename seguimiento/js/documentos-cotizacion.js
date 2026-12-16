// ============================================================
// LINENCE — Documentos oficiales de Cotización (fuente única)
// ============================================================
// Aquí vive, UNA sola vez, el diseño del documento "Cotización" (CT)
// y del documento "Descripción de Cotización" (DC). Lo importan:
//   - cotizaciones.js  (módulo Cotizaciones)
//   - documentacion.js (módulo Documentación)
// así los dos módulos generan exactamente el mismo documento y, si
// algún día se cambia el diseño, se cambia solo acá (y en
// css/pdf-documentos.css, que trae los estilos y las reglas de impresión).
//
// FORMATO (igual a las plantillas Word): encabezado solo en la primera hoja,
// pie solo en la última (pegado al borde inferior), marca de agua en todas
// las hojas, y todo alineado al mismo margen lateral. Ver css/pdf-documentos.css.
//
// Las funciones htmlCotizacion / htmlDescripcion devuelven el HTML
// INTERNO de un contenedor con clase "pdf-doc"; quien las use pone
// ese contenedor (<div class="pdf-doc">…</div>).
//
// Parámetros comunes:
//   cotizacion → documento de la colección "cotizaciones" tal como está en Firestore
//   cliente    → { nombre, telefono, rut, direccion }  (el Lead; la dirección puede
//                ser el objeto estructurado del lead o un texto)

// ---------- Helpers de formato ----------

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function formatearMoneda(numero) {
  return '$' + (numero || 0).toLocaleString('es-CL');
}

/** Formato corto DD-MM-AA. */
function formatearFechaCorta(fecha) {
  const d = String(fecha.getDate()).padStart(2, '0');
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const a = String(fecha.getFullYear()).slice(-2);
  return `${d}-${m}-${a}`;
}

/**
 * Fecha que muestran la Cotización ("Fecha de cotización") y la Descripción
 * ("Con fecha ..."): la que se elige en "Válida desde" del editor, que es
 * también desde donde cuentan los días hábiles de entrega. Así, una cotización
 * armada el sábado 10 y enviada el lunes 12 puede mostrar el 12. Si la
 * cotización no trae esa fecha (muy antiguas), se usa la de creación.
 */
function fechaDelDocumento(cotizacion) {
  if (cotizacion?.validaDesde) {
    const f = new Date(cotizacion.validaDesde + 'T00:00:00');
    if (!isNaN(f.getTime())) return formatearFechaCorta(f);
  }
  return formatearFechaCorta(cotizacion?.creadoEn?.toDate?.() || new Date());
}

/** Arma "02 al 04-10-26" a partir de dos fechas tipo input date (AAAA-MM-DD). */
function formatearRangoFechas(inicio, fin) {
  if (!inicio && !fin) return '—';
  const fechaInicio = inicio ? new Date(inicio + 'T00:00:00') : null;
  const fechaFin = fin ? new Date(fin + 'T00:00:00') : null;
  if (fechaInicio && fechaFin) {
    return `${String(fechaInicio.getDate()).padStart(2, '0')} al ${formatearFechaCorta(fechaFin)}`;
  }
  return formatearFechaCorta(fechaInicio || fechaFin);
}

const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function capitalizar(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/** Arma "12 de Octubre del 2026" a partir de un objeto Date. */
function formatearFechaLarga(fecha) {
  return `${fecha.getDate()} de ${capitalizar(MESES_LARGOS[fecha.getMonth()])} del ${fecha.getFullYear()}`;
}

/** Arma "12 al 14 de Octubre del 2026" a partir de dos fechas tipo input date (AAAA-MM-DD). */
function formatearRangoFechasLargo(inicio, fin) {
  if (!inicio && !fin) return '—';
  const fechaInicio = inicio ? new Date(inicio + 'T00:00:00') : null;
  const fechaFin = fin ? new Date(fin + 'T00:00:00') : null;
  if (fechaInicio && fechaFin) {
    const mismoMesYAnio = fechaInicio.getMonth() === fechaFin.getMonth() && fechaInicio.getFullYear() === fechaFin.getFullYear();
    if (mismoMesYAnio) {
      return `${fechaInicio.getDate()} al ${fechaFin.getDate()} de ${capitalizar(MESES_LARGOS[fechaFin.getMonth()])} del ${fechaFin.getFullYear()}`;
    }
    return `${fechaInicio.getDate()} de ${capitalizar(MESES_LARGOS[fechaInicio.getMonth()])} al ${fechaFin.getDate()} de ${capitalizar(MESES_LARGOS[fechaFin.getMonth()])} del ${fechaFin.getFullYear()}`;
  }
  return formatearFechaLarga(fechaInicio || fechaFin);
}

/** Cuenta los días hábiles (lunes a viernes, sin descontar feriados) entre dos fechas tipo input date, ambas incluidas. */
function diasHabilesEntre(inicio, fin) {
  if (!inicio || !fin) return null;
  const cursor = new Date(inicio + 'T00:00:00');
  const fechaFin = new Date(fin + 'T00:00:00');
  if (cursor > fechaFin) return null;
  let contador = 0;
  while (cursor <= fechaFin) {
    const dia = cursor.getDay(); // 0 = domingo, 6 = sábado
    if (dia !== 0 && dia !== 6) contador++;
    cursor.setDate(cursor.getDate() + 1);
  }
  return contador;
}

/** Texto "3 días hábiles" / "1 día hábil" a partir del conteo. */
function textoDiasHabiles(cantidad) {
  if (cantidad === null || cantidad === undefined) return '—';
  return `${cantidad} día${cantidad === 1 ? '' : 's'} hábil${cantidad === 1 ? '' : 'es'}`;
}

/** Suma N días de calendario (no hábiles) a una fecha tipo input date; devuelve un Date. */
function sumarDiasCalendario(fechaStr, dias) {
  const f = new Date(fechaStr + 'T00:00:00');
  f.setDate(f.getDate() + dias);
  return f;
}

/** Arma "Calle Número, Sector - Comuna" a partir del objeto dirección estructurado del lead. */
function formatearDireccion(direccion) {
  if (!direccion) return '—';
  if (typeof direccion === 'string') return direccion.toLocaleUpperCase('es-CL');
  const partes = [];
  if (direccion.calle || direccion.numero) {
    partes.push([direccion.calle, direccion.numero].filter(Boolean).join(' '));
  }
  const zona = [direccion.sector, direccion.comuna].filter(Boolean).join(' - ');
  if (zona) partes.push(zona);
  return partes.join(', ').toLocaleUpperCase('es-CL') || '—';
}

/**
 * Las versiones de una cotización comparten el mismo número (CT-COC-00023). Para que dos
 * PDF distintos no salgan con el mismo código, toda versión lleva su sufijo:
 * "CT-COC-00023 · V1", "CT-COC-00023 · V2"… La Descripción va de la mano con cada
 * cotización, así que usa la misma versión: "DC-COC-00023 · V1", "DC-COC-00023 · V2".
 */
export function folioConVersion(folio, version) {
  const v = Number(version);
  return v >= 1 ? `${folio} · V${v}` : String(folio || '');
}

/** "CT-WSP-00002" -> "DC-WSP-00002" */
export function folioDescripcion(numeroCotizacion) {
  return String(numeroCotizacion || '').replace(/^[A-Z]+-/, 'DC-');
}

// ---------- Encabezado y pie (los usan todos los documentos oficiales) ----------

/* Anchos de Poppins Regular (milésimas de em) para los caracteres 32..255.
   Sirven para calcular, sin depender de que la fuente ya esté cargada, si el
   título + código caben en el espacio junto al logo; si no caben, el tamaño
   baja de 16 pt hasta que calcen (los títulos largos, ej. "Acta de Entrega y
   Recepción Conforme"). */
const ANCHOS_POPPINS = [267,298,292,840,622,759,739,159,454,454,486,683,198,551,210,476,628,320,575,589,629,628,635,546,631,630,213,264,555,723,539,524,1013,674,613,772,707,513,504,778,692,246,530,599,432,861,703,786,579,788,608,587,541,675,676,976,621,584,541,423,658,423,629,733,257,676,676,607,676,620,329,676,640,246,248,515,246,1030,640,640,676,676,373,522,364,640,561,820,479,563,455,462,291,462,519,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,500,267,298,665,620,537,595,291,575,314,792,450,461,650,0,509,387,410,686,330,332,247,645,596,212,272,196,436,461,640,675,709,519,674,674,674,674,674,674,900,772,513,513,513,513,246,246,246,246,725,703,786,786,786,786,786,643,786,675,675,675,675,584,579,681,676,676,676,676,676,676,1097,607,620,620,620,620,246,246,246,246,638,640,640,640,640,640,640,657,640,640,640,640,640,563,676,563];

function anchoEnPulgadas(texto, pt) {
  let unidades = 0;
  for (const ch of String(texto)) {
    const c = ch.charCodeAt(0);
    unidades += (c >= 32 && c <= 255) ? ANCHOS_POPPINS[c - 32] : 700;
  }
  return unidades / 1000 * pt / 72;
}

/** Tamaño (pt) del título: 16 pt, o menos si título + código no caben junto al logo. */
function tamanoTituloEncabezado(titulo, folio) {
  const DISPONIBLE = 5.3; // pulgadas entre el margen izquierdo y el logo (con holgura para A4)
  const SEPARACION = 0.23;
  for (let pt = 16; pt > 10; pt -= 0.5) {
    if (anchoEnPulgadas(titulo, pt) + SEPARACION + anchoEnPulgadas(folio, pt) <= DISPONIBLE) return pt;
  }
  return 10;
}

/**
 * Encabezado de la primera hoja: franja negra/dorada, título + código,
 * datos de la empresa y logo. También incluye la marca de agua (que al
 * imprimir se repite en todas las hojas).
 */
export function htmlEncabezado(titulo, folio) {
  const t = String(titulo ?? '').toUpperCase();
  const f = String(folio ?? '');
  const pt = tamanoTituloEncabezado(t, f);
  return `
  <img class="ln-marca-agua" src="assets/img/marca-agua-linence.png" width="720" height="960" alt="">
  <div class="ln-encabezado">
    <svg class="ln-encabezado-fondo" viewBox="209550 0 7772400 1185641" preserveAspectRatio="none" aria-hidden="true">
      <rect x="114300" y="444500" width="7760598" height="741141" fill="#D6A52C"/>
      <polygon points="8216486,1179830 5825420,1179830 4498016,441280 0,441280 0,0 8216486,0" fill="#141213"/>
    </svg>
    <div class="ln-titulo-fila" style="font-size:${pt}pt">
      <span class="ln-titulo">${escapeHtml(t)}</span><span class="ln-codigo">${escapeHtml(f)}</span>
    </div>
    <div class="ln-datos-empresa">
      <div class="ln-fila-rut"><span>LINENCE SpA.</span><span>RUT: 78.446.739-2</span></div>
      <div>DIRECCIÓN: Av. Salvador Allende 0131, calle Los Almendros, Local 33</div>
      <div>CORREO ELECTRÓNICO: contacto@linence.cl</div>
    </div>
    <img class="ln-logo" src="assets/img/logo-encabezado.png" width="162" height="95" alt="LINENCE">
  </div>
`;
}

/**
 * Pie de la última hoja: franja dorada/negra con los datos de contacto, y el
 * MISMO título y código del encabezado. El bloque .ln-espacio-pie lo usa JS
 * (prepararAlturasParaImprimir) para dejar el pie pegado al borde inferior.
 * @param {string} contenidoFijo HTML opcional que queda anclado justo ENCIMA
 *   del pie institucional (ej. el cuadro de notas y totales de la Cotización):
 *   se pega al fondo de la última hoja junto con el pie, no queda "suelto"
 *   más arriba. Debe tener class="pdf-pie" (o la que corresponda) para que
 *   prepararAlturasParaImprimir lo excluya del cuerpo normal y sume su alto
 *   al del pie al calcular el espacio.
 */
export function htmlPie(titulo = '', folio = '', contenidoFijo = '', { marcarEspacio = false } = {}) {
  // marcarEspacio: solo la Cotización. Al imprimir, el espacio vacío entre la tabla de ítems y el
  // cuadro de notas se enmarca y se rellena con "ESPACIO NO UTILIZABLE" (ver pdf-documentos.css),
  // para que nadie agregue ítems a mano en la cotización impresa.
  return `
  <div class="ln-espacio-pie${marcarEspacio ? ' ln-espacio-marcado' : ''}"></div>
  ${contenidoFijo}
  <div class="ln-pie">
    <svg class="ln-pie-fondo" viewBox="221932 0 7772400 1644650" preserveAspectRatio="none" aria-hidden="true">
      <rect x="393700" y="355600" width="7760335" height="707390" fill="#141213"/>
      <polygon points="0,0 2391005,0 3718400,1000900 8216265,1000900 8216265,1644650 0,1644650" fill="#D6A52C"/>
    </svg>
    <img class="ln-pie-web" src="assets/img/pie-web.png" alt="">
    <img class="ln-pie-redes" src="assets/img/pie-redes.png" alt="">
    <img class="ln-pie-whatsapp" src="assets/img/pie-whatsapp.png" alt="">
    <span class="ln-pie-texto ln-pie-t1">Linence.cl</span>
    <span class="ln-pie-texto ln-pie-t2">Linence.cl</span>
    <span class="ln-pie-texto ln-pie-t3">+56 9 5703 9988</span>
    <span class="ln-pie-codigo">${escapeHtml(folio)}</span>
    <span class="ln-pie-titulo">${escapeHtml(String(titulo ?? '').toUpperCase())}</span>
  </div>
`;
}

// ---------- Nota – Alcance del servicio (según tipo de proyecto) ----------
// Va dentro del bloque anclado al fondo de la Cotización, justo ENCIMA del
// recuadro negro de vigencia y montos. La clave es el código de tipo de
// proyecto (COC, CLO, VAN...). Mismo esquema de redacción en todos los textos.
const NOTA_ALCANCE_TITULO = 'ALCANCE DEL SERVICIO:';
const NOTA_ALCANCE_FINAL = 'Todo servicio adicional que no esté expresamente indicado en la cotización deberá ser evaluado y cotizado por separado.';
const NOTAS_ALCANCE = {
  COC: 'El valor cotizado contempla la fabricación e instalación de los muebles de cocina especificados en la cotización. No incluye el retiro ni desmontaje de mobiliario existente, instalación de encimera, lavaplatos, horno u otros artefactos y accesorios, trabajos de gasfitería, conexiones eléctricas y agua, reparaciones de muros ni obras de remodelación.',
  CLO: 'El valor cotizado contempla la fabricación e instalación del clóset especificado en la cotización. No incluye el retiro de mobiliario existente, reparaciones o modificaciones de muros y pisos, trabajos de albañilería, instalaciones eléctricas ni modificaciones estructurales del espacio.',
  VAN: 'El valor cotizado contempla la fabricación e instalación del vanitorio especificado en la cotización. No incluye el retiro del mobiliario existente, la instalación de lavamanos, grifería, sifón u otros accesorios, conexiones o modificaciones de gasfitería, electricidad y agua, reparaciones de muros ni trabajos de remodelación.',
  CEN: 'El valor cotizado contempla la fabricación e instalación del centro de entretenimiento especificado en la cotización. No incluye el retiro de mobiliario existente, instalaciones eléctricas, canalización de cables, reparaciones o modificaciones de muros ni trabajos de remodelación.',
  WAL: 'El valor cotizado contempla la fabricación e instalación del walking closet especificado en la cotización. No incluye el retiro de mobiliario existente, reparaciones o modificaciones de muros y pisos, trabajos de albañilería, instalaciones eléctricas ni iluminación, ni modificaciones estructurales del espacio.',
  OFI: 'El valor cotizado contempla la fabricación e instalación del mobiliario corporativo especificado en la cotización. No incluye el retiro de mobiliario existente, instalaciones eléctricas, canalización de cables ni conexiones de datos, reparaciones o modificaciones de muros ni trabajos de remodelación.',
  LOC: 'El valor cotizado contempla la fabricación e instalación del mobiliario comercial especificado en la cotización. No incluye el retiro de mobiliario existente, instalaciones eléctricas ni de iluminación, letreros, equipamiento o artefactos, reparaciones o modificaciones de muros y pisos ni trabajos de remodelación.',
  MIX: 'El valor cotizado contempla la fabricación e instalación de los muebles especificados en la cotización. No incluye el retiro de mobiliario existente, instalación de artefactos y accesorios, conexiones eléctricas, de gasfitería ni de agua, reparaciones o modificaciones de muros y pisos ni trabajos de remodelación.',
};
NOTAS_ALCANCE.OTR = NOTAS_ALCANCE.MIX;

/** Código de tipo de proyecto: del lead; si falta, del folio (CT-COC-00023); si falta, del texto libre. */
function codigoTipoProyecto(cotizacion, cliente) {
  const directo = String(cliente?.tipoProyectoCodigo || '').toUpperCase();
  if (NOTAS_ALCANCE[directo]) return directo;
  const m = String(cotizacion?.numero || '').match(/^[A-Z]+-([A-Z]+)-\d+/);
  if (m && NOTAS_ALCANCE[m[1]]) return m[1];
  const t = String(cliente?.tipoProyecto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/walk/.test(t)) return 'WAL';
  if (/cocina/.test(t)) return 'COC';
  if (/closet|vestidor/.test(t)) return 'CLO';
  if (/bano|vanitorio|vanity/.test(t)) return 'VAN';
  if (/entretenimiento|\btv\b|rack/.test(t)) return 'CEN';
  if (/oficina|escritorio|corporativ/.test(t)) return 'OFI';
  return 'OTR';
}

// ---------- Bloque "NOTAS" (Cotización) ----------
// Un solo cuadro, anclado al fondo de la última hoja (se mide junto con el pie, así el
// recuadro "ESPACIO NO UTILIZABLE" se ajusta solo). Orden: primero el descuento de la
// asesoría técnica (letras negras) y al final el alcance del servicio (letras rojas).
const NOTA_DESCUENTO_TITULO = 'DESCUENTO DE LA ASESORÍA TÉCNICA:';

function htmlNotas(cotizacion, cliente) {
  const texto = NOTAS_ALCANCE[codigoTipoProyecto(cotizacion, cliente)] || NOTAS_ALCANCE.OTR;
  return `<div class="pdf-notas">
      <p class="pdf-notas-titulo">NOTAS</p>
      <div class="pdf-nota-sub">
        <p class="pdf-nota-sub-titulo">${NOTA_DESCUENTO_TITULO}</p>
        <p>El valor abonado por concepto de visita técnica será descontado en su totalidad del monto final de este presupuesto al momento de ser <strong>aprobado el proyecto</strong>.</p>
      </div>
      <div class="pdf-nota-sub pdf-nota-sub--alcance">
        <p class="pdf-nota-sub-titulo">${NOTA_ALCANCE_TITULO}</p>
        <p>${texto}</p>
        <p>${NOTA_ALCANCE_FINAL}</p>
      </div>
    </div>`;
}

// ---------- CT — Cotización ----------

/**
 * Cuadro de OBSERVACIONES de la Cotización (puntos libres que escribe el staff), justo después de la
 * tabla de ítems. Solo aparece si hay al menos una observación: sin observaciones no se dibuja nada.
 * @param {string[]} [observaciones]
 */
function htmlObservaciones(observaciones) {
  const puntos = (Array.isArray(observaciones) ? observaciones : [])
    .map(o => String(o ?? '').trim())
    .filter(Boolean);
  if (!puntos.length) return '';
  return `<div class="pdf-observaciones">
    <div class="pdf-observaciones-titulo">OBSERVACIONES</div>
    <ul>${puntos.map(o => `<li>${escapeHtml(o)}</li>`).join('')}</ul>
  </div>`;
}

export function htmlCotizacion({ cotizacion, cliente = {} }) {
  const fecha = fechaDelDocumento(cotizacion);

  // "Válida por 7 días, hasta [fecha]" se calcula desde "Válida desde".
  const validaHasta = cotizacion.validaDesde
    ? formatearFechaLarga(sumarDiasCalendario(cotizacion.validaDesde, 7))
    : '—';

  const rangoEntregaLargo = formatearRangoFechasLargo(cotizacion.fechaEntregaInicio, cotizacion.fechaEntregaFin);
  // Si la cotización trae los días hábiles tipeados, se muestran tal cual; si es antigua, se cuentan desde el rango.
  const diasHabiles = textoDiasHabiles(
    (cotizacion.diasHabilesEntrega !== null && cotizacion.diasHabilesEntrega !== undefined)
      ? cotizacion.diasHabilesEntrega
      : diasHabilesEntre(cotizacion.fechaEntregaInicio, cotizacion.fechaEntregaFin)
  );

  const filas = (cotizacion.items || []).map(item => `<tr>
      <td>${escapeHtml(item.codigo)}</td>
      <td>${escapeHtml(item.cantidad)}</td>
      <td>${escapeHtml(String(item.descripcion ?? '').toLocaleUpperCase('es-CL'))}</td>
      <td>${formatearMoneda(item.valorUnitario)}</td>
      <td>${formatearMoneda(item.total)}</td>
    </tr>`).join('');

  // MONTO, DESCUENTO y NETO se muestran siempre. Desde el modelo 'incluido' los valores
  // unitarios ya traen IVA: MONTO − DESCUENTO = valor con IVA, y el NETO + I.V.A. lo desglosan.
  const monto = cotizacion.totalGeneral || 0;
  const descuento = cotizacion.descuento || 0;
  // Sin IVA el neto es la suma de los ítems menos el descuento (también para cotizaciones guardadas antes)
  const neto = cotizacion.aplicaIva
    ? (cotizacion.neto ?? Math.max(0, monto - descuento))
    : Math.max(0, monto - descuento);
  // I.V.A. sigue mostrándose en blanco cuando la cotización no aplica IVA.
  const iva = cotizacion.aplicaIva ? formatearMoneda(cotizacion.ivaMonto) : '';
  const total = cotizacion.aplicaIva ? cotizacion.totalConIva : neto;
  // Sin IVA: el MONTO que se ve es el mismo NETO (y el mismo TOTAL).
  const montoMostrado = cotizacion.aplicaIva ? monto : neto + descuento;

  // cliente.vendedorAsignado en el lead es un uid (select de staff en el CRM);
  // quien llama a htmlCotizacion debe resolverlo antes a un nombre y pasarlo
  // como cliente.vendedorNombre (ver clienteParaPlantilla en cotizaciones.js).
  const vendedor = cliente.vendedorNombre || '—';
  const condiciones = `Abono ${cotizacion.porcentajeAbono || 0}%, saldo pendiente contra entrega`;

  // El cuadro de notas + totales queda anclado al fondo de la última hoja,
  // pegado justo encima del pie institucional (ver htmlPie).
  const porcentajeAbono = Number(cotizacion.porcentajeAbono) || 0;
  const abonoMonto = Number(cotizacion.abono) || 0;
  // Pagos anotados en la cotización: se imprimen solo los que tengan monto.
  const registroCta = Number(cotizacion.registroCta) || 0;
  const abonoRecibido = Number(cotizacion.abonoRecibido) || 0;
  const pagado = registroCta + abonoRecibido;
  const saldoMonto = Math.abs(total - (pagado || abonoMonto));
  const etiquetaSaldo = !pagado ? null : (pagado > total ? 'Saldo a favor' : 'Saldo a pagar');
  const saldoPorcentaje = Math.max(0, 100 - porcentajeAbono);

  const cuadroPie = `
  <div class="pdf-pie">
    ${htmlNotas(cotizacion, cliente)}
    <div class="pdf-pie-fila">
      <div class="pdf-pie-notas">
        <p>Esta cotización de su proyecto es válida por 7 días, hasta ${validaHasta}</p>
        <p>Vendedor: ${escapeHtml(vendedor)}</p>
        <p>Condiciones: ${escapeHtml(condiciones)}</p>
        <p>Cualquier duda o consulta comuníquese con nosotros, estaremos gustoso de atenderlo.</p>
        <p class="pdf-pie-gracias">GRACIAS POR SU PREFERENCIA…!!!</p>
        <div class="pdf-banco">
          <div class="pdf-banco-titulo">CUENTA BANCARIA</div>
          <div class="pdf-banco-cols">
            <div>LINENCE SpA<br>78.446.739-2<br>Banco de Chile</div>
            <div>Cuenta Corriente<br>00-200-30432-01<br>contacto@linence.cl</div>
          </div>
        </div>
      </div>
      <table class="pdf-tabla-totales">
        <tr><th>${cotizacion.modeloIva === 'incluido' && cotizacion.aplicaIva ? 'MONTO C/IVA' : 'MONTO'}</th><td>${formatearMoneda(montoMostrado)}</td></tr>
        <tr><th>DESCUENTO</th><td>${formatearMoneda(descuento)}</td></tr>
        <tr class="pdf-fila-staff"><th>NETO</th><td>${formatearMoneda(neto)}</td></tr>
        <tr class="pdf-fila-staff"><th>I.V.A. 19%</th><td>${iva}</td></tr>
        <tr><th>TOTAL</th><td>${formatearMoneda(total)}</td></tr>
        <tr><th>Abono ${porcentajeAbono}%</th><td>${formatearMoneda(abonoMonto)}</td></tr>
        ${registroCta ? `<tr><th>Registro de Cta</th><td>${formatearMoneda(registroCta)}</td></tr>` : ''}
        ${abonoRecibido ? `<tr><th>Abono recibido</th><td>${formatearMoneda(abonoRecibido)}</td></tr>` : ''}
        <tr><th>${etiquetaSaldo || `Saldo ${saldoPorcentaje}%`}</th><td>${formatearMoneda(saldoMonto)}</td></tr>
      </table>
    </div>
  </div>`;

  return `${htmlEncabezado('Cotización', folioConVersion(cotizacion.numero, cotizacion.version))}

  <table class="pdf-tabla-info">
    <colgroup><col><col style="width:205px;"></colgroup>
    <tr>
      <th>PROYECTO:</th>
      <th style="white-space:nowrap;">FECHA DE COTIZACIÓN:</th>
    </tr>
    <tr>
      <td>${cotizacion.descripcionOpcion ? `<strong>${escapeHtml(cotizacion.descripcionOpcion.toLocaleUpperCase('es-CL'))}</strong>` : escapeHtml(cotizacion.proyecto || '—')}</td>
      <td style="white-space:nowrap;">${fecha}</td>
    </tr>
    <tr>
      <th>FECHA DE ENTREGA:</th>
      <th style="white-space:nowrap;">DÍAS HÁBILES FABRICACIÓN:</th>
    </tr>
    <tr>
      <td>${rangoEntregaLargo}</td>
      <td style="white-space:nowrap;">${diasHabiles}</td>
    </tr>
    <tr>
      <th>CLIENTE:</th>
      <th style="white-space:nowrap;">TELÉFONO:</th>
    </tr>
    <tr>
      <td>${escapeHtml((cliente.nombre || '—').toLocaleUpperCase('es-CL'))}</td>
      <td style="white-space:nowrap;">${escapeHtml(cliente.telefono || '—')}</td>
    </tr>
    <tr>
      <th colspan="2">DIRECCIÓN:</th>
    </tr>
    <tr>
      <td colspan="2">${escapeHtml(formatearDireccion(cliente.direccion))}</td>
    </tr>
    <tr>
      <th colspan="2">FORMA DE PAGO:</th>
    </tr>
    <tr>
      <td colspan="2">${escapeHtml(cotizacion.formaPago || '—')}</td>
    </tr>
  </table>

  <table class="pdf-tabla-items">
    <thead>
      <tr>
        <th>CODIGO</th>
        <th>CANTIDAD</th>
        <th>DESCRIPCIÓN</th>
        <th>VALOR UNITARIO</th>
        <th>TOTAL</th>
      </tr>
    </thead>
    <tbody>${filas}</tbody>
  </table>
${htmlObservaciones(cotizacion.observaciones)}
${htmlPie('Cotización', folioConVersion(cotizacion.numero, cotizacion.version), cuadroPie, { marcarEspacio: true })}`;
}

// ---------- DC — Descripción de Cotización ----------

/**
 * Lista de una categoría del checklist: muestra TODAS las opciones activas
 * del catálogo y resalta en dorado las que están marcadas en la cotización.
 */
function filaChecklist(catalogo, categoria, seleccionIds = []) {
  const opciones = (catalogo || []).filter(o => o.categoria === categoria);
  if (!opciones.length) return '<div class="pdf-dc-item">Sin opciones registradas en el catálogo.</div>';
  return opciones.map(o => `
    <div class="pdf-dc-item ${seleccionIds.includes(o.id) ? 'incluido' : ''}">${escapeHtml(o.nombre)}</div>
  `).join('');
}

/**
 * Filas de "Materiales y colores elegidos" tal como quedaron registradas en la
 * cotización (cotizacion.materialesColores). Si no hay filas (cotizaciones
 * antiguas) devuelve []. También la usan CV y ER, en documentacion.js.
 */
export function filasMaterialesColores(cotizacion) {
  const filas = Array.isArray(cotizacion?.materialesColores) ? cotizacion.materialesColores : [];
  return filas.filter(f => f && (f.elemento || f.material || f.color || f.acabado || f.codigo || f.proveedor));
}

function htmlMaterialesColores(cotizacion) {
  const filas = filasMaterialesColores(cotizacion);
  if (!filas.length) return '';
  // Acabado, código y proveedor son opcionales: su columna solo aparece si alguna fila los tiene.
  const hayAcabado = filas.some(f => f.acabado);
  const hayCodigo = filas.some(f => f.codigo);
  const hayProveedor = filas.some(f => f.proveedor);
  return `
  <p class="pdf-dc-seccion-titulo" style="margin:16px var(--m) 4px;">5. MATERIALES Y COLORES ELEGIDOS POR EL CLIENTE:</p>
  <p class="pdf-dc-nota" style="margin:0 var(--m) 8px;">El Cliente declara haber elegido los siguientes materiales y colores para su proyecto, los cuales se utilizarán en la fabricación.</p>
  <table class="pdf-tabla-info" style="margin-bottom:18px;">
    <thead><tr><th>ELEMENTO</th><th>MATERIAL</th>${hayAcabado ? '<th>ACABADO</th>' : ''}<th>COLOR</th>${hayCodigo ? '<th>CÓDIGO</th>' : ''}${hayProveedor ? '<th>PROVEEDOR</th>' : ''}</tr></thead>
    <tbody>${filas.map(f => `<tr><td>${escapeHtml(f.elemento || '—')}</td><td>${escapeHtml(f.material || '—')}</td>${hayAcabado ? `<td>${escapeHtml(f.acabado || '—')}</td>` : ''}<td>${escapeHtml(f.color || '—')}</td>${hayCodigo ? `<td>${escapeHtml(f.codigo || '—')}</td>` : ''}${hayProveedor ? `<td>${escapeHtml(f.proveedor || '—')}</td>` : ''}</tr>`).join('')}</tbody>
  </table>`;
}

export function htmlDescripcion({ cotizacion, cliente = {}, catalogo = [] }) {
  const fecha = fechaDelDocumento(cotizacion);
  const seleccion = cotizacion.descripcionCotizacion || {};

  // Encabezado solo en la primera hoja y pie solo en la última: el margen superior
  // e inferior de cada hoja lo da @page (ver css/pdf-documentos.css).
  const titulo = 'Descripción de cotización';
  const folio = folioConVersion(folioDescripcion(cotizacion.numero), cotizacion.version);

  return `${htmlEncabezado(titulo, folio)}

  <p class="pdf-dc-heading">DESCRIPCIÓN DE FABRICACIÓN E INSTALACIÓN DE MOBILIARIO A MEDIDA</p>

  <p class="pdf-dc-intro">
    Con fecha ${fecha}, en la ciudad de Rancagua-Chile, se presenta la siguiente descripción de cotización de servicios entre: EL PRESTADOR: LINENCE SpA. Mobiliario a Medida, representada para estos efectos por doña Maria Carrero Peralta, RUT: 26.429.618-8, con domicilio comercial en Av. Salvador Allende 0131, calle Los Almendros, Local 33, en adelante "LINENCE SpA". EL CLIENTE: ${escapeHtml((cliente.nombre || '—').toLocaleUpperCase('es-CL'))}, RUT: ${escapeHtml(cliente.rut || '—')}, con domicilio en ${escapeHtml(formatearDireccion(cliente.direccion))}, en adelante "El Cliente". Ambas partes acuerdan la descripción de la cotización de forma voluntaria a continuación:
  </p>

  <div class="pdf-dc-seccion">
    <p class="pdf-dc-seccion-titulo">1. MATERIALES A UTILIZAR EN LA FABRICACIÓN DE ESTRUCTURA DE MUEBLES Y PUERTAS:</p>
    <p class="pdf-dc-nota">LINENCE SpA. se compromete a ejecutar los trabajos utilizando materiales de primera calidad, de acuerdo a los estándares mínimos de las marcas (Masisa/Arauco Vesto).</p>
    <div class="pdf-dc-lista">${filaChecklist(catalogo, 'materiales', seleccion.materiales)}</div>
  </div>

  <div class="pdf-dc-seccion">
    <p class="pdf-dc-seccion-titulo">2. HERRAJES A UTILIZAR:</p>
    <div class="pdf-dc-lista">${filaChecklist(catalogo, 'herrajes', seleccion.herrajes)}</div>
  </div>

  <div class="pdf-dc-seccion">
    <p class="pdf-dc-seccion-titulo">3. CUBIERTAS:</p>
    <div class="pdf-dc-lista">${filaChecklist(catalogo, 'cubiertas', seleccion.cubiertas)}</div>
  </div>

  <div class="pdf-dc-seccion" style="margin-bottom:18px;">
    <p class="pdf-dc-seccion-titulo">4. ACCESORIOS:</p>
    <div class="pdf-dc-lista">${filaChecklist(catalogo, 'accesorios', seleccion.accesorios)}</div>
  </div>
${htmlMaterialesColores(cotizacion)}
${htmlPie(titulo, folio)}`;
}

// ---------- Impresión / "Guardar como PDF" ----------

const PX_POR_PULGADA = 96;
const ANCHO_HOJA_PX = 8.5 * PX_POR_PULGADA;        // Carta
const ALTO_HOJA_PX = 11 * PX_POR_PULGADA;
const MARGEN_VERTICAL_PX = 0.5 * PX_POR_PULGADA;   // margen de texto arriba y abajo de cada hoja
const ALTO_UTIL_PX = ALTO_HOJA_PX - 2 * MARGEN_VERTICAL_PX;
// Margen de seguridad (px) entre el texto y el pie. Medido con un Chrome real: el
// pie solo tenía 1 px de holgura, y bastaban 2 px de diferencia entre la medición en
// pantalla y la impresión (redondeos, zoom de Windows, versión del navegador) para
// que el pie saltara a una hoja en blanco. Con este margen esa diferencia se absorbe;
// los px que quedan bajo el pie los cubre la franja dorada de .ln-pie::after (CSS).
const MARGEN_SEGURIDAD_PIE_PX = 8;
const ESPACIO_MINIMO_PIE_PX = MARGEN_SEGURIDAD_PIE_PX; // si sobra menos que esto, el pie va a una hoja nueva
// Marco "ESPACIO NO UTILIZABLE" de la Cotización (solo si la plantilla trae .ln-espacio-marcado):
// si el espacio libre mide menos que ESPACIO_MINIMO_MARCO_PX no se dibuja (no cabría ni el marco);
// SEPARACION_MARCO_PX es el aire entre el marco y el cuadro de notas (se descuenta del alto del marco,
// así el pie queda exactamente en el mismo lugar).
const ESPACIO_MINIMO_MARCO_PX = 30;
const SEPARACION_MARCO_PX = 10;         // respaldo si no se puede medir una fila de la tabla
// El aire bajo el marco (sobre el cuadro de notas) mide lo que una fila de la tabla de ítems.
// Arriba del marco NO se suma nada: ya queda de forma natural ~una fila de aire bajo la tabla,
// así el marco queda simétrico (si se sumaba otro aire arriba, bajaba demasiado).
// true = escribe en la consola (F12) los valores medidos; útil si algún documento vuelve a descuadrarse.
const DIAGNOSTICO_PIE = true;
// pdf-pie: el cuadro de notas + totales de la Cotización, que también se ancla
// al fondo de la última hoja (ver htmlPie/htmlCotizacion), igual que el pie.
const NO_ES_CUERPO = ['ln-marca-agua', 'ln-encabezado', 'ln-espacio-pie', 'ln-pie', 'pdf-pie'];

/**
 * Deja el pie pegado al borde inferior de la ÚLTIMA hoja.
 *
 * El navegador no permite "alinear al fondo de la última hoja" solo con CSS,
 * así que se calcula: se arma, fuera de pantalla, una copia del cuerpo del
 * documento dentro de un contenedor con columnas del alto exacto del área de
 * texto de una hoja (el mismo motor de fragmentación que usa la impresión). La
 * posición donde termina el último texto dice cuánto espacio libre queda en la
 * última hoja, y ese espacio (menos el alto del pie) queda en la variable CSS
 * --ln-espacio-pie. Si el pie no cabe en esa hoja, se calcula para que caiga al
 * fondo de una hoja nueva.
 *
 * Debe llamarse con el documento VISIBLE en pantalla (así se puede medir), justo
 * antes de imprimir. Documentos sin encabezado/pie (portada, tarjetas) no se tocan.
 * @param {HTMLElement} plantilla el contenedor del documento (.pdf-doc o .hoja-documento)
 */
export function prepararAlturasParaImprimir(plantilla) {
  if (!plantilla) return;
  const encabezado = plantilla.querySelector('.ln-encabezado');
  const pie = plantilla.querySelector('.ln-pie');
  if (!encabezado || !pie) return;

  // Si existe (ej. Cotización), el cuadro de notas + totales se ancla al
  // fondo junto con el pie: cuenta como parte de lo reservado abajo.
  const bloqueFijo = plantilla.querySelector(':scope > .pdf-pie');
  // offsetHeight no incluye el margen inferior del cuadro (la separación
  // respecto al pie institucional), así que se suma aparte para que el
  // cálculo de --ln-espacio-pie siga siendo exacto.
  const margenBloqueFijo = bloqueFijo ? parseFloat(getComputedStyle(bloqueFijo).marginBottom) || 0 : 0;
  // El PDF del cliente no muestra las filas NETO e I.V.A. (clase .pdf-fila-staff, ver pdf-documentos.css).
  // Aquí el documento se mide COMPLETO (con esas filas): se fija ese alto en la fila de totales para
  // que, al ocultarlas, el cuadro negro, el pie y el salto de hoja queden exactamente igual.
  const filaTotales = bloqueFijo ? bloqueFijo.querySelector('.pdf-pie-fila') : null;
  if (filaTotales) {
    filaTotales.style.minHeight = '';
    filaTotales.style.minHeight = filaTotales.getBoundingClientRect().height + 'px';
  }
  const altoPie = pie.offsetHeight + (bloqueFijo ? bloqueFijo.offsetHeight + margenBloqueFijo : 0);
  const cuerpo = [...plantilla.children].filter(n => !NO_ES_CUERPO.some(c => n.classList.contains(c)));

  const sim = document.createElement('div');
  sim.className = 'ln-sim';
  sim.style.width = ANCHO_HOJA_PX + 'px';
  sim.style.height = ALTO_UTIL_PX + 'px';
  sim.style.columnWidth = ANCHO_HOJA_PX + 'px';

  const envoltorio = document.createElement('div');
  envoltorio.className = plantilla.className; // hereda los mismos estilos del documento
  envoltorio.style.width = ANCHO_HOJA_PX + 'px';

  // En la primera hoja el texto empieza bajo el encabezado (la altura del
  // espaciador superior ya está incluida en el margen de la columna).
  const reserva = document.createElement('div');
  reserva.style.height = encabezado.offsetHeight + 'px';
  envoltorio.appendChild(reserva);
  // .ln-salto-hoja fuerza un salto de HOJA al imprimir (break-before: page),
  // pero eso no significa nada dentro de esta simulación por COLUMNAS. Para
  // que la medición vea el mismo salto, en la copia clonada se fuerza el
  // salto de columna (equivalente, aquí, a una hoja nueva).
  const forzarSaltoDeColumna = (nodo) => {
    if (nodo.classList?.contains('ln-salto-hoja')) nodo.style.breakBefore = 'column';
    nodo.querySelectorAll?.('.ln-salto-hoja').forEach(el => { el.style.breakBefore = 'column'; });
  };
  cuerpo.forEach(n => {
    const clon = n.cloneNode(true);
    forzarSaltoDeColumna(clon);
    envoltorio.appendChild(clon);
  });
  const marca = document.createElement('div'); // marca el final del contenido
  marca.style.height = '0';
  envoltorio.appendChild(marca);

  sim.appendChild(envoltorio);
  document.body.appendChild(sim);

  let espacio = 0;
  let altoFila = 0;
  try {
    const filaItem = sim.querySelector('.pdf-tabla-items tbody tr');
    if (filaItem) altoFila = filaItem.getBoundingClientRect().height;
    const rSim = sim.getBoundingClientRect();
    const rMarca = marca.getBoundingClientRect();
    const yFinal = Math.min(Math.max(rMarca.top - rSim.top, 0), ALTO_UTIL_PX); // dentro de la última hoja
    espacio = (ALTO_UTIL_PX - yFinal) - altoPie;
    if (espacio < ESPACIO_MINIMO_PIE_PX) {
      // el pie no cabe debajo del texto: va al fondo de una hoja nueva
      espacio += ALTO_HOJA_PX;
    }
    if (DIAGNOSTICO_PIE) {
      console.info('[LINENCE pie]', {
        documento: plantilla.className, ALTO_UTIL_PX, altoPie, yFinal: Math.round(yFinal * 100) / 100,
        libreAntesDelPie: Math.round((ALTO_UTIL_PX - yFinal - altoPie) * 100) / 100,
        espacioPie: Math.round(espacio * 100) / 100
      });
    }
  } finally {
    sim.remove();
  }
  // Se resta el margen de seguridad para que un redondeo nunca empuje el pie a una hoja de más
  const espacioPx = Math.max(0, Math.floor(espacio) - 1 - MARGEN_SEGURIDAD_PIE_PX);
  let altoEspacio = espacioPx;
  const marcado = plantilla.querySelector(':scope > .ln-espacio-marcado');
  if (marcado) {
    // aire = alto de una fila de la tabla (entre 8 y 60 px); es el espacio bajo el marco
    const aire = altoFila > 0 ? Math.round(Math.min(60, Math.max(8, altoFila))) : SEPARACION_MARCO_PX;
    const visible = espacioPx >= ESPACIO_MINIMO_MARCO_PX + aire;
    const separacion = visible ? aire : 0;
    altoEspacio = espacioPx - separacion;   // alto + aire abajo = el mismo espacio de antes
    plantilla.style.setProperty('--ln-sep-marco', separacion + 'px');
    // Tamaño del cuadrado donde se repite el texto inclinado: más chico si el espacio es poco
    plantilla.style.setProperty('--ln-tile-marco', Math.round(Math.max(140, Math.min(420, altoEspacio))) + 'px');
    marcado.classList.toggle('ln-espacio-reducido', !visible);
  }
  plantilla.style.setProperty('--ln-espacio-pie', altoEspacio + 'px');
}

/**
 * Prepara la COPIA de impresión: envuelve el cuerpo en la tabla cuyos
 * espaciadores (thead/tfoot) el navegador repite en cada hoja.
 */
function estructurarCopiaParaImprimir(copia) {
  const encabezado = copia.querySelector(':scope > .ln-encabezado');
  if (!encabezado || !copia.querySelector(':scope > .ln-pie')) return;
  const cuerpo = [...copia.children].filter(n => !NO_ES_CUERPO.some(c => n.classList.contains(c)));
  const tabla = document.createElement('table');
  tabla.className = 'ln-paginado';
  tabla.innerHTML = '<thead><tr><td><div class="ln-espaciador"></div></td></tr></thead>'
    + '<tbody><tr><td class="ln-cuerpo"></td></tr></tbody>'
    + '<tfoot><tr><td><div class="ln-espaciador"></div></td></tr></tfoot>';
  const celda = tabla.querySelector('.ln-cuerpo');
  cuerpo.forEach(n => celda.appendChild(n));
  encabezado.after(tabla);
}

/**
 * Imprime un documento que está dentro de un modal propio de la página
 * (Documentación). En vez de imprimir "a través" del modal (cuyo fondo,
 * márgenes y bordes se colaban en el PDF), copia el documento a una zona de
 * impresión limpia, directamente en <body>, y solo se imprime eso. Las reglas
 * de css/pdf-documentos.css hacen el resto.
 * @param {HTMLElement} origen el documento visible en pantalla
 * @param {string} [nombreArchivo] nombre sugerido al "Guardar como PDF" (ver nombreArchivoDocumento)
 */
export async function imprimirDocumentoPdf(origen, nombreArchivo) {
  if (!origen) return;
  return imprimirDocumentosPdf([origen], nombreArchivo);
}

/**
 * Igual que imprimirDocumentoPdf, pero junta VARIOS documentos en un solo PDF,
 * en el orden recibido (ej. Descripción primero y Cotización al final). Cada
 * documento conserva su encabezado (primera hoja) y su pie (última hoja) y
 * empieza en una hoja nueva. Los orígenes deben estar visibles en pantalla
 * (se miden uno por uno, igual que en la impresión de un solo documento).
 * @param {HTMLElement[]} origenes documentos visibles, en el orden de impresión
 * @param {string} [nombreArchivo] nombre sugerido al "Guardar como PDF"
 */
export async function imprimirDocumentosPdf(origenes, nombreArchivo, { soloArmar = false } = {}) {
  const lista = (origenes || []).filter(Boolean);
  if (!lista.length) return;
  // Poppins tiene que estar cargada antes de medir (y de imprimir)
  try { await document.fonts.ready; } catch (e) { /* sin soporte: se sigue igual */ }
  lista.forEach(o => prepararAlturasParaImprimir(o)); // se mide con los originales, que sí están visibles

  let zona = document.getElementById('zonaImpresionPdf');
  if (!zona) {
    zona = document.createElement('div');
    zona.id = 'zonaImpresionPdf';
    document.body.appendChild(zona);
  }
  zona.innerHTML = '';
  lista.forEach((origen, i) => {
    const copia = origen.cloneNode(true); // conserva las variables de altura medidas
    copia.removeAttribute('id');
    if (i > 0) {
      // Cada documento parte en una hoja nueva. La marca de agua es position:fixed
      // (el navegador la repite en TODAS las hojas): se deja solo la del primero
      // para que no se superponga una segunda copia.
      copia.style.breakBefore = 'page';
      copia.style.pageBreakBefore = 'always';
      copia.querySelectorAll('.ln-marca-agua').forEach(el => el.remove());
    }
    estructurarCopiaParaImprimir(copia);
    zona.appendChild(copia);
  });
  document.body.classList.add('imprimiendo-pdf-doc');
  // Generador de PDF del servidor: la zona de impresión ya quedó armada y medida;
  // el servidor genera el PDF desde ahí, así que acá no se imprime nada.
  if (soloArmar) return;

  // Chrome propone como nombre del PDF el título de la página: se cambia
  // solo mientras dura la impresión y se devuelve al terminar.
  const tituloOriginal = document.title;
  if (nombreArchivo) document.title = nombreArchivo;

  const limpiar = () => {
    document.body.classList.remove('imprimiendo-pdf-doc');
    zona.innerHTML = '';
    document.title = tituloOriginal;
    window.removeEventListener('afterprint', limpiar);
  };
  window.addEventListener('afterprint', limpiar);
  window.print();
}

/**
 * Reúne los documentos para el generador de PDF del servidor (celulares).
 * NO mide ni imprime nada aquí: manda el HTML tal cual está y el servidor
 * (un Chrome de escritorio) hace la misma medición y armado que la impresión
 * del computador, con este mismo archivo (ver "soloArmar" en
 * imprimirDocumentosPdf). Así el pie queda calculado por el mismo motor que
 * imprime y no por el navegador del teléfono, que mide distinto (iOS agranda
 * los textos y descuadra la altura del pie).
 * @param {HTMLElement[]} origenes documentos visibles, en el orden del PDF
 * @returns {Promise<{origenes:string[], estilos:string[], baseHref:string, moduloUrl:string}|null>}
 */
export async function prepararDocumentosParaServidor(origenes) {
  const lista = (origenes || []).filter(Boolean);
  if (!lista.length) return null;
  try { await document.fonts.ready; } catch (e) { /* sin soporte: se sigue igual */ }
  return {
    origenes: lista.map(o => o.outerHTML),
    estilos: [...document.querySelectorAll('link[rel="stylesheet"]')].map(l => l.href).filter(Boolean),
    baseHref: new URL('.', document.baseURI).href,
    moduloUrl: import.meta.url
  };
}

/** Todo en minúsculas y solo la primera letra en mayúscula: "VITRINA y Nicho" -> "Vitrina y nicho". */
export function fraseMinusculas(texto) {
  return String(texto ?? '').toLocaleLowerCase('es-CL').replace(/\S/, c => c.toLocaleUpperCase('es-CL'));
}

/**
 * Arma el nombre sugerido del PDF: "Documento · Cliente · V2 · LINENCE".
 * Documento, cliente y versión son dinámicos; LINENCE es fijo. Si el
 * documento no tiene versión (carta, contrato, acta...), esa parte se omite.
 * @param {{documento:string, cliente?:string, version?:number|string}} datos
 */
export function nombreArchivoDocumento({ documento, cliente, version, extra } = {}) {
  const limpiar = (t) => String(t ?? '')
    .replace(/[\\/:*?"<>|]/g, '') // caracteres no permitidos en nombres de archivo
    .replace(/\s+/g, ' ')
    .trim();
  // "PATRICIA RIVERA" / "patricia rivera" -> "Patricia Rivera"
  const nombrePropio = (t) => limpiar(t).toLocaleLowerCase('es-CL')
    .replace(/(^|\s)(\S)/g, (m, sp, ch) => sp + ch.toLocaleUpperCase('es-CL'));
  const v = (version === undefined || version === null || version === '') ? '' : 'V' + limpiar(version);
  // `extra` (opcional): texto que diferencia una opción de otra, ej. "Cubierta de Cuarzo"; va al final tal como se escribió.
  return [limpiar(documento), nombrePropio(cliente), v, 'LINENCE', fraseMinusculas(limpiar(extra))].filter(Boolean).join(' · ');
}
