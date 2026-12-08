'use strict';
/*
 * Saca los datos de una factura o ticket español a partir de su texto (lectura rápida).
 * Son reglas sencillas: pueden fallar, por eso lo que no se encuentra se deja vacío
 * y la app avisa para que el usuario lo rellene a mano.
 */

const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, oct: 10, nov: 11, dic: 12 };

function quitarTildes(t) { return t.normalize('NFD').replace(/[̀-ͯ]/g, ''); }

// ------------------------------- Importes -------------------------------
// 1.234,56 · 1234,56 · 1234.56 · 12,5 € (los porcentajes no cuentan)
const RE_IMPORTE = /(?<![\d.,])(-?\d{1,3}(?:[.\s]\d{3})+|-?\d+)\s?[,.]\s{0,3}(\d{2})(?![\d%])(?!\s?%)/g;

function importes(linea) {
  const salida = [];
  for (const m of linea.matchAll(RE_IMPORTE)) {
    const entero = m[1].replace(/[.\s]/g, '');
    salida.push(Number(entero + '.' + m[2]));
  }
  return salida;
}

const redondear = (n) => Math.round(n * 100) / 100;

function importeDeEtiqueta(lineas, esEtiqueta, noEs) {
  const valores = [];
  lineas.forEach((l, i) => {
    const s = quitarTildes(l.toLowerCase());
    if (!esEtiqueta.test(s) || (noEs && noEs.test(s))) return;
    let v = importes(l);
    if (!v.length && lineas[i + 1]) v = importes(lineas[i + 1]); // el importe en la línea de abajo
    if (v.length) valores.push(v[v.length - 1]);
  });
  return valores;
}

// ------------------------------- Fechas -------------------------------
function fechaValida(a, m, d) {
  if (a < 100) a += 2000;
  const hoy = new Date();
  if (a < 2000 || a > hoy.getFullYear() + 1 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const f = new Date(Date.UTC(a, m - 1, d));
  if (f.getUTCMonth() !== m - 1) return null;
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function fechasDe(linea) {
  const s = quitarTildes(linea.toLowerCase());
  const salida = [];
  for (const m of s.matchAll(/(?<!\d)(\d{1,2})\s?[/\-.]\s?(\d{1,2})\s?[/\-.]\s?(\d{4}|\d{2})(?!\d)/g)) {
    const f = fechaValida(+m[3], +m[2], +m[1]); if (f) salida.push(f);
  }
  for (const m of s.matchAll(/(?<!\d)(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?!\d)/g)) {
    const f = fechaValida(+m[1], +m[2], +m[3]); if (f) salida.push(f);
  }
  for (const m of s.matchAll(/(?<!\d)(\d{1,2})\s*(?:de\s+)?([a-z]{3,10})\.?\s*(?:de\s+|del\s+)?(\d{4})/g)) {
    if (MESES[m[2]]) { const f = fechaValida(+m[3], MESES[m[2]], +m[1]); if (f) salida.push(f); }
  }
  return salida;
}

// ------------------------------- NIF -------------------------------
const RE_NIF = /(?<![A-Z0-9])(?:ES)?([A-HJNP-SUVW][\s.-]?\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?[0-9A-J]|\d{8}[\s-]?[A-Z]|[XYZ][\s-]?\d{7}[\s-]?[A-Z])(?![A-Z0-9])/g;

function nifs(texto) {
  return Array.from(texto.toUpperCase().matchAll(RE_NIF), (m) => m[1].replace(/[\s.-]/g, ''));
}

// ------------------------------- Proveedor -------------------------------
const RE_SOCIEDAD = /\b(S\.?\s?L\.?\s?U?\.?|S\.?\s?A\.?\s?U?\.?|S\.?\s?COOP\.?|S\.?\s?L\.?\s?L\.?|C\.?\s?B\.?)\s*$/i;
const RE_NO_NOMBRE = /(factura|ticket|tique|fecha|cliente|\bn[ºo°]|\btelf?\b|tel[eé]fono|www\.|@|\bcif\b|\bnif\b|\biva\b|\btotal\b|\bhora\b|\bmesa\b|\d{5})|^(c\/|calle|avda|avenida|plaza|pza|paseo|ctra)\b/i;

function proveedorDe(lineas) {
  const primeras = lineas.slice(0, 12);
  const conSociedad = primeras.find((l) => RE_SOCIEDAD.test(l.replace(/[,.]+$/, '').trim()) || /\b(S\.L\.|S\.A\.|SLU|S\.L\.U\.)\b/i.test(l));
  if (conSociedad) return limpiarNombre(conSociedad);
  const candidata = lineas.slice(0, 6).find((l) => {
    const letras = (l.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ]/g) || []).length;
    const digitos = (l.match(/\d/g) || []).length;
    return letras >= 3 && digitos <= 2 && !RE_NO_NOMBRE.test(l);
  });
  return candidata ? limpiarNombre(candidata) : '';
}

