// Barra de rutas del cliente: mismo orden y estilo en todas las vistas.
// Orden: Proyecto · Documentación · CRM · Cotización · Despiece · Notas (se omite la vista actual).
export function pintarRutas(contenedor, { actual, codigo, leadId, rut }) {
  if (!contenedor) return;
  const c = encodeURIComponent(codigo || '');
  const l = encodeURIComponent(leadId || '');
  const rutas = [
    ['proyecto', 'Proyecto', codigo && `dashboard.html?codigo=${c}`],
    ['documentacion', 'Documentación', codigo ? `documentacion.html?codigo=${c}` : rut && `documentacion.html?rut=${encodeURIComponent(rut)}`],
    ['crm', 'CRM', leadId && `crm.html?lead=${l}`],
    ['cotizacion', 'Cotización', leadId && `cotizaciones.html?leadId=${l}`],
    ['despiece', 'Despiece', codigo && `despiece.html?codigo=${c}${leadId ? `&lead=${l}` : ''}`],
    ['notas', 'Notas', leadId && `notas.html?lead=${l}`]
  ];
  contenedor.innerHTML = rutas
    .filter(([clave, , url]) => clave !== actual && url)
    .map(([, texto, url]) => `<a href="${url}">${texto} ↗</a>`)
    .join('');
}
