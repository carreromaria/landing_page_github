// Las casillas de cantidad solo aceptan números (con coma o punto para decimales).
const CANTIDAD = '#ntCant, .i-cant, .nm-cant';

// En captura: el valor queda limpio antes de que la lista lo lea y lo guarde.
document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.matches?.(CANTIDAD)) return;
  const limpio = el.value.replace(/[^\d.,]/g, '');
  if (limpio !== el.value) el.value = limpio;
}, true);

// En el celular abre el teclado numérico
document.addEventListener('focusin', (e) => {
  if (e.target.matches?.(CANTIDAD)) e.target.inputMode = 'decimal';
});
