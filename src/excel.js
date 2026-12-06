'use strict';
/*
 * Excel con la lista de gastos. Se vuelve a crear cada vez que llega o cambia
 * un documento (mientras la caja está abierta; si estaba cerrada, al abrirla).
 * Una hoja por proyecto, más un "Resumen" con los totales.
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const Formato = require('../public/shared/caja-formato.js');
const Campos = require('../public/shared/campos.js');

const NOMBRE = 'Resumen de documentos.xlsx';
const ENLACE = 'caja-documentos://ver/';
const EUROS = '#,##0.00 "€"';
const PORCENTAJE = '0.##" %"';
const TRIMESTRES = { T1: '1.º (ene-mar)', T2: '2.º (abr-jun)', T3: '3.º (jul-sep)', T4: '4.º (oct-dic)' };
const NOMBRES_CAMPO = Object.fromEntries([['fecha', 'Fecha'], ...Campos.CAMPOS.map((c) => [c.clave, c.etiqueta])]);

function aFecha(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
}

// Excel no guarda zona horaria: escribimos la hora tal como se ve en este ordenador.
function horaLocal(d) { return new Date(d.getTime() - d.getTimezoneOffset() * 60000); }
const redondear = (n) => Math.round(n * 100) / 100;

function estadoDatos(d) {
  if (d.leyendo) return 'Leyendo…';
  if (d.revisado) return 'Revisado a mano';
  if (d.ia && d.ia.estado === 'leido' && d.ia.faltan && d.ia.faltan.length) return 'Falta: ' + d.ia.faltan.map((k) => NOMBRES_CAMPO[k] || k).join(', ');
  if (d.ia && d.ia.estado === 'leido') return d.ia.quien === 'rapida' ? 'Lectura rápida' : 'Leído con IA';
  if (d.ia && d.ia.estado === 'error') return 'No se pudo leer';
  return d.campos ? 'Escrito a mano' : 'Sin rellenar';
}

/** Nombre válido para una hoja: máximo 31 letras, sin []:*?/\ y sin repetir. */
function nombreHoja(nombre, usados) {
  const base = String(nombre || 'Proyecto').replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Proyecto';
  let n = base, i = 2;
  while (usados.has(n.toLowerCase()) ) { const suf = ` (${i++})`; n = base.slice(0, 31 - suf.length) + suf; }
  usados.add(n.toLowerCase());
  return n;
}

function cabecera(hoja, fila = 1) {
  const f = hoja.getRow(fila);
  f.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  f.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F7A4D' } };
  f.height = 22;
}

function columnaDe(c) {
  const anchos = { texto: 26, textoLargo: 40, euros: 14, porcentaje: 9, lista: 20 };
  const col = { header: c.etiqueta, key: 'c_' + c.clave, width: anchos[c.tipo] || 20 };
  if (c.tipo === 'euros') col.style = { numFmt: EUROS };
  if (c.tipo === 'porcentaje') col.style = { numFmt: PORCENTAJE };
  return col;
}

