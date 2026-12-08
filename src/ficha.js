'use strict';
/*
 * «Ficha» en PDF con los datos del formulario de un documento (para «Exportar sin cifrar»).
 * PDF sencillo de texto, sin librerías: Helvetica con WinAnsiEncoding (acentos, ñ y €).
 */

// Unicode -> byte de Windows-1252 (lo que entiende WinAnsiEncoding)
const CP1252 = { 0x20ac: 0x80, 0x201a: 0x82, 0x192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x2c6: 0x88, 0x2030: 0x89, 0x160: 0x8a, 0x2039: 0x8b, 0x152: 0x8c, 0x17d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x2dc: 0x98, 0x2122: 0x99, 0x161: 0x9a, 0x203a: 0x9b, 0x153: 0x9c, 0x17e: 0x9e, 0x178: 0x9f };
function texto(t) {
  let s = '';
  for (const ch of String(t)) {
    const c = ch.codePointAt(0);
    let b = c < 0x80 || (c >= 0xa0 && c <= 0xff) ? c : CP1252[c];
    if (b === undefined) b = 0x3f; // «?» para lo que no se puede escribir (emojis…)
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += '\\' + String.fromCharCode(b);
    else if (b < 0x20 || b > 0x7e) s += '\\' + b.toString(8).padStart(3, '0');
    else s += String.fromCharCode(b);
  }
  return '(' + s + ')';
}

/** Corta un texto en líneas de como mucho «max» letras. */
function cortar(t, max) {
  const salida = [];
  for (const parrafo of String(t || '').split(/\r?\n/)) {
    let linea = '';
    for (const palabra of parrafo.split(/\s+/)) {
      let p = palabra;
      while (p.length > max) { if (linea) { salida.push(linea); linea = ''; } salida.push(p.slice(0, max)); p = p.slice(max); }
      if (!linea) linea = p; else if ((linea + ' ' + p).length <= max) linea += ' ' + p; else { salida.push(linea); linea = p; }
    }
    salida.push(linea);
  }
  return salida;
}

/**
 * filas: [[etiqueta, valor], …]. Devuelve los bytes de un PDF A4.
 */
function crearFicha(titulo, filas, pie) {
  const ANCHO = 595, ALTO = 842, MARGEN = 56, LINEA = 16;
  const lineas = []; // { negrita, tamano, x, t }
  lineas.push({ negrita: true, tamano: 18, x: MARGEN, t: titulo, alto: 30 });
  for (const [etiqueta, valor] of filas) {
    const partes = cortar(valor === undefined || valor === null || valor === '' ? '—' : valor, 58);
    partes.forEach((p, i) => lineas.push({ negrita: false, tamano: 11, x: 220, t: p, etiqueta: i === 0 ? etiqueta : null, alto: LINEA }));
    lineas[lineas.length - 1].alto += 6;
  }
  if (pie) { lineas.push({ alto: 14 }); cortar(pie, 90).forEach((p) => lineas.push({ negrita: false, tamano: 9, x: MARGEN, t: p, alto: 13, gris: true })); }

  // Reparte en páginas
  const paginas = [[]];
  let y = ALTO - MARGEN;
  for (const l of lineas) {
    if (y - l.alto < MARGEN) { paginas.push([]); y = ALTO - MARGEN; }
    y -= l.alto;
    paginas[paginas.length - 1].push({ ...l, y });
  }
  const flujos = paginas.map((ls) => ls.filter((l) => l.t !== undefined).map((l) => {
    let c = (l.gris ? '0.4 g ' : '0 g ') + `BT /${l.negrita ? 'F2' : 'F1'} ${l.tamano} Tf ${l.x} ${l.y} Td ${texto(l.t)} Tj ET`;
    if (l.etiqueta) c += ` 0.3 g BT /F2 11 Tf ${MARGEN} ${l.y} Td ${texto(l.etiqueta)} Tj ET`;
    return c;
  }).join('\n'));

  const objetos = [];
  const nuevo = (contenido) => { objetos.push(contenido); return objetos.length; };
  const catalogo = nuevo(null), arbol = nuevo(null);
  const f1 = nuevo('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = nuevo('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const hojas = flujos.map((f) => {
    const datos = Buffer.from(f, 'latin1');
    const c = nuevo('<< /Length ' + datos.length + ' >>\nstream\n' + f + '\nendstream');
    return nuevo(`<< /Type /Page /Parent ${arbol} 0 R /MediaBox [0 0 ${ANCHO} ${ALTO}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`);
  });
  objetos[catalogo - 1] = `<< /Type /Catalog /Pages ${arbol} 0 R >>`;
  objetos[arbol - 1] = `<< /Type /Pages /Kids [${hojas.map((h) => h + ' 0 R').join(' ')}] /Count ${hojas.length} >>`;
  const info = nuevo(`<< /Title ${texto(titulo)} /Producer (DocuBox) >>`);

  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const posiciones = [];
  objetos.forEach((o, i) => { posiciones.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n` + posiciones.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root ${catalogo} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

module.exports = { crearFicha, texto, cortar };
