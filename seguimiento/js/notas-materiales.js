// ============================================================
// LINENCE — Notas y materiales del cliente (solo leads Ganados)
// ============================================================
// Listas tipo "Notas del iPhone": cada sección tiene un título libre y
// una lista de ítems con casilla. Las COMPRAS (una por lugar: Imperial,
// Chinos Centros, Placa Centro…) van separadas de las NOTAS; el tipo se
// elige al crear la sección y ya no se mezcla. Al marcar un ítem se tacha.
//
// Este archivo NO habla con Firestore: recibe la función `guardar`
// desde crm.js (que a su vez usa firestore.js). Así se respeta la
// regla del proyecto de que toda operación de datos pasa por firestore.js.
//
// Estructura guardada en el lead (campo `listasMateriales`):
// El orden del arreglo es el orden en pantalla (se cambia con las flechas ▲▼).
//   [{ id, titulo, tipo: 'nota' | 'compra', creadaEn, actualizadaEn,
//      items: [{ id, texto, cantidad, hecho }] }]
// En las notas de tipo 'compra' cada ítem lleva un campo de cantidad al inicio.

const PAUSA_GUARDADO_MS = 700;

// Predeterminados de COCINA (unión de las listas de compras de cocinas anteriores).
// Sin cantidades (cambian en cada cliente). "Tapa canto" va sin color: se agrega
// el color que escoja cada cliente.
const PLANTILLA_COCINA = [
  {
    titulo: 'COMPRAS IMPERIAL', tipo: 'compra',
    items: [
      'Pares de bisagras rectas', 'Pares de bisagras semi curvas', 'Pares de bisagras 165',
      'Pares de corredera 40 cm c/s', 'Corredera 45 cm c/s', 'Corredera 50 cm c/s',
      'Soporte de bandejas', 'Push open', 'Bombin 80 n',
      'Tornillo 4x15', 'Tornillo 6x1', 'Tornillo 6x1 1/4', 'Tornillo 6x1 5/8', 'Tapa tornillo blanco',
      'Tapa canto', 'Patas muebles',
      'Basurero', 'Cubertero', 'Cubertero pvc', 'Especiero metálico',
      'Adhesivo de montaje', 'Silicona blanca', 'Tarugos clavos 8/80'
    ]
  },
  {
    titulo: 'CHINOS 3 ESTRELLAS', tipo: 'compra',
    items: ['Canaleta luz', 'Luz led cálida', 'Transformador']
  }
];

