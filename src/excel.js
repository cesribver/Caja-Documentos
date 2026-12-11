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
const Catalogo = require('../public/shared/catalogo.js');

const NOMBRE = 'Resumen de documentos.xlsx';
const ENLACE = 'caja-documentos://ver/';
const EUROS = '#,##0.00 "€"';
const PORCENTAJE = '0.##" %"';
const TRIMESTRES = { T1: '1.º (ene-mar)', T2: '2.º (abr-jun)', T3: '3.º (jul-sep)', T4: '4.º (oct-dic)' };

function aFecha(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
}

// Excel no guarda zona horaria: escribimos la hora tal como se ve en este ordenador.
function horaLocal(d) { return new Date(d.getTime() - d.getTimezoneOffset() * 60000); }
const redondear = (n) => Math.round(n * 100) / 100;

function estadoDatos(d, nombres = {}) {
  if (d.leyendo) return 'Leyendo…';
  if (d.revisado) return 'Revisado a mano';
  if (d.ia && d.ia.estado === 'leido' && d.ia.faltan && d.ia.faltan.length) return 'Falta: ' + d.ia.faltan.map((k) => (k === 'fecha' ? 'Fecha' : nombres[k] || k)).join(', ');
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
  const anchos = { texto: 26, textoLargo: 40, numero: 12, euros: 14, porcentaje: 9, fecha: 12, lista: 20 };
  const col = { header: c.etiqueta, key: 'c_' + c.clave, width: anchos[c.tipo] || 20 };
  if (c.tipo === 'euros') col.style = { numFmt: EUROS };
  if (c.tipo === 'porcentaje') col.style = { numFmt: PORCENTAJE };
  if (c.tipo === 'fecha') col.style = { numFmt: 'dd/mm/yyyy' };
  return col;
}

/**
 * enlace: texto al que se añade el id, o función (documento) -> enlace.
 * extra.exportado: Excel de una copia sin cifrar (los enlaces abren los PDF de al lado).
 */
