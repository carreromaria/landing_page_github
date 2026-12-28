// ============================================================
// LINENCE — Lista de compras compartida (página pública)
// ============================================================
// Se abre con ?c=CODIGO. Solo lee esa lista y permite marcar/desmarcar
// casillas (campo 'marcas'); no hay inicio de sesión ni acceso a nada más.

import { db } from './firebase-config.js';
import {
  doc, onSnapshot, updateDoc, serverTimestamp, FieldPath
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const app = document.getElementById('app');
const avisoEl = document.getElementById('aviso');
const codigo = new URLSearchParams(window.location.search).get('c') || '';

let datos = null;
let marcas = {};
let temporizadorAviso = null;

function esc(t) {
  return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function avisar(mensaje) {
  avisoEl.textContent = mensaje;
  avisoEl.classList.add('cp-visible');
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => avisoEl.classList.remove('cp-visible'), 2800);
}

function mensaje(texto) {
  app.innerHTML = `<p class="cp-mensaje">${esc(texto)}</p>`;
}

// 'AAAA-MM-DD' → «14 de enero de 2027»
function fechaLarga(s) {
  const [a, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return a && m && d ? new Date(a, m - 1, d).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
}
function textoInstalacion() {
  const a = fechaLarga(datos.instalacionInicio || datos.instalacionFin), b = fechaLarga(datos.instalacionFin);
  return !a ? '' : b && b !== a ? `${a} al ${b}` : a;
}

function filaItem(i) {
  return `
        <button type="button" class="cp-item${marcas[i.id] === true ? ' cp-hecho' : ''}" data-id="${esc(i.id)}" role="checkbox" aria-checked="${marcas[i.id] === true}">
          <span class="cp-check" aria-hidden="true">✓</span>
          ${i.cantidad ? `<span class="cp-cant">${esc(i.cantidad)}</span>` : ''}
          <span class="cp-texto">${esc(i.texto)}</span>
        </button>`;
}

function dibujar() {
  // Una lista sola ('items') o todas las compras del cliente ('secciones')
  const secciones = Array.isArray(datos.secciones) && datos.secciones.length
    ? datos.secciones
    : [{ titulo: '', items: Array.isArray(datos.items) ? datos.items : [] }];
  const todos = secciones.flatMap(sec => sec.items || []);
  const hechos = todos.filter(i => marcas[i.id] === true).length;
  const variasSecciones = secciones.length > 1 || (datos.secciones && datos.secciones.length);
  app.innerHTML = `
    <header class="cp-ficha">
      ${datos.cliente ? `<div class="cp-rotulo">Cliente</div><div class="cp-cliente">${esc(datos.cliente)}</div>` : ''}
      ${datos.codigoProyecto || textoInstalacion() ? `<dl class="cp-datos">
        ${datos.codigoProyecto ? `<div><dt>Proyecto</dt><dd>${esc(datos.codigoProyecto)}</dd></div>` : ''}
        ${textoInstalacion() ? `<div><dt>Instalación</dt><dd>${esc(textoInstalacion())}</dd></div>` : ''}
      </dl>` : ''}
    </header>
    <div class="cp-encabezado">
      <h1 class="cp-titulo">${esc(datos.titulo || 'Lista de compras')}</h1>
      <span class="cp-progreso">${hechos}/${todos.length}</span>
    </div>
    <div class="cp-avance"><span style="width:${todos.length ? Math.round(hechos * 100 / todos.length) : 0}%"></span></div>
    ${datos.activa === false ? '<div class="cp-cerrada">Esta lista fue cerrada: ya no se pueden marcar casillas.</div>' : ''}
    ${secciones.map(sec => {
      const items = sec.items || [];
      const h = items.filter(i => marcas[i.id] === true).length;
      return `
    ${variasSecciones ? `<h2 class="cp-seccion"><span>${esc(sec.titulo || 'Compras')}</span><span class="cp-seccion-cont">${h}/${items.length}</span></h2>` : ''}
    <div class="cp-lista">${items.map(filaItem).join('')}
    </div>`;
    }).join('')}`;
}

app.addEventListener('click', async e => {
  const boton = e.target.closest('.cp-item');
  if (!boton || !datos) return;
  if (datos.activa === false) { avisar('La lista está cerrada.'); return; }
  const id = boton.dataset.id;
  const anterior = marcas[id] === true;
  marcas[id] = !anterior;
  dibujar();
  try {
    await updateDoc(doc(db, 'listasCompartidas', codigo), new FieldPath('marcas', id), !anterior, 'actualizadoEn', serverTimestamp());
  } catch (err) {
    console.error('No se pudo guardar la casilla:', err);
    marcas[id] = anterior;
    dibujar();
    avisar('No se pudo guardar. Revisa tu conexión.');
  }
});

if (!/^[A-Za-z0-9_-]{20,64}$/.test(codigo)) {
  mensaje('Este enlace no es válido.');
} else {
  onSnapshot(doc(db, 'listasCompartidas', codigo),
    snap => {
      if (!snap.exists()) { datos = null; mensaje('Esta lista no existe o fue eliminada.'); return; }
      datos = snap.data();
      marcas = (datos.marcas && typeof datos.marcas === 'object') ? { ...datos.marcas } : {};
      dibujar();
    },
    err => {
      console.error(err);
      mensaje('No pudimos abrir la lista. Revisa tu conexión o pide un enlace nuevo.');
    });
}