function normalizarClave(texto) {
  return String(texto ?? '').trim().toLocaleLowerCase('es-CL').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function nuevoId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID().slice(0, 12);
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Los títulos de las notas siempre van en MAYÚSCULAS. */
function aTitulo(texto) {
  return String(texto ?? '').toLocaleUpperCase('es-CL');
}

/** Los ítems llevan mayúscula al comienzo y el resto en minúscula. */
function aFraseItem(texto) {
  const t = String(texto ?? '');
  return t.charAt(0).toLocaleUpperCase('es-CL') + t.slice(1).toLocaleLowerCase('es-CL');
}

function autoajustar(el) {
  el.style.height = 'auto';
  // Si está oculto mide 0: se deja en automático y se reajusta al mostrarse.
  if (el.scrollHeight) el.style.height = el.scrollHeight + 'px';
}

/**
 * @param {Object} opciones
 * @param {HTMLElement} opciones.contenedor  Donde se dibuja la sección.
 * @param {(leadId:string, listas:Array)=>Promise<void>} opciones.guardar
 * @param {(mensaje:string, tipo?:string)=>void} [opciones.avisar]  Toast de error.
 * @param {(codigo:string)=>Promise<{secciones:Array}|null>} [opciones.obtenerPredeterminado]
 * @param {(codigo:string, secciones:Array)=>Promise<void>} [opciones.guardarPredeterminado]
 * @param {Function} [opciones.compartirLista]     Crea/actualiza el enlace con casillas de una compra.
 * @param {Function} [opciones.marcarCompartido]   Refleja una casilla del CRM en el enlace.
 * @param {Function} [opciones.cerrarCompartida]   Cierra el enlace.
 * @param {Function} [opciones.guardarEnlaceTodas] Guarda en el lead el enlace de "todas las compras".
 * @param {Function} [opciones.escucharCompartidas] Escucha en vivo las casillas marcadas desde el enlace.
 */
export function crearNotasMateriales({ contenedor, guardar, avisar, obtenerPredeterminado, guardarPredeterminado, compartirLista, marcarCompartido, cerrarCompartida, escucharCompartidas, guardarEnlaceTodas, guardarEnlaceTodo }) {
  let leadId = null;
  let tipoCodigo = 'GENERAL';
  let tipoEtiqueta = '';
  let nombreCliente = '';
  let cancelarEscucha = null;
  // Plegado de toda la sección (solo se aplica en teléfono por CSS); se recuerda entre clientes
  let plegado = false;
  try { plegado = localStorage.getItem('crm.notasMaterialesPlegado') === '1'; } catch (_) { /* sin almacenamiento */ }
  let tokenTodas = null; // enlace único con TODAS las compras del cliente
  let tokenTodo = null;  // enlace único con las compras Y las notas
  let listas = [];
  // Plegado de cada sección: por defecto se pliegan las que ya están completas (todo tachado) y se dejan
  // abiertas las que tienen ítems por completar. Lo que el usuario abre o cierra a mano se respeta.
  const plegadaPorUsuario = new Map();
  const seccionPlegada = (nota) => plegadaPorUsuario.has(nota.id)
    ? plegadaPorUsuario.get(nota.id)
    : (nota.items.length > 0 && nota.items.every(i => i.hecho));
  let temporizador = null;
  // Reajusta el alto de los ítems cuando la sección se muestra o cambia de ancho.
  if (window.ResizeObserver) {
    let ancho = 0;
    new ResizeObserver(([e]) => {
      if (e.contentRect.width === ancho) return;
      ancho = e.contentRect.width;
      contenedor.querySelectorAll('.nm-item-texto').forEach(autoajustar);
    }).observe(contenedor);
  }
  let hayPendiente = false;

  // ---------- Guardado ----------

  function marcarEstado(texto) {
    const el = contenedor.querySelector('.nm-estado');
    if (el) el.textContent = texto;
  }

  async function guardarAhora() {
    clearTimeout(temporizador);
    temporizador = null;
    if (!hayPendiente || !leadId) return;
    hayPendiente = false;
    const idLead = leadId;
    const copia = JSON.parse(JSON.stringify(listas));
    marcarEstado('Guardando…');
    try {
      await guardar(idLead, copia);
      marcarEstado('Guardado ✓');
    } catch (err) {
      console.error('No pudimos guardar las notas y materiales:', err);
      hayPendiente = true;
      marcarEstado('No se pudo guardar');
      avisar?.('No se pudieron guardar las notas. Revisa tu conexión e intenta de nuevo.', 'error');
    }
  }

  function programarGuardado() {
    hayPendiente = true;
    marcarEstado('Guardando…');
    clearTimeout(temporizador);
    temporizador = setTimeout(guardarAhora, PAUSA_GUARDADO_MS);
  }

  function tocarNota(nota) {
    nota.actualizadaEn = new Date().toISOString();
  }

  // ---------- Dibujo ----------

  function htmlItem(item, esCompra) {
    const cantidad = esCompra
      ? `<input type="text" class="nm-cant" inputmode="decimal" data-campo="cantidad" maxlength="14"
                value="${escapeHtml(item.cantidad || '')}" placeholder="Cant." aria-label="Cantidad" autocomplete="off">`
      : '';
    return `
      <div class="nm-item${item.hecho ? ' nm-hecho' : ''}" data-item-id="${escapeHtml(item.id)}">
        <button type="button" class="nm-check" data-accion="marcar" role="checkbox"
                aria-checked="${item.hecho ? 'true' : 'false'}" aria-label="Marcar como listo"></button>
        ${cantidad}
        <textarea class="nm-item-texto" data-campo="item" rows="1"
                  placeholder="Escribe aquí…" aria-label="Texto del ítem">${escapeHtml(item.texto)}</textarea>
        <button type="button" class="nm-item-borrar" data-accion="borrar-item" aria-label="Eliminar ítem">×</button>
      </div>`;
  }

  function textoContador(nota) {
    const hechos = nota.items.filter(i => i.hecho).length;
    return `${hechos}/${nota.items.length}`;
  }

  function htmlNota(nota, indice = 0, total = 1) {
    const esCompra = nota.tipo === 'compra';
    const cantidadNueva = esCompra
      ? `<input type="text" class="nm-cant nm-nueva-cant" inputmode="decimal" data-campo="nueva-cant" maxlength="14"
                placeholder="Cant." aria-label="Cantidad del ítem nuevo" autocomplete="off">`
      : '';
    const placeholderTitulo = esCompra
      ? 'Dónde se compra (ej. Compras en Imperial)'
      : 'Título de la nota (ej. Notas del cliente)';
    return `
      <div class="nm-nota ${esCompra ? 'nm-nota-compra' : 'nm-nota-nota'}${seccionPlegada(nota) ? ' nm-nota-plegada' : ''}" data-nota-id="${escapeHtml(nota.id)}">
        <div class="nm-nota-cabecera">
          <span class="nm-orden" role="group" aria-label="Cambiar el orden de la sección">
            <button type="button" class="nm-mover" data-accion="subir-nota" aria-label="Subir sección"${indice === 0 ? ' disabled' : ''}>▲</button>
            <button type="button" class="nm-mover" data-accion="bajar-nota" aria-label="Bajar sección"${indice === total - 1 ? ' disabled' : ''}>▼</button>
          </span>
          <span class="nm-nota-icono" aria-hidden="true">${esCompra ? '🛒' : '✎'}</span>
          <input type="text" class="nm-titulo" data-campo="titulo" maxlength="80"
                 value="${escapeHtml(nota.titulo)}" placeholder="${placeholderTitulo}"
                 aria-label="Título de la sección" autocomplete="off">
          <span class="nm-contador" aria-label="Ítems listos">${textoContador(nota)}</span>
          <button type="button" class="nm-plegar-nota" data-accion="plegar-nota" aria-expanded="${!seccionPlegada(nota)}" aria-label="Mostrar u ocultar esta sección">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
          </button>
          <button type="button" class="nm-nota-borrar" data-accion="borrar-nota" aria-label="Eliminar sección" title="Eliminar lista">×</button>
        </div>
        <div class="nm-cuerpo">
          <div class="nm-items">${nota.items.map(i => htmlItem(i, esCompra)).join('')}</div>
          <div class="nm-agregar">
            ${cantidadNueva}
            <input type="text" class="nm-nuevo-item" data-campo="nuevo-item"
                   placeholder="+ Agregar ítem…" aria-label="Agregar ítem" autocomplete="off">
            <button type="button" class="btn-secundario nm-btn-agregar" data-accion="agregar-item">Agregar</button>
          </div>
          <div class="nm-copiar-fila">
            ${esCompra ? '<button type="button" class="nm-copiar" data-accion="copiar-nota">Copiar esta lista</button>' : ''}
            ${compartirLista ? `<button type="button" class="nm-copiar" data-accion="compartir-nota">${nota.compartidaToken ? 'Reenviar enlace' : 'Compartir con casillas'}</button>` : ''}
            ${compartirLista && nota.compartidaToken ? '<button type="button" class="nm-copiar nm-copiar-cerrar" data-accion="dejar-compartir">Dejar de compartir</button>' : ''}
          </div>
        </div>
      </div>`;
  }

  function dibujar() {
    contenedor.innerHTML = `
      <div class="nm-cabecera">
        <div class="crm-bitacora-titulo">Notas y materiales</div>
        <button type="button" class="crm-toggle-flecha" data-accion="plegar-nm" aria-expanded="${!plegado}" aria-label="Mostrar u ocultar notas y materiales">
          <span>${plegado ? 'Mostrar' : 'Ocultar'}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </button>
      </div>
      <div class="nm-cuerpo">
      <div class="nm-lista">
        ${listas.length
          ? listas.map((n, i) => htmlNota(n, i, listas.length)).join('')
          : '<p class="crm-nota-vacia nm-vacio">Aún no hay secciones. Crea una compra por cada lugar donde se compra (Imperial, Chinos Centros, Placa Centro…) y una nota aparte para lo que haya que recordar de este cliente.</p>'}
      </div>
      <div class="nm-pred">
        <span class="nm-pred-texto">Predeterminados${tipoEtiqueta ? ` de <strong>${escapeHtml(tipoEtiqueta)}</strong>` : ''}:</span>
        <button type="button" class="btn-secundario" data-accion="cargar-pred">Cargar predeterminados</button>
        <button type="button" class="btn-secundario" data-accion="guardar-pred">Guardar esta selección como predeterminada</button>
      </div>
      <div class="nm-pie">
        <span class="nm-pie-acciones">
          <a href="#" class="crm-cotizacion-nueva-opcion" data-accion="nueva-compra">+ Nueva compra</a>
          <a href="#" class="crm-cotizacion-nueva-opcion" data-accion="nueva-nota">+ Nueva nota</a>
          ${listas.some(n => n.tipo === 'compra') ? '<a href="#" class="crm-cotizacion-nueva-opcion" data-accion="copiar-todo">Copiar todas las compras</a>' : ''}
          ${compartirLista && listas.some(n => n.tipo === 'compra') ? `<a href="#" class="crm-cotizacion-nueva-opcion" data-accion="compartir-todas">${tokenTodas ? 'Reenviar todas las compras' : 'Compartir todas las compras'}</a>` : ''}
          ${compartirLista && tokenTodas && listas.some(n => n.tipo === 'compra') ? '<a href="#" class="crm-cotizacion-nueva-opcion nm-enlace-cerrar" data-accion="dejar-compartir-todas">Dejar de compartir todas</a>' : ''}
          ${compartirLista && listas.length ? `<a href="#" class="crm-cotizacion-nueva-opcion" data-accion="compartir-todo">${tokenTodo ? 'Reenviar compras y notas' : 'Compartir compras y notas'}</a>` : ''}
          ${compartirLista && tokenTodo && listas.length ? '<a href="#" class="crm-cotizacion-nueva-opcion nm-enlace-cerrar" data-accion="dejar-compartir-todo">Dejar de compartir compras y notas</a>' : ''}
        </span>
        <span class="nm-estado" aria-live="polite"></span>
      </div>
      </div>`;
    contenedor.classList.toggle('nm-colapsado', plegado);
    contenedor.querySelectorAll('.nm-item-texto').forEach(autoajustar);
  }

  function actualizarContador(notaEl, nota) {
    const el = notaEl?.querySelector('.nm-contador');
    if (el) el.textContent = textoContador(nota);
  }

  function buscarNota(el) {
    const idNota = el.closest('.nm-nota')?.dataset.notaId;
    return listas.find(n => n.id === idNota) || null;
  }

  function buscarItem(nota, el) {
    const idItem = el.closest('.nm-item')?.dataset.itemId;
    return nota?.items.find(i => i.id === idItem) || null;
  }

  function enfocar(selector) {
    const el = contenedor.querySelector(selector);
    if (el) el.focus();
    return el;
  }

  // ---------- Compartir con casillas (enlace) ----------

  function enlaceLista(token) {
    const url = new URL('compras.html', window.location.href);
    url.search = '?c=' + encodeURIComponent(token);
    url.hash = '';
    return url.href;
  }

  /** Aplica a las listas las casillas marcadas desde el enlace, sin redibujar todo (no corta lo que se está escribiendo). */
  function aplicarCompartidas(docs, idLead) {
    if (idLead !== leadId) return;
    let cambio = false;
    docs.forEach(d => {
      if (!d.activa) return;
      const esTodas = d.id === tokenTodas;
      const notas = d.id === tokenTodo ? listas
        : esTodas ? listas.filter(n => n.tipo === 'compra')
        : listas.filter(n => n.compartidaToken === d.id);
      notas.forEach(nota => {
        let cambioNota = false;
        nota.items.forEach(item => {
          const marca = d.marcas ? d.marcas[item.id] : undefined;
          if (typeof marca !== 'boolean' || marca === !!item.hecho) return;
          item.hecho = marca;
          cambioNota = true;
          const fila = contenedor.querySelector(`.nm-nota[data-nota-id="${CSS.escape(nota.id)}"] .nm-item[data-item-id="${CSS.escape(item.id)}"]`);
          if (fila) {
            fila.classList.toggle('nm-hecho', marca);
            fila.querySelector('.nm-check')?.setAttribute('aria-checked', marca ? 'true' : 'false');
          }
          // Si el ítem está también en el otro enlace (lista sola / todas), se refleja allí
          if (marcarCompartido) {
            enlacesDe(nota).filter(t => t !== d.id).forEach(t =>
              marcarCompartido(t, item.id, marca).catch(err => console.error('No pudimos reflejar la casilla en el otro enlace:', err)));
          }
        });
        if (cambioNota) {
          tocarNota(nota);
          actualizarContador(contenedor.querySelector(`.nm-nota[data-nota-id="${CSS.escape(nota.id)}"]`), nota);
          cambio = true;
        }
      });
    });
    if (cambio) programarGuardado();
  }

  /** Enlaces en los que aparece una lista. */
  function enlacesDe(nota) {
    return [nota.compartidaToken, nota.tipo === 'compra' ? tokenTodas : null, tokenTodo].filter(Boolean);
  }

  function detenerEscucha() {
    if (cancelarEscucha) { cancelarEscucha(); cancelarEscucha = null; }
  }

  function iniciarEscucha() {
    detenerEscucha();
    if (!escucharCompartidas || !leadId || !(tokenTodas || tokenTodo || listas.some(n => n.compartidaToken))) return;
    const idLead = leadId;
    cancelarEscucha = escucharCompartidas(idLead, docs => aplicarCompartidas(docs, idLead), err => console.error('No pudimos escuchar las listas compartidas:', err));
  }

  async function compartirNota(nota, boton) {
    const items = nota.items
      .filter(i => String(i.texto || '').trim())
      .map(i => ({ id: i.id, texto: String(i.texto).trim(), cantidad: String(i.cantidad || '').trim() }));
    if (!items.length) {
      avisar?.('Agrega ítems a la lista antes de compartirla.', 'info');
      return;
    }
    const marcas = {};
    items.forEach(i => { marcas[i.id] = !!nota.items.find(x => x.id === i.id)?.hecho; });
    boton.disabled = true;
    let enlace;
    try {
      const token = await compartirLista({
        token: nota.compartidaToken || null, leadId, cliente: nombreCliente,
        titulo: nota.titulo.trim() || (nota.tipo === 'compra' ? 'COMPRAS' : 'NOTAS'), items, marcas
      });
      if (nota.compartidaToken !== token) {
        nota.compartidaToken = token;
        tocarNota(nota);
        programarGuardado();
        dibujar();
        iniciarEscucha();
      }
      enlace = enlaceLista(token);
    } catch (err) {
      console.error('No pudimos compartir la lista:', err);
      avisar?.(err?.code === 'permission-denied'
        ? 'Firebase no permitió crear el enlace. Falta publicar las reglas de "listasCompartidas".'
        : 'No se pudo crear el enlace. Intenta de nuevo.', 'error');
      boton.disabled = false;
      return;
    }
    boton.disabled = false;
    await entregarEnlace(enlace, nota.titulo.trim() || 'Lista compartida');
  }

  /** Abre el menú de compartir del celular (WhatsApp, etc.); si no existe, copia el enlace. */
  async function entregarEnlace(enlace, titulo) {
    if (navigator.share) {
      try {
        await navigator.share({ title: titulo, text: titulo, url: enlace });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // cerró el menú de compartir
      }
    }
    const ok = await copiarTexto(enlace);
    avisar?.(ok ? 'Enlace copiado. Pégalo en WhatsApp: quien lo reciba podrá ir marcando.' : enlace, ok ? undefined : 'info');
  }

  /** Un solo enlace con casillas para TODAS las compras (todos los proveedores). */
  async function compartirTodo(boton) {
    const conItems = listas.filter(n => n.items.some(i => String(i.texto || '').trim()));
    if (!conItems.length) { avisar?.('Agrega ítems antes de compartir.', 'info'); return; }
    const secciones = conItems.map(n => ({
      notaId: n.id,
      titulo: n.titulo.trim() || (n.tipo === 'compra' ? 'COMPRAS' : 'NOTAS'),
      items: n.items.filter(i => String(i.texto || '').trim())
        .map(i => ({ id: i.id, texto: String(i.texto).trim(), cantidad: String(i.cantidad || '').trim() }))
    }));
    const marcas = {};
    conItems.forEach(n => n.items.forEach(i => { marcas[i.id] = !!i.hecho; }));
    boton.disabled = true;
    let enlace;
    try {
      const token = await compartirLista({
        token: tokenTodo || null, leadId, cliente: nombreCliente,
        titulo: 'COMPRAS Y NOTAS', secciones, marcas, tipo: 'todo'
      });
      if (tokenTodo !== token) {
        tokenTodo = token;
        await guardarEnlaceTodo?.(leadId, token);
        dibujar();
        iniciarEscucha();
      }
      enlace = enlaceLista(token);
    } catch (err) {
      console.error('No pudimos compartir:', err);
      avisar?.('No se pudo crear el enlace. Intenta de nuevo.', 'error');
      boton.disabled = false;
      return;
    }
    boton.disabled = false;
    await entregarEnlace(enlace, 'Compras y notas');
  }

  async function dejarDeCompartirTodo() {
    if (!window.confirm('El enlace de compras y notas dejará de funcionar para marcar. ¿Continuar?')) return;
    try {
      await cerrarCompartida(tokenTodo);
      await guardarEnlaceTodo?.(leadId, null);
    } catch (err) {
      console.error('No pudimos cerrar el enlace:', err);
      avisar?.('No se pudo cerrar el enlace. Intenta de nuevo.', 'error');
      return;
    }
    tokenTodo = null;
    dibujar();
    iniciarEscucha();
    avisar?.('Listo, dejaste de compartir compras y notas.');
  }

  async function compartirTodas(boton) {
    const compras = listas.filter(n => n.tipo === 'compra' && n.items.some(i => String(i.texto || '').trim()));
    if (!compras.length) {
      avisar?.('Agrega ítems a las compras antes de compartirlas.', 'info');
      return;
    }
    const secciones = compras.map(n => ({
      notaId: n.id,
      titulo: n.titulo.trim() || 'COMPRAS',
      items: n.items
        .filter(i => String(i.texto || '').trim())
        .map(i => ({ id: i.id, texto: String(i.texto).trim(), cantidad: String(i.cantidad || '').trim() }))
    }));
    const marcas = {};
    compras.forEach(n => n.items.forEach(i => { marcas[i.id] = !!i.hecho; }));
    boton.disabled = true;
    let enlace;
    try {
      const token = await compartirLista({
        token: tokenTodas || null, leadId, cliente: nombreCliente,
        titulo: 'LISTA DE COMPRAS', secciones, marcas, tipo: 'todas'
      });
      if (tokenTodas !== token) {
        tokenTodas = token;
        await guardarEnlaceTodas?.(leadId, token);
        dibujar();
        iniciarEscucha();
      }
      enlace = enlaceLista(token);
    } catch (err) {
      console.error('No pudimos compartir las compras:', err);
      avisar?.(err?.code === 'permission-denied'
        ? 'Firebase no permitió crear el enlace. Falta publicar las reglas de "listasCompartidas".'
        : 'No se pudo crear el enlace. Intenta de nuevo.', 'error');
      boton.disabled = false;
      return;
    }
    boton.disabled = false;
    await entregarEnlace(enlace, 'Todas las compras');
  }

  async function dejarDeCompartirTodas() {
    if (!window.confirm('El enlace de todas las compras dejará de funcionar para marcar. Lo ya marcado se queda en tu lista. ¿Continuar?')) return;
    try {
      await cerrarCompartida(tokenTodas);
      await guardarEnlaceTodas?.(leadId, null);
    } catch (err) {
      console.error('No pudimos cerrar el enlace:', err);
      avisar?.('No se pudo cerrar el enlace. Intenta de nuevo.', 'error');
      return;
    }
    tokenTodas = null;
    dibujar();
    iniciarEscucha();
    avisar?.('Listo, dejaste de compartir todas las compras.');
  }

  async function dejarDeCompartir(nota) {
    if (!window.confirm('El enlace dejará de funcionar para marcar. Lo ya marcado se queda en tu lista. ¿Continuar?')) return;
    try {
      await cerrarCompartida(nota.compartidaToken);
    } catch (err) {
      console.error('No pudimos cerrar el enlace:', err);
      avisar?.('No se pudo cerrar el enlace. Intenta de nuevo.', 'error');
      return;
    }
    delete nota.compartidaToken;
    tocarNota(nota);
    programarGuardado();
    dibujar();
    iniciarEscucha();
    avisar?.('Listo, dejaste de compartir esa lista.');
  }

  // ---------- Copiar para WhatsApp ----------

  /** Texto de una sección de compra: solo lo que falta comprar (lo tachado ya está listo). */
  function textoCompra(nota, conTitulo = true) {
    const pendientes = nota.items.filter(i => !i.hecho && String(i.texto || '').trim());
    if (!pendientes.length) return '';
    const lineas = pendientes.map(i => {
      const cant = String(i.cantidad || '').trim();
      return `• ${cant ? cant + ' ' : ''}${String(i.texto).trim()}`;
    });
    return (conTitulo ? `*${nota.titulo.trim() || 'COMPRAS'}*\n` : '') + lineas.join('\n');
  }

  async function copiarTexto(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      return true;
    } catch (_) {
      // Respaldo para navegadores que bloquean el portapapeles
      const ta = document.createElement('textarea');
      ta.value = texto;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, texto.length);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  async function copiarListado(texto, mensajeOk) {
    if (!texto) {
      avisar?.('No hay ítems pendientes por comprar para copiar.', 'info');
      return;
    }
    const ok = await copiarTexto(texto);
    if (ok) avisar?.(mensajeOk);
    else avisar?.('No se pudo copiar. Intenta de nuevo.', 'error');
  }

  // ---------- Predeterminados ----------

  /** Secciones predeterminadas del tipo: las guardadas por el usuario o, si no hay, las de fábrica (cocina). */
  async function leerPredeterminados() {
    let guardada = null;
    try {
      guardada = await obtenerPredeterminado?.(tipoCodigo);
    } catch (err) {
      console.error('No pudimos leer los predeterminados:', err);
    }
    if (guardada && Array.isArray(guardada.secciones) && guardada.secciones.length) return guardada.secciones;
    return tipoCodigo === 'COC' ? PLANTILLA_COCINA : null;
  }

  /** Suma los predeterminados a las listas del cliente sin duplicar lo que ya está. */
  async function cargarPredeterminados(boton) {
    boton.disabled = true;
    try {
      const secciones = await leerPredeterminados();
      if (!secciones) {
        avisar?.('Aún no hay predeterminados guardados' + (tipoEtiqueta ? ` para ${tipoEtiqueta}` : '') + '. Arma tus listas y usa "Guardar esta selección como predeterminada".', 'info');
        return;
      }
      const ahora = new Date().toISOString();
      let agregados = 0;
      secciones.forEach(sec => {
        const tipo = sec.tipo === 'nota' ? 'nota' : 'compra';
        const titulo = aTitulo(sec.titulo || '');
        let nota = listas.find(n => n.tipo === tipo && normalizarClave(n.titulo) === normalizarClave(titulo));
        if (!nota) {
          nota = { id: nuevoId(), titulo, tipo, items: [], creadaEn: ahora, actualizadaEn: ahora };
          listas.push(nota);
        }
        const existentes = new Set(nota.items.map(i => normalizarClave(i.texto)));
        (sec.items || []).forEach(it => {
          // Los de fábrica son textos sueltos; los guardados por el usuario son { texto }
          const crudo = typeof it === 'string' ? it : it?.texto;
          const texto = aFraseItem(String(crudo ?? '').trim());
          if (!texto || existentes.has(normalizarClave(texto))) return;
          const item = { id: nuevoId(), texto, hecho: false };
          if (tipo === 'compra') item.cantidad = '';
          nota.items.push(item);
          existentes.add(normalizarClave(texto));
          agregados++;
        });
        if (agregados) nota.actualizadaEn = ahora;
      });
      if (!agregados) {
        avisar?.('Ya tienes todos los ítems predeterminados en las listas.', 'info');
        return;
      }
      programarGuardado();
      dibujar();
      avisar?.(`Cargué los predeterminados${tipoEtiqueta ? ` de ${tipoEtiqueta}` : ''} (${agregados} ítems). Agrega las cantidades y el color del tapa canto.`);
    } finally {
      boton.disabled = false;
    }
  }

  /** Guarda las listas actuales (sin cantidades ni casillas marcadas) como predeterminadas del tipo. */
  async function guardarComoPredeterminado(boton) {
    const secciones = listas
      .map(n => ({
        titulo: aTitulo(n.titulo || '').trim(),
        tipo: n.tipo === 'nota' ? 'nota' : 'compra',
        items: n.items.filter(i => String(i.texto || '').trim()).map(i => ({ texto: aFraseItem(String(i.texto).trim()) }))
      }))
      .filter(sec => sec.titulo || sec.items.length);
    if (!secciones.length) {
      avisar?.('Arma primero las listas que quieres dejar como predeterminadas.', 'info');
      return;
    }
    const etiqueta = tipoEtiqueta || 'este tipo de proyecto';
    let yaHay = false;
    try { yaHay = !!(await obtenerPredeterminado?.(tipoCodigo)); } catch (err) { console.error(err); }
    if (yaHay && !window.confirm(`Esto reemplaza los predeterminados actuales de ${etiqueta}. ¿Continuar?`)) return;
    boton.disabled = true;
    try {
      await guardarPredeterminado(tipoCodigo, secciones);
      avisar?.(`Guardado: así se cargarán por defecto las listas de ${etiqueta}.`);
    } catch (err) {
      console.error('No pudimos guardar los predeterminados:', err);
      avisar?.(err?.code === 'permission-denied'
        ? 'Firebase no permitió guardar los predeterminados (permisos de la base de datos).'
        : 'No se pudieron guardar los predeterminados. Intenta de nuevo.', 'error');
    } finally {
      boton.disabled = false;
    }
  }

  // ---------- Acciones ----------

  function agregarItem(notaEl, texto, cantidad = '', despuesDe = null) {
    const nota = buscarNota(notaEl);
    const limpio = (texto || '').trim();
    if (!nota || !limpio) return null;
    const item = { id: nuevoId(), texto: aFraseItem(limpio), hecho: false };
    if (nota.tipo === 'compra') item.cantidad = (cantidad || '').trim();
    if (despuesDe) {
      const pos = nota.items.findIndex(i => i.id === despuesDe);
      nota.items.splice(pos + 1, 0, item);
    } else {
      nota.items.unshift(item); // lo nuevo queda arriba
    }
    tocarNota(nota);
    programarGuardado();
    return item;
  }

  contenedor.addEventListener('click', (e) => {
    const boton = e.target.closest('[data-accion]');
    if (!boton || !contenedor.contains(boton)) return;
    const accion = boton.dataset.accion;

    if (accion === 'nueva-nota' || accion === 'nueva-compra') {
      e.preventDefault();
      const ahora = new Date().toISOString();
      const tipo = accion === 'nueva-compra' ? 'compra' : 'nota';
      const nota = { id: nuevoId(), titulo: '', tipo, items: [], creadaEn: ahora, actualizadaEn: ahora };
      listas.push(nota);
      programarGuardado();
      dibujar();
      enfocar(`[data-nota-id="${nota.id}"] .nm-titulo`);
      return;
    }

    if (accion === 'plegar-nm') {
      e.preventDefault();
      plegado = !plegado;
      try { localStorage.setItem('crm.notasMaterialesPlegado', plegado ? '1' : '0'); } catch (_) { /* sin almacenamiento */ }
      contenedor.classList.toggle('nm-colapsado', plegado);
      boton.setAttribute('aria-expanded', String(!plegado));
      const rotulo = boton.querySelector('span');
      if (rotulo) rotulo.textContent = plegado ? 'Mostrar' : 'Ocultar';
      return;
    }
    if (accion === 'compartir-todo') { e.preventDefault(); compartirTodo(boton); return; }
    if (accion === 'dejar-compartir-todo') { e.preventDefault(); dejarDeCompartirTodo(); return; }
    if (accion === 'compartir-todas') { e.preventDefault(); compartirTodas(boton); return; }
    if (accion === 'dejar-compartir-todas') { e.preventDefault(); dejarDeCompartirTodas(); return; }
    if (accion === 'copiar-todo') {
      e.preventDefault();
      const bloques = listas.filter(n => n.tipo === 'compra').map(n => textoCompra(n)).filter(Boolean);
      const cabecera = nombreCliente ? `*LISTA DE COMPRAS · ${nombreCliente}*\n\n` : '';
      copiarListado(bloques.length ? cabecera + bloques.join('\n\n') : '', 'Copié todas las compras pendientes. Pégalas en WhatsApp.');
      return;
    }
    if (accion === 'cargar-pred') { e.preventDefault(); cargarPredeterminados(boton); return; }
    if (accion === 'guardar-pred') { e.preventDefault(); guardarComoPredeterminado(boton); return; }

    const notaEl = boton.closest('.nm-nota');
    const nota = buscarNota(boton);
    if (!nota) return;

    if (accion === 'plegar-nota') {
      const plegar = !seccionPlegada(nota);
      plegadaPorUsuario.set(nota.id, plegar);
      const el = boton.closest('.nm-nota');
      el.classList.toggle('nm-nota-plegada', plegar);
      el.querySelectorAll('.nm-item-texto').forEach(autoajustar);
      boton.setAttribute('aria-expanded', String(!plegar));
      return;
    }
    if (accion === 'compartir-nota') { compartirNota(nota, boton); return; }
    if (accion === 'dejar-compartir') { dejarDeCompartir(nota); return; }

    if (accion === 'copiar-nota') {
      copiarListado(textoCompra(nota), `Copié "${nota.titulo.trim() || 'la lista'}". Pégala en WhatsApp.`);
      return;
    }

    if (accion === 'marcar') {
      const item = buscarItem(nota, boton);
      if (!item) return;
      item.hecho = !item.hecho;
      const fila = boton.closest('.nm-item');
      fila.classList.toggle('nm-hecho', item.hecho);
      boton.setAttribute('aria-checked', item.hecho ? 'true' : 'false');
      actualizarContador(notaEl, nota);
      tocarNota(nota);
      programarGuardado();
      if (marcarCompartido) {
        const tokens = enlacesDe(nota);
        tokens.forEach(t => marcarCompartido(t, item.id, item.hecho).catch(err => console.error('No pudimos reflejar la casilla en el enlace:', err)));
      }
    } else if (accion === 'borrar-item') {
      const item = buscarItem(nota, boton);
      if (!item) return;
      nota.items = nota.items.filter(i => i.id !== item.id);
      tocarNota(nota);
      programarGuardado();
      boton.closest('.nm-item').remove();
      actualizarContador(notaEl, nota);
    } else if (accion === 'subir-nota' || accion === 'bajar-nota') {
      // Reordena las secciones (ej. el orden de la ruta de compras)
      const pos = listas.findIndex(n => n.id === nota.id);
      const destino = accion === 'subir-nota' ? pos - 1 : pos + 1;
      if (destino < 0 || destino >= listas.length) return;
      [listas[pos], listas[destino]] = [listas[destino], listas[pos]];
      programarGuardado();
      const idNota = nota.id;
      dibujar();
      const movida = contenedor.querySelector(`[data-nota-id="${idNota}"]`);
      if (movida) {
        movida.scrollIntoView({ block: 'center' });
        // Deja el foco en la misma flecha: si ya no puede ir más lejos, en la contraria
        const mismo = movida.querySelector(`[data-accion="${accion}"]`);
        const otro = movida.querySelector(`[data-accion="${accion === 'subir-nota' ? 'bajar-nota' : 'subir-nota'}"]`);
        (mismo && !mismo.disabled ? mismo : otro)?.focus({ preventScroll: true });
      }
    } else if (accion === 'borrar-nota') {
      const nombre = nota.titulo.trim() || 'esta nota';
      if (!window.confirm(`¿Eliminar "${nombre}" con todos sus ítems? No se puede deshacer.`)) return;
      listas = listas.filter(n => n.id !== nota.id);
      programarGuardado();
      dibujar();
    } else if (accion === 'agregar-item') {
      const input = notaEl.querySelector('.nm-nuevo-item');
      const cant = notaEl.querySelector('.nm-nueva-cant');
      const item = agregarItem(notaEl, input.value, cant ? cant.value : '');
      if (!item) { input.focus(); return; }
      const idNota = nota.id;
      dibujar();
      enfocar(`[data-nota-id="${idNota}"] .nm-nuevo-item`);
    }
  });

  contenedor.addEventListener('input', (e) => {
    const campo = e.target.dataset.campo;
    if (!campo) return;
    if (campo === 'titulo') {
      const nota = buscarNota(e.target);
      if (!nota) return;
      // Siempre en mayúsculas, sin que el cursor salte de lugar
      const pos = e.target.selectionStart;
      e.target.value = aTitulo(e.target.value);
      if (pos !== null) e.target.setSelectionRange(pos, pos);
      nota.titulo = e.target.value;
      tocarNota(nota);
      programarGuardado();
    } else if (campo === 'cantidad') {
      const nota = buscarNota(e.target);
      const item = buscarItem(nota, e.target);
      if (!item) return;
      item.cantidad = e.target.value;
      tocarNota(nota);
      programarGuardado();
    } else if (campo === 'item') {
      const nota = buscarNota(e.target);
      const item = buscarItem(nota, e.target);
      if (!item) return;
      item.texto = e.target.value.replace(/\n/g, ' ');
      autoajustar(e.target);
      tocarNota(nota);
      programarGuardado();
    }
  });

  contenedor.addEventListener('keydown', (e) => {
    const campo = e.target.dataset?.campo;
    if (!campo) return;

    if (campo === 'nuevo-item' && e.key === 'Enter') {
      e.preventDefault();
      const notaEl = e.target.closest('.nm-nota');
      const idNota = notaEl.dataset.notaId;
      const cant = notaEl.querySelector('.nm-nueva-cant');
      if (!agregarItem(notaEl, e.target.value, cant ? cant.value : '')) return;
      dibujar();
      enfocar(`[data-nota-id="${idNota}"] ${cant ? '.nm-nueva-cant' : '.nm-nuevo-item'}`);
    }

    // Enter en una cantidad: pasa al texto del mismo ítem
    if (campo === 'nueva-cant' && e.key === 'Enter') {
      e.preventDefault();
      e.target.closest('.nm-nota').querySelector('.nm-nuevo-item')?.focus();
    }
    if (campo === 'cantidad' && e.key === 'Enter') {
      e.preventDefault();
      e.target.closest('.nm-item').querySelector('.nm-item-texto')?.focus();
    }

    if (campo === 'titulo' && e.key === 'Enter') {
      e.preventDefault();
      e.target.closest('.nm-nota').querySelector('.nm-nuevo-item')?.focus();
    }

    if (campo === 'item') {
      const nota = buscarNota(e.target);
      const item = buscarItem(nota, e.target);
      if (!item) return;

      // Enter: crea un ítem nuevo justo debajo (como en Notas del iPhone)
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!item.texto.trim()) return;
        item.texto = aFraseItem(item.texto.trim());
        const nuevo = { id: nuevoId(), texto: '', hecho: false };
        if (nota.tipo === 'compra') nuevo.cantidad = '';
        const pos = nota.items.findIndex(i => i.id === item.id);
        nota.items.splice(pos + 1, 0, nuevo);
        tocarNota(nota);
        programarGuardado();
        const idNota = nota.id;
        dibujar();
        enfocar(`[data-nota-id="${idNota}"] [data-item-id="${nuevo.id}"] ${nota.tipo === 'compra' ? '.nm-cant' : '.nm-item-texto'}`);
      }

      // Retroceso en un ítem vacío: lo elimina y vuelve al anterior
      if (e.key === 'Backspace' && !e.target.value && !item.cantidad) {
        e.preventDefault();
        const pos = nota.items.findIndex(i => i.id === item.id);
        nota.items.splice(pos, 1);
        tocarNota(nota);
        programarGuardado();
        const idNota = nota.id;
        const anterior = nota.items[pos - 1];
        dibujar();
        if (anterior) {
          const el = enfocar(`[data-nota-id="${idNota}"] [data-item-id="${anterior.id}"] .nm-item-texto`);
          if (el) el.setSelectionRange(el.value.length, el.value.length);
        } else {
          enfocar(`[data-nota-id="${idNota}"] .nm-nuevo-item`);
        }
      }
    }
  });

  // Al salir de un ítem se ordena su texto: primera letra en mayúscula, el resto en minúscula
  contenedor.addEventListener('focusout', (e) => {
    if (e.target.dataset?.campo !== 'item') return;
    const nota = buscarNota(e.target);
    const item = buscarItem(nota, e.target);
    if (!item) return;
    const ordenado = aFraseItem(item.texto.trim());
    if (ordenado === item.texto && e.target.value === ordenado) return;
    item.texto = ordenado;
    e.target.value = ordenado;
    autoajustar(e.target);
    tocarNota(nota);
    programarGuardado();
  });

  // Si cierran la pestaña o cambian de app con algo sin guardar, se guarda igual
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') guardarAhora();
  });
  window.addEventListener('pagehide', () => { guardarAhora(); });

  // ---------- API pública ----------

  return {
    /** Muestra la sección solo si el lead está Ganado. */
    mostrar(lead) {
      guardarAhora(); // por si había cambios pendientes del lead anterior
      detenerEscucha();
      if (!lead || lead.etapa !== 'Ganado') {
        leadId = null;
        tokenTodas = null;
        tokenTodo = null;
        listas = [];
        contenedor.innerHTML = '';
        contenedor.style.display = 'none';
        return;
      }
      tokenTodas = lead.compartidaComprasToken || (leadId === lead.id ? tokenTodas : null);
      tokenTodo = lead.compartidaTodoToken || (leadId === lead.id ? tokenTodo : null);
      leadId = lead.id;
      nombreCliente = String(lead.nombre || '').trim().toLocaleUpperCase('es-CL');
      const nombreTipo = String(lead.tipoProyecto || '').trim();
      tipoCodigo = String(lead.tipoProyectoCodigo || '').trim().toUpperCase()
        || (/cocina/i.test(nombreTipo) ? 'COC' : 'GENERAL');
      const primera = nombreTipo.split(/\s+/)[0] || '';
      tipoEtiqueta = tipoCodigo === 'COC' ? 'Cocina'
        : (primera ? primera.charAt(0).toLocaleUpperCase('es-CL') + primera.slice(1).toLocaleLowerCase('es-CL') : '');
      listas = JSON.parse(JSON.stringify(Array.isArray(lead.listasMateriales) ? lead.listasMateriales : []));
      // Las secciones antiguas eran todas 'nota': si el título dice "Compra(s)…",
      // se muestran como compra (con cantidad) para no tener que rehacerlas.
      listas.forEach(n => {
        if (n.tipo !== 'compra') n.tipo = /^\s*compras?\b/i.test(n.titulo || '') ? 'compra' : 'nota';
      });
      // Notas ya existentes: se ajustan a las reglas (título en mayúsculas, ítems en frase)
      let cambioFormato = false;
      listas.forEach(n => {
        const titulo = aTitulo(n.titulo);
        if (titulo !== (n.titulo || '')) { n.titulo = titulo; cambioFormato = true; }
        (n.items || []).forEach(i => {
          const texto = aFraseItem(i.texto);
          if (texto !== i.texto) { i.texto = texto; cambioFormato = true; }
        });
      });
      hayPendiente = false;
      contenedor.style.display = '';
      dibujar();
      if (cambioFormato) programarGuardado();
      iniciarEscucha();
    },
    /** Se llama al salir de la ficha, para no perder lo último que se escribió. */
    ocultar() {
      guardarAhora();
      detenerEscucha();
    }
  };
}