function limpiarNombre(l) {
  return l.replace(/\s{2,}/g, ' ').replace(/^(raz[oó]n social|emisor|proveedor)\s*:?\s*/i, '')
    .replace(/(CIF|NIF)\s*:?.*$/i, '').trim().slice(0, 120);
}

// ------------------------------- Número -------------------------------
function numeroDe(lineas) {
  for (const l of lineas) {
    const s = quitarTildes(l);
    const m = /(?:factura|fra\.?|ticket|tique|n[ºo°]\.?|num(?:ero)?\.?|documento)\s*(?:n[ºo°]\.?|num(?:ero)?\.?|de factura)?\s*[:#]?\s*([A-Z]{0,4}[\s-]?[0-9][A-Z0-9/\-]{0,18})/i.exec(s);
    if (m && /\d/.test(m[1]) && !fechasDe(m[1]).length) return m[1].replace(/\s+/g, '').slice(0, 40);
  }
  return '';
}

/**
 * texto -> { tipo, fecha, proveedor, nif, numero, base, iva, total }
 * nifPropio: el NIF del usuario (para no confundirlo con el del proveedor).
 */
function extraer(texto, nifPropio) {
  const lineas = String(texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const todo = lineas.join('\n');
  const minus = quitarTildes(todo.toLowerCase());
  const propio = String(nifPropio || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  // NIF y tipo
  const encontrados = nifs(todo);
  const ajenos = encontrados.filter((n) => n !== propio);
  const esFactura = /factura(?!\s+simplificada)/.test(minus);
  const esTicket = /ticket|tique|factura\s+simplificada|ticket\s+regalo|gracias por su (visita|compra)/.test(minus);
  let tipo = esFactura ? 'factura-recibida' : esTicket ? 'ticket' : '';

  // Fecha: primero en las líneas que dicen "fecha"
  let fecha = '';
  for (const l of lineas) if (/fecha/i.test(l) && fechasDe(l).length) { fecha = fechasDe(l)[0]; break; }
  if (!fecha) for (const l of lineas) { const f = fechasDe(l); if (f.length) { fecha = f[0]; break; } }

  // Importes
  const totales = importeDeEtiqueta(lineas, /\b(total|importe total|a pagar|total factura)\b/, /sub\s*-?total|total\s+(base|iva|bruto|neto|imponible|articulos|unidades|uds)|base\s+total/);
  const bases = importeDeEtiqueta(lineas, /\b(base imponible|base|subtotal|sub-total|importe neto|neto)\b/, /total\s+factura/);
  const ivas = importeDeEtiqueta(lineas, /\b(i\.?v\.?a\.?|cuota|impuestos?)\b/, /base|total|incluido|incl\./);

  let total = totales.length ? Math.max(...totales) : null;
  let base = bases.length ? redondear(bases.reduce((a, b) => a + b, 0)) : null;
  let iva = ivas.length ? redondear(ivas.reduce((a, b) => a + b, 0)) : null;
  if (base !== null && total !== null && base > total) base = null; // algo raro: mejor vacío
  if (total === null && base !== null && iva !== null) total = redondear(base + iva);
  if (iva === null && base !== null && total !== null) iva = redondear(total - base);
  if (base === null && iva !== null && total !== null) base = redondear(total - iva);
  if (total === null) { const todos = importes(todo); if (todos.length && tipo === 'ticket') total = Math.max(...todos); }
  if (!tipo && total !== null) tipo = 'ticket';

  const proveedor = proveedorDe(lineas);
  const pago = pagoDe(todo);
  return {
    tipo: tipo || undefined,
    fecha: fecha || undefined,
    proveedor,
    nif: ajenos[0] || '',
    numero: numeroDe(lineas),
    base, iva, total,
    // Casillas de la app
    importe: total,
    pagoTipo: pago.tipo,
    ultimos4: pago.ultimos4
  };
}

/** ¿Cómo se pagó? Tarjeta (y sus 4 últimos números, si salen), efectivo, Bizum… */
function pagoDe(texto) {
  const s = quitarTildes(texto.toLowerCase());
  const m = /(?:\*{2,}|x{3,}|·{2,}|\.{3,})\s?(\d{4})(?!\d)/i.exec(texto);
  const ultimos4 = m ? m[1] : '';
  let tipo = '';
  if (ultimos4 || /tarjeta|visa|mastercard|master card|maestro|amex|american express|contactless|datafono|tpv|debito|credito/.test(s)) tipo = 'tarjeta';
  else if (/bizum/.test(s)) tipo = 'bizum';
  else if (/transferencia/.test(s)) tipo = 'transferencia';
  else if (/domiciliacion|domiciliado|adeudo|recibo bancario/.test(s)) tipo = 'domiciliacion';
  else if (/efectivo|entregado|cambio\b|metalico/.test(s)) tipo = 'efectivo';
  return { tipo, ultimos4 };
}

module.exports = { extraer, importes, fechasDe, nifs, pagoDe };