async function crearExcel(documentos, carpeta, organizacion, enlace = ENLACE, extra = {}) {
  const org = organizacion || { proyectos: [], pagos: [], categorias: [] };
  const campos = org.campos && org.campos.length ? org.campos : Campos.CAMPOS;
  const nombres = Object.fromEntries(campos.map((c) => [c.clave, c.etiqueta]));
  // Todas las listas de opciones: id de lista -> (id de opción -> nombre)
  const listas = {
    pagos: new Map((org.pagos || []).map((p) => [p.id, p.nombre + (p.ultimos4 ? ' ····' + p.ultimos4 : '')])),
    categorias: new Map((org.categorias || []).map((c) => [c.id, c.nombre]))
  };
  for (const l of org.listas || []) listas[l.id] = new Map((l.opciones || []).map((o) => [o.id, o.nombre]));
  const valorDe = (c, v) => {
    if (c.tipo === 'euros' || c.tipo === 'porcentaje' || c.tipo === 'numero') return typeof v === 'number' ? v : null;
    if (c.tipo === 'fecha') return aFecha(v);
    if (c.tipo === 'lista') return v ? (listas[c.lista] && listas[c.lista].get(v)) || '(borrado)' : '';
    return v || '';
  };

  const libro = new ExcelJS.Workbook();
  libro.creator = 'DocuBox';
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
      { header: 'Área', key: 'area', width: 13 },
      { header: 'Opción', key: 'opcion', width: 24 },
      { header: 'Apartado', key: 'apartado', width: 32 },
      ...campos.map(columnaDe),
      { header: 'Datos', key: 'estado', width: 24 },
      { header: 'Otros documentos', key: 'extra', width: 11 },
      { header: 'Llegó desde', key: 'origen', width: 12 },
      { header: 'Añadido el', key: 'anadido', width: 17, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
      { header: extra.exportado ? 'Archivo' : 'Archivo (cifrado)', key: 'archivo', width: 40 }
    ];
    for (const d of orden.filter((x) => proyectoDe(x.proyecto) === p)) {
      const valores = Campos.limpiar(d.campos, campos);
      const nExtra = (d.adjuntos || []).length;
      const ruta = Catalogo.nombres(p, d.ruta);
      const area = d.ruta && Catalogo.areaDe(d.ruta.opcion);
      const fila = {
        // Abre DocuBox y enseña la factura y sus otros documentos (pide la contraseña si hace falta).
        // Enlace normal de celda (no fórmula): Numbers, Excel y Proton Sheets lo importan como enlace pulsable.
        ver: { text: nExtra ? '📄 Ver (' + (nExtra + 1) + ')' : '📄 Ver', hyperlink: typeof enlace === 'function' ? enlace(d) : enlace + d.id },
        fecha: aFecha(d.fecha),
        anio: Number(d.anio),
        trimestre: TRIMESTRES[d.trimestre] || d.trimestre,
        tipo: Formato.TIPOS[d.tipo] || 'Otro',
        area: area ? area.nombre : 'Sin clasificar',
        opcion: ruta[0] || null,
        apartado: ruta.slice(1).join(' › ') || null,
        estado: estadoDatos(d, nombres),
        extra: (d.adjuntos || []).length || null,
        origen: d.origen === 'movil' ? 'Móvil' : 'Ordenador',
        anadido: d.anadido ? horaLocal(new Date(d.anadido)) : null,
        archivo: extra.archivoDe ? extra.archivoDe(d) : d.archivo || [p.carpeta, d.anio, d.trimestre, d.id + '.caja'].filter(Boolean).join('/')
      };
      for (const c of campos) fila['c_' + c.clave] = valorDe(c, valores[c.clave]);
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
  // Totales: salen de «Importe total» (y «Importe sin IVA» para el IVA); si no existen, del primer campo en euros.
  const campoTotal = campos.find((c) => c.clave === 'importe') || campos.find((c) => c.tipo === 'euros');
  const campoBase = campos.find((c) => c.clave === 'base' && c.tipo === 'euros');
  const sumar = (mapa, clave, inicial, d) => {
    if (!mapa.has(clave)) mapa.set(clave, { ...inicial, docs: 0, base: 0, iva: 0, total: 0, sinImporte: 0 });
    const g = mapa.get(clave);
    const c = Campos.limpiar(d.campos, campos);
    const total = campoTotal ? c[campoTotal.clave] : null, base = campoBase ? c[campoBase.clave] : null;
    g.docs += 1;
    if (typeof total === 'number') g.total = redondear(g.total + total); else g.sinImporte += 1;
    if (typeof base === 'number') { g.base = redondear(g.base + base); if (typeof total === 'number') g.iva = redondear(g.iva + total - base); }
  };

  const porTrimestre = new Map();
  const porOpcion = new Map();
  const porResultado = new Map(); // Organización financiera e Inversiones: ingresos/gastos, inversión/beneficio
  const camposLista = campos.filter((c) => c.tipo === 'lista');
  const porLista = new Map(camposLista.map((c) => [c.clave, new Map()]));
  for (const d of orden) {
    const p = proyectoDe(d.proyecto);
    const c = Campos.limpiar(d.campos, campos);
    sumar(porTrimestre, [proyectos.indexOf(p), d.anio, d.trimestre].join('|'), { nombre: p.nombre, anio: Number(d.anio), trimestre: TRIMESTRES[d.trimestre] || d.trimestre }, d);
    const nr = Catalogo.nombres(p, d.ruta), ar = d.ruta && Catalogo.areaDe(d.ruta.opcion);
    const op = d.ruta && Catalogo.OPCIONES[d.ruta.opcion];
    if (op && op.ladosPrimerNivel) {
      const i = d.ruta.partes.findIndex((x) => op.ladosPrimerNivel.some((l) => l.id === x));
      if (i > 0) {
        const nombre = Catalogo.nombres(p, { opcion: d.ruta.opcion, partes: d.ruta.partes.slice(0, i) });
        const clave = d.ruta.opcion + '|' + d.ruta.partes.slice(0, i).join('/');
        if (!porResultado.has(clave)) porResultado.set(clave, { opcion: nombre[0], apartado: nombre.slice(1).join(' › '), a: 0, b: 0, nombres: op.ladosPrimerNivel.map((l) => l.nombre), inversion: d.ruta.opcion === 'inversiones' });
        const g = porResultado.get(clave);
        const imp = typeof d.campos?.importe === 'number' ? d.campos.importe : typeof d.campos?.base === 'number' ? d.campos.base : 0;
        if (d.ruta.partes[i] === op.ladosPrimerNivel[0].id) g.a += imp; else g.b += imp;
      }
    }
    sumar(porOpcion, [proyectos.indexOf(p), ar ? Catalogo.AREAS.indexOf(ar) : 9, d.ruta ? d.ruta.opcion : '', nr.slice(1, 2).join('')].join('|'),
      { nombre: p.nombre, area: ar ? ar.nombre : 'Sin clasificar', opcion: nr[0] || '', apartado: nr[1] || '' }, d);
    for (const k of camposLista) {
      const v = c[k.clave];
      sumar(porLista.get(k.clave), v || '', { nombre: v ? (listas[k.lista] && listas[k.lista].get(v)) || '(borrado)' : 'Sin ' + k.etiqueta.toLowerCase() }, d);
    }
  }
  const E = EUROS;
  bloque(proyectos.length > 1 ? 'Gastos por proyecto y trimestre' : 'Gastos por trimestre',
    ['Proyecto', 'Año', 'Trimestre', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
    [...porTrimestre.values()].map((g) => [g.nombre, g.anio, g.trimestre, g.docs, g.base, g.iva, g.total, g.sinImporte]),
    [null, null, null, null, E, E, E, null]);
  bloque(proyectos.length > 1 ? 'Por proyecto, área y opción' : 'Por área, opción y apartado',
    ['Proyecto', 'Área', 'Opción', 'Apartado', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
    [...porOpcion.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, g]) => [g.nombre, g.area, g.opcion, g.apartado, g.docs, g.base, g.iva, g.total, g.sinImporte]),
    [null, null, null, null, null, E, E, E, null]);
  if (porResultado.size) {
    bloque('Resultado por apartado (Organización financiera e Inversiones)',
      ['Opción', 'Apartado', 'Ingresos / Inversión', 'Gastos / Beneficio', 'Resultado', '%'],
      [...porResultado.values()].sort((x, y) => (x.opcion + x.apartado).localeCompare(y.opcion + y.apartado)).map((g) => {
        const res = g.inversion ? g.b - g.a : g.a - g.b; // inversiones: beneficio − inversión; financiera: ingresos − gastos
        return [g.opcion, g.apartado, g.a, g.b, res, g.a ? res / g.a : null];
      }),
      [null, null, E, E, E, '0.0%']);
  }
  for (const k of camposLista) {
    bloque('Por ' + k.etiqueta.toLowerCase(), [k.etiqueta, '', '', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
      [...porLista.get(k.clave).values()].map((g) => [g.nombre, '', '', g.docs, g.base, g.iva, g.total, g.sinImporte]),
      [null, null, null, null, E, E, E, null]);
  }
  resumen.addRow([]);
  resumen.addRow(['El IVA se calcula con "Importe total" menos "Importe sin IVA" cuando están los dos.']).font = { italic: true, color: { argb: 'FF666666' } };

  const nota = libro.addWorksheet('Léeme');
  nota.getColumn(1).width = 100;
  (extra.exportado ? [
    'Copia exportada desde DocuBox el ' + new Date().toLocaleString('es-ES') + '.',
    'La hoja "Documentos" tiene todos los documentos y la hoja "Resumen" los totales.',
    'Pulsa «📄 Ver» en una fila para abrir el documento. Los documentos están en las carpetas de al lado de este Excel, ordenados por opción, apartado, año y trimestre.',
    'Cada gasto tiene su carpeta: «1 Datos del formulario.pdf» con todo lo que se rellenó, y después el documento y sus otros documentos.',
    'Estos archivos NO están cifrados: cualquiera que tenga esta carpeta puede verlos.'
  ] : [
    'Este Excel lo rellena DocuBox automáticamente cada vez que guardas un documento.',
    'La hoja "Documentos" tiene todos los documentos y la hoja "Resumen" los totales (por trimestre y por área, opción y apartado).',
    'Si lo cambias a mano, tus cambios se perderán la próxima vez que se actualice.',
    'Los importes salen de los datos que rellenas tú o que lee la app: revísalos antes de usarlos.',
    'De las tarjetas solo se guardan los 4 últimos números.',
    'Para ver un documento, pulsa «📄 Ver» en su fila: se abre en el navegador (DocuBox tiene que estar abierto, y te pide la contraseña si hace falta).',
    'El enlace «📄 Ver» funciona en el ordenador donde está DocuBox, con la app abierta (también desde la web de Proton Drive en ese ordenador). Desde el móvil u otro ordenador no se puede abrir: los documentos solo se abren con tu llave.',
    'Actualizado el ' + new Date().toLocaleString('es-ES')
  ]).forEach((t) => nota.addRow([t]));

  const destino = path.join(carpeta, NOMBRE);
  const tmp = path.join(carpeta, '~' + NOMBRE + '.tmp');
  await libro.xlsx.writeFile(tmp);
  fs.renameSync(tmp, destino); // falla si el Excel está abierto en Windows: se reintenta después
  return destino;
}

module.exports = { crearExcel, NOMBRE, nombreHoja, ENLACE };