async function crearExcel(documentos, carpeta, organizacion, enlace = ENLACE) {
  const org = organizacion || { proyectos: [], pagos: [], categorias: [] };
  const listas = {
    pagos: new Map((org.pagos || []).map((p) => [p.id, p.nombre + (p.ultimos4 ? ' ····' + p.ultimos4 : '')])),
    categorias: new Map((org.categorias || []).map((c) => [c.id, c.nombre]))
  };
  const valorDe = (c, v) => {
    if (c.tipo === 'euros' || c.tipo === 'porcentaje') return typeof v === 'number' ? v : null;
    if (c.tipo === 'lista') return v ? listas[c.lista].get(v) || '(borrado)' : '';
    return v || '';
  };

  const libro = new ExcelJS.Workbook();
  libro.creator = 'Caja Documentos';
  libro.created = new Date();

  const orden = documentos.filter((d) => !d.danado)
    .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || (a.anadido || '').localeCompare(b.anadido || ''));
  const proyectos = org.proyectos && org.proyectos.length ? org.proyectos : [{ id: undefined, nombre: 'Documentos', carpeta: '' }];
  const proyectoDe = (id) => proyectos.find((p) => p.id === id) || proyectos[0];

  const resumen = libro.addWorksheet('Resumen'); // primero, para que se vea al abrir
  const usados = new Set(['resumen', 'léeme']);

  for (const p of proyectos) {
    const hoja = libro.addWorksheet(nombreHoja(p.nombre, usados));
    hoja.columns = [
      { header: 'Documento', key: 'ver', width: 11 },
      { header: 'Fecha', key: 'fecha', width: 12, style: { numFmt: 'dd/mm/yyyy' } },
      { header: 'Año', key: 'anio', width: 7 },
      { header: 'Trimestre', key: 'trimestre', width: 14 },
      { header: 'Tipo', key: 'tipo', width: 10 },
      ...Campos.CAMPOS.map(columnaDe),
      { header: 'Datos', key: 'estado', width: 24 },
      { header: 'Otros documentos', key: 'extra', width: 11 },
      { header: 'Llegó desde', key: 'origen', width: 12 },
      { header: 'Añadido el', key: 'anadido', width: 17, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
      { header: 'Archivo (cifrado)', key: 'archivo', width: 40 }
    ];
    for (const d of orden.filter((x) => proyectoDe(x.proyecto) === p)) {
      const campos = Campos.limpiar(d.campos);
      const extra = (d.adjuntos || []).length;
      const fila = {
        // Abre Caja Documentos y enseña la factura y sus otros documentos (pide la contraseña si hace falta).
        // Fórmula HIPERVINCULO: la entienden Excel, Numbers, LibreOffice y Proton Sheets.
        ver: { formula: `HYPERLINK("${enlace + d.id}","${extra ? '📄 Ver (' + (extra + 1) + ')' : '📄 Ver'}")`, result: extra ? '📄 Ver (' + (extra + 1) + ')' : '📄 Ver' },
        fecha: aFecha(d.fecha),
        anio: Number(d.anio),
        trimestre: TRIMESTRES[d.trimestre] || d.trimestre,
        tipo: Formato.TIPOS[d.tipo] || 'Otro',
        estado: estadoDatos(d),
        extra: (d.adjuntos || []).length || null,
        origen: d.origen === 'movil' ? 'Móvil' : 'Ordenador',
        anadido: d.anadido ? horaLocal(new Date(d.anadido)) : null,
        archivo: [p.carpeta, d.anio, d.trimestre, d.id + '.caja'].filter(Boolean).join('/')
      };
      for (const c of Campos.CAMPOS) fila['c_' + c.clave] = valorDe(c, campos[c.clave]);
      const r = hoja.addRow(fila);
      r.getCell('ver').font = { color: { argb: 'FF1F5FBF' }, underline: true };
      if (d.ia && d.ia.faltan && d.ia.faltan.length && !d.revisado) r.getCell('estado').font = { color: { argb: 'FFC0392B' }, bold: true };
    }
    cabecera(hoja);
    hoja.views = [{ state: 'frozen', ySplit: 1 }];
    hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: hoja.columns.length } };
  }

  // ----- Resumen: por proyecto y trimestre, y por método de pago y categoría -----
  resumen.columns = [
    { key: 'a', width: 26 }, { key: 'b', width: 8 }, { key: 'c', width: 14 }, { key: 'd', width: 12 },
    { key: 'e', width: 16 }, { key: 'f', width: 14 }, { key: 'g', width: 16 }, { key: 'h', width: 12 }
  ];
  const bloque = (titulo, cabeceras, filas, formatos) => {
    if (resumen.rowCount) resumen.addRow([]);
    const t = resumen.addRow([titulo]);
    t.font = { bold: true, size: 13 };
    resumen.addRow(cabeceras);
    cabecera(resumen, resumen.rowCount);
    for (const f of filas) {
      const r = resumen.addRow(f);
      formatos.forEach((fmt, i) => { if (fmt) r.getCell(i + 1).numFmt = fmt; });
    }
  };
  const sumar = (mapa, clave, inicial, d) => {
    if (!mapa.has(clave)) mapa.set(clave, { ...inicial, docs: 0, base: 0, iva: 0, total: 0, sinImporte: 0 });
    const g = mapa.get(clave);
    const c = Campos.limpiar(d.campos);
    g.docs += 1;
    if (typeof c.importe === 'number') g.total = redondear(g.total + c.importe); else g.sinImporte += 1;
    if (typeof c.base === 'number') { g.base = redondear(g.base + c.base); if (typeof c.importe === 'number') g.iva = redondear(g.iva + c.importe - c.base); }
  };

  const porTrimestre = new Map(), porPago = new Map(), porCategoria = new Map();
  for (const d of orden) {
    const p = proyectoDe(d.proyecto);
    const c = Campos.limpiar(d.campos);
    sumar(porTrimestre, [proyectos.indexOf(p), d.anio, d.trimestre].join('|'), { nombre: p.nombre, anio: Number(d.anio), trimestre: TRIMESTRES[d.trimestre] || d.trimestre }, d);
    sumar(porPago, c.pago || '', { nombre: c.pago ? listas.pagos.get(c.pago) || '(borrado)' : 'Sin método de pago' }, d);
    sumar(porCategoria, c.categoria || '', { nombre: c.categoria ? listas.categorias.get(c.categoria) || '(borrada)' : 'Sin categoría' }, d);
  }
  const E = EUROS;
  bloque('Gastos por proyecto y trimestre',
    ['Proyecto', 'Año', 'Trimestre', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
    [...porTrimestre.values()].map((g) => [g.nombre, g.anio, g.trimestre, g.docs, g.base, g.iva, g.total, g.sinImporte]),
    [null, null, null, null, E, E, E, null]);
  bloque('Por método de pago', ['Método de pago', '', '', 'Documentos', '', '', 'Total', 'Sin importe'],
    [...porPago.values()].map((g) => [g.nombre, '', '', g.docs, '', '', g.total, g.sinImporte]),
    [null, null, null, null, null, null, E, null]);
  bloque('Por categoría', ['Categoría', '', '', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
    [...porCategoria.values()].map((g) => [g.nombre, '', '', g.docs, g.base, g.iva, g.total, g.sinImporte]),
    [null, null, null, null, E, E, E, null]);
  resumen.addRow([]);
  resumen.addRow(['El IVA se calcula con "Importe total" menos "Importe sin IVA" cuando están los dos.']).font = { italic: true, color: { argb: 'FF666666' } };

  const nota = libro.addWorksheet('Léeme');
  nota.getColumn(1).width = 100;
  [
    'Este Excel lo rellena Caja Documentos automáticamente cada vez que guardas un documento.',
    'Hay una hoja por proyecto y una hoja "Resumen" con los totales.',
    'Si lo cambias a mano, tus cambios se perderán la próxima vez que se actualice.',
    'Los importes salen de los datos que rellenas tú o que lee la app: revísalos antes de usarlos.',
    'De las tarjetas solo se guardan los 4 últimos números.',
    'Para ver un documento, pulsa «📄 Ver» en su fila: se abre Caja Documentos (con tu contraseña) y te enseña la factura y sus otros documentos.',
    'El enlace «📄 Ver» funciona en el ordenador donde está Caja Documentos, con la app abierta (también desde la web de Proton Drive en ese ordenador). Desde el móvil u otro ordenador no se puede abrir: los documentos solo se abren con tu llave.',
    'Actualizado el ' + new Date().toLocaleString('es-ES')
  ].forEach((t) => nota.addRow([t]));

  const destino = path.join(carpeta, NOMBRE);
  const tmp = path.join(carpeta, '~' + NOMBRE + '.tmp');
  await libro.xlsx.writeFile(tmp);
  fs.renameSync(tmp, destino); // falla si el Excel está abierto en Windows: se reintenta después
  return destino;
}

module.exports = { crearExcel, NOMBRE, nombreHoja, ENLACE };
