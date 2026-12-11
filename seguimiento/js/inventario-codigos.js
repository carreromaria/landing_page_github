// ============================================================
// LINENCE — Códigos de inventario de 9 caracteres: FF SS AAA NN
//   FF = familia · SS = subfamilia · AAA = variante (color/tipo) · NN = medida o correlativo
// Ej.: MAMLBLA18 = Materiales · Melamina · Blanco · 18 mm
// ============================================================

export const FAMILIAS = {
  MA: { nombre: 'Materiales', subs: { ML: 'Melamina', MD: 'MDF', CP: 'Canto PVC', TC: 'Terciado' } },
  HE: { nombre: 'Herrajes', subs: { BI: 'Bisagra', CO: 'Corredera', TI: 'Tirador', PA: 'Pata', SO: 'Soporte' } },
  CU: { nombre: 'Cubiertas', subs: { CZ: 'Cuarzo', GR: 'Granito', LA: 'Laminado', MD: 'Madera' } },
  AC: { nombre: 'Accesorios', subs: { LD: 'Cinta LED', CE: 'Cesto', OR: 'Organizador', BA: 'Basurero', ES: 'Especiero' } },
  CN: { nombre: 'Consumibles', subs: { TO: 'Tornillo', AD: 'Adhesivo', LI: 'Lija', BR: 'Broca' } },
  HM: { nombre: 'Herramientas manuales', subs: { DE: 'Destornillador', MA: 'Martillo', SE: 'Serrucho' } },
  HS: { nombre: 'Herramientas seriadas', subs: { TA: 'Taladro', SI: 'Sierra', RU: 'Rutero' } },
  EP: { nombre: 'EPP y seguridad', subs: { ZA: 'Zapato', GU: 'Guantes', LE: 'Lentes' } }
};

// Sugerencias para el bloque AAA (los colores son los mismos del Despiece)
export const VARIANTES = {
  BLA: 'Blanco', MAR: 'Marfil', GRE: 'Gres', ROB: 'Roble', NOG: 'Nogal', GRA: 'Grafito', NEG: 'Negro', DOR: 'Dorado',
  CSU: 'Cierre suave', TEL: 'Telescópica', BAR: 'Barra', AGL: 'Aglomerado', CAL: 'Cálida', FRI: 'Fría', PHI: 'Phillips', SEG: 'Seguridad'
};

const RE = /^[A-Z]{2}[A-Z]{2}[A-Z0-9]{3}\d{2}$/;

/** Devuelve '' si el código es válido, o el motivo del error. */
export function validarCodigo(cod) {
  if (cod.length !== 9) return 'El código debe tener 9 caracteres (FF SS AAA NN)';
  if (!RE.test(cod)) return 'Formato: 2 letras familia + 2 subfamilia + 3 variante + 2 números';
  const f = FAMILIAS[cod.slice(0, 2)];
  if (!f) return 'Familia desconocida: ' + cod.slice(0, 2);
  if (!f.subs[cod.slice(2, 4)]) return 'Subfamilia desconocida para ' + f.nombre + ': ' + cod.slice(2, 4);
  return '';
}

/**
 * Arma el código. Si `nn` viene vacío usa el siguiente correlativo libre (01–99)
 * dentro del mismo prefijo FFSSAAA. Devuelve { cod } o { error }.
 */
export function armarCodigo({ fam, sub, variante, nn }, existentes) {
  const v = String(variante || '').trim().toUpperCase();
  if (!fam || !sub) return { error: 'Elige familia y subfamilia' };
  if (!/^[A-Z0-9]{3}$/.test(v)) return { error: 'La variante son 3 letras o números (ej.: BLA, CSU)' };
  const prefijo = fam + sub + v;
  const usados = new Set(existentes.filter(c => c.startsWith(prefijo)).map(c => c.slice(7)));
  let num;
  if (String(nn ?? '').trim() !== '') {
    const n = Number(nn);
    if (!Number.isInteger(n) || n < 0 || n > 99) return { error: 'Medida o correlativo: número entero de 0 a 99' };
    num = String(n).padStart(2, '0');
    if (usados.has(num)) return { error: `Ya existe ${prefijo}${num}. Deja la medida vacía para usar el siguiente correlativo` };
  } else {
    let n = 1; while (usados.has(String(n).padStart(2, '0')) && n < 100) n++;
    if (n > 99) return { error: 'Ya no quedan correlativos para ' + prefijo };
    num = String(n).padStart(2, '0');
  }
  return { cod: prefijo + num };
}
