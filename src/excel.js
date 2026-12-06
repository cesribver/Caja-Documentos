'use strict';
/*
 * Excel con la lista de documentos. Se vuelve a crear cada vez que llega o
 * cambia un documento (mientras la caja está abierta; si estaba cerrada, al abrirla).
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const Formato = require('../public/shared/caja-formato.js');

const NOMBRE = 'Resumen de documentos.xlsx';
const EUROS = '#,##0.00 "€"';
const TRIMESTRES = { T1: '1.º (ene-mar)', T2: '2.º (abr-jun)', T3: '3.º (jul-sep)', T4: '4.º (oct-dic)' };

function aFecha(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
}

// Excel no guarda zona horaria: escribimos la hora tal como se ve en este ordenador.
function horaLocal(d) { return new Date(d.getTime() - d.getTimezoneOffset() * 60000); }

const c = (d) => d.campos || {};
const numeroOVacio = (n) => (typeof n === 'number' && Number.isFinite(n) ? n : null);
function datosDe(d) {
  if (d.leyendo) return 'Leyendo con IA…';
  if (d.revisado) return 'Revisado a mano';
  if (d.ia && d.ia.estado === 'leido' && d.ia.faltan && d.ia.faltan.length) return 'Falta: ' + d.ia.faltan.join(', ');
  if (d.ia && d.ia.estado === 'leido') return d.ia.quien === 'rapida' ? 'Lectura rápida' : 'Leído con IA';
  if (d.ia && d.ia.estado === 'error') return 'IA: no se pudo leer';
  return d.campos ? 'Escrito a mano' : 'Sin rellenar';
}

function cabecera(hoja) {
  const fila = hoja.getRow(1);
  fila.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  fila.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F7A4D' } };
  fila.height = 22;
  hoja.views = [{ state: 'frozen', ySplit: 1 }];
}

async function crearExcel(documentos, carpeta) {
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Caja Documentos';
  libro.created = new Date();

  const hoja = libro.addWorksheet('Documentos');
  hoja.columns = [
    { header: 'Fecha', key: 'fecha', width: 12, style: { numFmt: 'dd/mm/yyyy' } },
    { header: 'Año', key: 'anio', width: 7 },
    { header: 'Trimestre', key: 'trimestre', width: 14 },
    { header: 'Tipo', key: 'tipo', width: 18 },
    { header: 'Proveedor o cliente', key: 'proveedor', width: 30 },
    { header: 'NIF', key: 'nif', width: 13 },
    { header: 'Nº factura', key: 'numero', width: 14 },
    { header: 'Base imponible', key: 'base', width: 15, style: { numFmt: EUROS } },
    { header: 'IVA', key: 'iva', width: 12, style: { numFmt: EUROS } },
    { header: 'Total', key: 'total', width: 13, style: { numFmt: EUROS } },
    { header: 'Datos', key: 'datosDe', width: 22 },
    { header: 'Nombre', key: 'nombre', width: 30 },
    { header: 'Páginas', key: 'paginas', width: 9 },
    { header: 'Llegó desde', key: 'origen', width: 13 },
    { header: 'Añadido el', key: 'anadido', width: 18, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
    { header: 'Archivo (cifrado)', key: 'archivo', width: 40 }
  ];
  const orden = documentos.filter((d) => !d.danado)
    .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || (a.anadido || '').localeCompare(b.anadido || ''));
  for (const d of orden) {
    hoja.addRow({
      fecha: aFecha(d.fecha),
      anio: Number(d.anio),
      trimestre: TRIMESTRES[d.trimestre] || d.trimestre,
      tipo: Formato.TIPOS[d.tipo] || d.tipo,
      proveedor: c(d).proveedor || '',
      nif: c(d).nif || '',
      numero: c(d).numero || '',
      base: numeroOVacio(c(d).base),
      iva: numeroOVacio(c(d).iva),
      total: numeroOVacio(c(d).total),
      datosDe: datosDe(d),
      nombre: d.nombre,
      paginas: d.paginas || null,
      origen: d.origen === 'movil' ? 'Móvil' : 'Ordenador',
      anadido: d.anadido ? horaLocal(new Date(d.anadido)) : null,
      archivo: [d.anio, d.trimestre, d.id + '.caja'].join('/')
    });
  }
  cabecera(hoja);
  hoja.autoFilter = { from: 'A1', to: 'P1' };

  // Resumen: cuántos documentos de cada tipo hay por trimestre.
  const resumen = libro.addWorksheet('Resumen');
  const tipos = Object.keys(Formato.TIPOS);
  resumen.columns = [
    { header: 'Año', key: 'anio', width: 7 },
    { header: 'Trimestre', key: 'trimestre', width: 14 },
    ...tipos.map((t) => ({ header: Formato.TIPOS[t], key: t, width: 17 })),
    { header: 'Total', key: 'total', width: 9 },
    { header: 'Base recibidas', key: 'baseRec', width: 15, style: { numFmt: EUROS } },
    { header: 'IVA soportado', key: 'ivaRec', width: 15, style: { numFmt: EUROS } },
    { header: 'Base emitidas', key: 'baseEmi', width: 15, style: { numFmt: EUROS } },
    { header: 'IVA repercutido', key: 'ivaEmi', width: 15, style: { numFmt: EUROS } }
  ];
  const grupos = new Map();
  for (const d of orden) {
    const k = d.anio + ' ' + d.trimestre;
    if (!grupos.has(k)) grupos.set(k, { anio: Number(d.anio), trimestre: TRIMESTRES[d.trimestre] || d.trimestre, total: 0, baseRec: 0, ivaRec: 0, baseEmi: 0, ivaEmi: 0, ...Object.fromEntries(tipos.map((t) => [t, 0])) });
    const g = grupos.get(k);
    g[d.tipo] = (g[d.tipo] || 0) + 1;
    g.total += 1;
    const suma = (k, v) => { if (typeof v === 'number') g[k] = Math.round((g[k] + v) * 100) / 100; };
    if (d.tipo === 'factura-recibida' || d.tipo === 'ticket') { suma('baseRec', c(d).base); suma('ivaRec', c(d).iva); }
    if (d.tipo === 'factura-emitida') { suma('baseEmi', c(d).base); suma('ivaEmi', c(d).iva); }
  }
  for (const g of grupos.values()) resumen.addRow(g);
  cabecera(resumen);
  resumen.getColumn('total').font = { bold: true };

  const nota = libro.addWorksheet('Léeme');
  nota.getColumn(1).width = 100;
  [
    'Este Excel lo rellena Caja Documentos automáticamente cada vez que guardas un documento.',
    'Si lo cambias a mano, tus cambios se perderán la próxima vez que se actualice.',
    'Los importes salen de los datos que rellenas tú o que lee la IA: revísalos antes de usarlos.',
    'Para ver un documento, ábrelo desde el programa Caja Documentos: los archivos .caja están cerrados con candado.',
    'Actualizado el ' + new Date().toLocaleString('es-ES')
  ].forEach((t) => nota.addRow([t]));

  const destino = path.join(carpeta, NOMBRE);
  const tmp = path.join(carpeta, '~' + NOMBRE + '.tmp');
  await libro.xlsx.writeFile(tmp);
  fs.renameSync(tmp, destino); // falla si el Excel está abierto en Windows: se reintenta después
  return destino;
}

module.exports = { crearExcel, NOMBRE };
