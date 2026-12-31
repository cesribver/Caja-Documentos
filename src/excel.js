'use strict';
/*
 * Excel con la lista de gastos. Se vuelve a crear cada vez que llega o cambia
 * un documento (mientras la caja está abierta; si estaba cerrada, al abrirla).
 * Igual que la app: una hoja «Personal» y otra «Empresarial», con los documentos
 * agrupados por opción y apartado; «Sin clasificar» si hay alguno; «Documentación» (contratos,
 * escrituras…: no son gastos y no cuentan en los totales); un «Resumen» con los totales y un «Léeme».
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const Formato = require('../public/shared/caja-formato.js');
const Campos = require('../public/shared/campos.js');
const Catalogo = require('../public/shared/catalogo.js');

const NOMBRE = 'Resumen de documentos.xlsx';
const NOMBRE_EXPORTADO = '0 ÍNDICE.xlsx'; // el 0 lo deja el primero de la carpeta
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
  const base = String(nombre || 'Hoja').replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Hoja';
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

/** Orden de la app: opción del catálogo y luego cada apartado en el orden en que aparece. */
function ordenRuta(d, p) {
  if (!d.ruta || !Catalogo.OPCIONES[d.ruta.opcion]) return '9';
  const ar = Catalogo.areaDe(d.ruta.opcion);
  let nodos = Catalogo.arbol(d.ruta.opcion, p);
  const trozos = [String(Catalogo.AREAS.indexOf(ar)), String(ar.opciones.indexOf(d.ruta.opcion)).padStart(2, '0')];
  for (const id of d.ruta.partes || []) {
    const i = nodos.findIndex((n) => n.id === id);
    trozos.push(String(i < 0 ? 999 : i).padStart(3, '0'));
    nodos = i < 0 ? [] : nodos[i].hijos || [];
  }
  return trozos.join('.');
}

/**
 * enlace: texto al que se añade el id, o función (documento) -> enlace.
 * extra.exportado: Excel de una copia sin cifrar, el índice para un gestor o un auditor. Lleva
 * { info (id -> num, archivo, otros), pendientes, archivos, aUrl, partes, periodo }: cada fila tiene el número
 * de la gestión y un enlace a cada uno de sus documentos.
 */
async function crearExcel(documentos, carpeta, organizacion, enlace = ENLACE, extra = {}) {
  const org = organizacion || { proyectos: [], pagos: [], categorias: [] };
  // Columnas: las casillas del formulario general más las de las opciones con formulario propio
  // (cada documento rellena las suyas). Las de documentación van en su hoja.
  const unir = (...listas) => { const vistas = new Set(); return listas.flat().filter((c) => c && !vistas.has(c.clave) && vistas.add(c.clave)); };
  const propios = org.camposPorOpcion || {};
  const camposGenerales = org.campos && org.campos.length ? org.campos : Campos.CAMPOS;
  const campos = unir(camposGenerales, ...Object.keys(propios).filter((o) => !Catalogo.soloDocumentos(o)).map((o) => propios[o]));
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

  const todos = documentos.filter((d) => !d.danado)
    .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || (a.anadido || '').localeCompare(b.anadido || ''));
  const esDoc = (d) => d.tipo === Catalogo.TIPO_DOC;
  const orden = todos.filter((d) => !esDoc(d)); // gastos
  const documentacion = todos.filter(esDoc);
  const camposDoc = unir(Campos.CAMPOS_DOC, ...Object.keys(propios).filter((o) => Catalogo.soloDocumentos(o)).map((o) => propios[o]));
  // Ya no hay proyectos: la organización tiene uno solo (el principal) con los apartados
  const p = (org.proyectos && org.proyectos[0]) || { id: undefined, nombre: '', carpeta: '' };

  const exp = extra.exportado || null;
  // En la copia exportada, lo primero es la explicación y lo que hay que revisar
  const nota = exp ? libro.addWorksheet('Léeme') : null;
  const revisar = exp ? libro.addWorksheet('Pendiente de revisar') : null;
  const resumen = libro.addWorksheet('Resumen'); // primero, para que se vea al abrir
  const usados = new Set(['resumen', 'léeme', 'pendiente de revisar']);

  const columnas = [
    { header: 'Documento', key: 'ver', width: 11 },
    { header: 'Fecha', key: 'fecha', width: 12, style: { numFmt: 'dd/mm/yyyy' } },
    { header: 'Año', key: 'anio', width: 7 },
    { header: 'Trimestre', key: 'trimestre', width: 14 },
    { header: 'Tipo de documento', key: 'tipo', width: 12 },
    { header: 'Opción', key: 'opcion', width: 24 },
    { header: 'Apartado', key: 'apartado', width: 26 },
    { header: 'Subapartado', key: 'subapartado', width: 28 },
    ...campos.map(columnaDe),
    { header: 'Datos', key: 'estado', width: 24 },
    ...(exp ? [] : [{ header: 'Otros documentos', key: 'extra', width: 11 }]),
    { header: 'Llegó desde', key: 'origen', width: 12 },
    { header: 'Añadido el', key: 'anadido', width: 17, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
    { header: extra.exportado ? 'Archivo' : 'Archivo (cifrado)', key: 'archivo', width: 40 }
  ];
  const argb = (hex) => 'FF' + String(hex || '#2F3B36').replace('#', '').toUpperCase();
  const franja = (hoja, texto, fondo, letra, tam) => {
    const r = hoja.addRow([texto]);
    r.font = { bold: true, size: tam, color: { argb: letra } };
    for (let i = 1; i <= hoja.columns.length; i++) r.getCell(i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fondo } };
    r.height = tam > 11 ? 22 : 18;
  };
  const filaDoc = (hoja, d) => {
    const valores = Campos.limpiar(d.campos, campos);
    const nExtra = (d.adjuntos || []).length;
    const ruta = Catalogo.nombres(p, d.ruta);
    const fila = {
      // «📄 Ver» enseña el documento y sus otros documentos (pide la contraseña si hace falta).
      // Enlace normal de celda (no fórmula): Numbers, Excel y Proton Sheets lo importan como enlace pulsable.
      ver: enlaceVer(d),
      fecha: aFecha(d.fecha),
      anio: Number(d.anio),
      trimestre: TRIMESTRES[d.trimestre] || d.trimestre,
      tipo: Formato.TIPOS[d.tipo] || 'Otro',
      opcion: ruta[0] || 'Sin clasificar',
      apartado: ruta[1] || null,
      subapartado: ruta.slice(2).join(' › ') || null,
      estado: estadoDatos(d, nombres),
      extra: nExtra || null,
      origen: d.origen === 'movil' ? 'Móvil' : 'Ordenador',
      anadido: d.anadido ? horaLocal(new Date(d.anadido)) : null,
      archivo: d.archivo || [p.carpeta, d.anio, d.trimestre, d.id + '.caja'].filter(Boolean).join('/')
    };
    for (const c of campos) fila['c_' + c.clave] = valorDe(c, valores[c.clave]);
    ponerExportado(fila, d);
    const r = hoja.addRow(fila);
    enlacesAzules(r, d);
    if (d.ia && d.ia.faltan && d.ia.faltan.length && !d.revisado) r.getCell('estado').font = { color: { argb: 'FFC0392B' }, bold: true };
  };
  // Copia exportada: delante el número y, tras el subapartado, una columna por cada otro documento
  const conOtros = (cols, docs) => {
    if (!exp) return cols;
    const max = Math.max(0, ...docs.map((d) => exp.info.get(d.id).otros.length));
    const otras = Array.from({ length: max }, (_, i) => ({ header: max > 1 ? 'Otro documento ' + (i + 1) : 'Otro documento', key: 'otro' + i, width: 32 }));
    const donde = cols.findIndex((c) => c.key === 'subapartado') + 1;
    return [{ header: 'Nº', key: 'num', width: 7 }, ...cols.slice(0, donde), ...otras, ...cols.slice(donde)];
  };
  const AZUL = { color: { argb: 'FF1F5FBF' }, underline: true };
  const ponerExportado = (fila, d) => {
    if (!exp) return;
    const x = exp.info.get(d.id);
    fila.num = x.num; fila.archivo = x.archivo.split(path.sep).join('/');
    x.otros.forEach((o, i) => { fila['otro' + i] = { text: '📄 ' + o.nombre, hyperlink: exp.aUrl(o.archivo) }; });
  };
  const enlacesAzules = (r, d) => {
    if (!exp || exp.info.get(d.id).archivo) r.getCell('ver').font = AZUL;
    if (exp) { r.getCell('num').font = { bold: true }; exp.info.get(d.id).otros.forEach((o, i) => { r.getCell('otro' + i).font = AZUL; }); }
  };
  const nuevaHoja = (nombre, docs, cols = columnas) => {
    cols = conOtros(cols, docs);
    const hoja = libro.addWorksheet(nombreHoja(nombre, usados));
    hoja.columns = cols;
    cabecera(hoja);
    hoja.views = [exp ? { state: 'frozen', ySplit: 1, xSplit: 2 } : { state: 'frozen', ySplit: 1 }];
    hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    return hoja;
  };
  const enlaceVer = (d) => {
    if (exp) return exp.info.get(d.id).archivo ? { text: '📄 Ver', hyperlink: enlace(d) } : 'No se abre';
    const nExtra = (d.adjuntos || []).length;
    return { text: nExtra ? '📄 Ver (' + (nExtra + 1) + ')' : '📄 Ver', hyperlink: typeof enlace === 'function' ? enlace(d) : enlace + d.id };
  };

  // Personal y Empresarial: una franja de color por opción y otra por apartado (cuenta, inversión…)
  for (const area of Catalogo.AREAS) {
    const docs = orden.filter((d) => d.ruta && Catalogo.areaDe(d.ruta.opcion) === area)
      .map((d) => ({ d, k: ordenRuta(d, p) }))
      .sort((x, y) => x.k.localeCompare(y.k)) // estable: dentro de cada apartado, por fecha
      .map((x) => x.d);
    const hoja = nuevaHoja(area.nombre, docs);
    if (!docs.length) { hoja.addRow(['Todavía no hay documentos en ' + area.nombre + '.']).font = { italic: true, color: { argb: 'FF666666' } }; continue; }
    let opcion = null, apartado = null;
    for (const d of docs) {
      const ruta = Catalogo.nombres(p, d.ruta);
      if (d.ruta.opcion !== opcion) {
        opcion = d.ruta.opcion; apartado = null;
        franja(hoja, ruta[0], argb(Catalogo.OPCIONES[opcion].color), 'FFFFFFFF', 12);
      }
      const nuevo = d.ruta.partes && d.ruta.partes[0];
      if (nuevo && nuevo !== apartado) { apartado = nuevo; franja(hoja, ruta[1], 'FFEDEAE0', 'FF2F3B36', 11); }
      filaDoc(hoja, d);
    }
  }
  // Sin clasificar: solo si queda alguno sin colocar
  const sueltos = orden.filter((d) => !d.ruta || !Catalogo.areaDe(d.ruta.opcion));
  if (sueltos.length) { const hoja = nuevaHoja('Sin clasificar', sueltos); for (const d of sueltos) filaDoc(hoja, d); }

  // Documentación: lo que no es un gasto (contratos, escrituras…), ordenado igual, con su formulario corto
  {
    const hoja = nuevaHoja('Documentación', documentacion, [
      { header: 'Documento', key: 'ver', width: 11 },
      { header: 'Fecha', key: 'fecha', width: 12, style: { numFmt: 'dd/mm/yyyy' } },
      { header: 'Área', key: 'area', width: 13 },
      { header: 'Opción', key: 'opcion', width: 24 },
      { header: 'Apartado', key: 'apartado', width: 26 },
      { header: 'Subapartado', key: 'subapartado', width: 26 },
      ...camposDoc.map(columnaDe),
      ...(exp ? [] : [{ header: 'Otros archivos', key: 'extra', width: 11 }]),
      { header: 'Llegó desde', key: 'origen', width: 12 },
      { header: 'Añadido el', key: 'anadido', width: 17, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
      { header: extra.exportado ? 'Archivo' : 'Archivo (cifrado)', key: 'archivo', width: 40 }
    ]);
    const lista = documentacion.map((d) => ({ d, k: ordenRuta(d, p) })).sort((x, y) => x.k.localeCompare(y.k)).map((x) => x.d);
    if (!lista.length) hoja.addRow(['Todavía no hay documentación.']).font = { italic: true, color: { argb: 'FF666666' } };
    let opcion, apartado;
    for (const d of lista) {
      const ruta = Catalogo.nombres(p, d.ruta); // [opción, apartado (empresa, billetera, proyecto…), …]
      const op = d.ruta ? d.ruta.opcion : '';
      const area = d.ruta && Catalogo.areaDe(d.ruta.opcion);
      if (op !== opcion) {
        opcion = op; apartado = undefined;
        // hay «Documentación importante» en Personal y en Empresarial: la franja dice de cuál
        franja(hoja, ruta[0] ? area.nombre + ' · ' + ruta[0] : 'Sin clasificar', op ? argb(Catalogo.OPCIONES[op].color) : 'FF8A8F8C', 'FFFFFFFF', 12);
      }
      const bloque = ruta.length > 1 ? ruta[1] : null;
      if (bloque && bloque !== apartado) { apartado = bloque; franja(hoja, bloque, 'FFEDEAE0', 'FF2F3B36', 11); }
      const valores = Campos.limpiar(d.campos, camposDoc);
      const fila = {
        ver: enlaceVer(d), fecha: aFecha(d.fecha),
        area: area ? area.nombre : 'Sin clasificar', opcion: ruta[0] || 'Sin clasificar', apartado: bloque,
        subapartado: ruta.slice(2).join(' › ') || null,
        extra: (d.adjuntos || []).length || null,
        origen: d.origen === 'movil' ? 'Móvil' : 'Ordenador',
        anadido: d.anadido ? horaLocal(new Date(d.anadido)) : null,
        archivo: d.archivo || [p.carpeta, d.anio, d.trimestre, d.id + '.caja'].filter(Boolean).join('/')
      };
      for (const c of camposDoc) fila['c_' + c.clave] = valorDe(c, valores[c.clave]);
      if (!fila.c_titulo) fila.c_titulo = d.nombre || '';
      ponerExportado(fila, d);
      const r = hoja.addRow(fila);
      enlacesAzules(r, d);
      if (valores.caduca && valores.caduca < new Date().toISOString().slice(0, 10)) r.getCell('c_caduca').font = { color: { argb: 'FFC0392B' }, bold: true };
    }
  }

  // ----- Resumen: por área y opción, por apartado, resultado por empresa e inversión, por trimestre y por listas -----
  resumen.columns = [
    { key: 'a', width: 26 }, { key: 'b', width: 30 }, { key: 'c', width: 14 }, { key: 'd', width: 12 },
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
  const porApartado = new Map();
  const porResultado = new Map(); // Organización financiera e Inversiones: ingresos/gastos, inversión/beneficio
  const camposLista = campos.filter((c) => c.tipo === 'lista');
  const porLista = new Map(camposLista.map((c) => [c.clave, new Map()]));
  for (const d of orden) {
    const c = Campos.limpiar(d.campos, campos);
    sumar(porTrimestre, [d.anio, d.trimestre].join('|'), { anio: Number(d.anio), trimestre: TRIMESTRES[d.trimestre] || d.trimestre }, d);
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
    const k = ordenRuta(d, p);
    sumar(porOpcion, k.split('.').slice(0, 2).join('.'), { area: ar ? ar.nombre : 'Sin clasificar', opcion: nr[0] || '' }, d);
    if (nr.length > 1) sumar(porApartado, k, { area: ar.nombre, opcion: nr[0], apartado: nr.slice(1).join(' › ') }, d);
    for (const k of camposLista) {
      const v = c[k.clave];
      sumar(porLista.get(k.clave), v || '', { nombre: v ? (listas[k.lista] && listas[k.lista].get(v)) || '(borrado)' : 'Sin ' + k.etiqueta.toLowerCase() }, d);
    }
  }
  const E = EUROS;
  const ordenado = (m) => [...m.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([, g]) => g);
  bloque('Por área y opción',
    ['Área', 'Opción', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
    ordenado(porOpcion).map((g) => [g.area, g.opcion, g.docs, g.base, g.iva, g.total, g.sinImporte]),
    [null, null, null, E, E, E, null]);
  if (porApartado.size) {
    bloque('Por apartado',
      ['Opción', 'Apartado', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
      ordenado(porApartado).map((g) => [g.opcion, g.apartado, g.docs, g.base, g.iva, g.total, g.sinImporte]),
      [null, null, null, E, E, E, null]);
  }
  if (porResultado.size) {
    bloque('Resultado por cuenta e inversión',
      ['Opción', 'Cuenta / inversión', 'Ingresos / Inversión', 'Gastos / Beneficio', 'Resultado', '%'],
      [...porResultado.values()].sort((x, y) => (x.opcion + x.apartado).localeCompare(y.opcion + y.apartado)).map((g) => {
        const res = g.inversion ? g.b - g.a : g.a - g.b; // inversiones: beneficio − inversión; financiera: ingresos − gastos
        return [g.opcion, g.apartado, g.a, g.b, res, g.a ? res / g.a : null];
      }),
      [null, null, E, E, E, '0.0%']);
  }
  bloque('Por trimestre',
    ['Año', 'Trimestre', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
    ordenado(porTrimestre).map((g) => [g.anio, g.trimestre, g.docs, g.base, g.iva, g.total, g.sinImporte]),
    [null, null, null, E, E, E, null]);
  for (const k of camposLista) {
    bloque('Por ' + k.etiqueta.toLowerCase(), [k.etiqueta, '', 'Documentos', 'Sin IVA', 'IVA', 'Total', 'Sin importe'],
      [...porLista.get(k.clave).values()].map((g) => [g.nombre, '', g.docs, g.base, g.iva, g.total, g.sinImporte]),
      [null, null, null, E, E, E, null]);
  }
  resumen.addRow([]);
  resumen.addRow(['El IVA se calcula con "Importe total" menos "Importe sin IVA" cuando están los dos.']).font = { italic: true, color: { argb: 'FF666666' } };

  if (exp) {
    // ----- Léeme: qué hay en esta copia y cómo encontrar un documento -----
    const totalGastos = redondear([...porOpcion.values()].reduce((t, g) => t + g.total, 0));
    const [anioP, trimP] = String(exp.periodo || '').split('-');
    nota.columns = [{ width: 30 }, { width: 95 }];
    const titulo = (t, tam = 13) => { const r = nota.addRow([t]); r.font = { bold: true, size: tam }; return r; };
    const dato = (a, b, fmt) => {
      const r = nota.addRow([a, b]);
      r.getCell(1).font = { bold: true }; r.getCell(1).alignment = { vertical: 'top' };
      r.getCell(2).alignment = { horizontal: 'left', vertical: 'top', wrapText: true };
      if (fmt) r.getCell(2).numFmt = fmt;
      return r;
    };
    titulo('Documentos exportados desde DocuBox', 16);
    nota.addRow([]);
    titulo('Qué hay en esta copia');
    dato('Exportado el', new Date().toLocaleString('es-ES'));
    dato('Periodo', !anioP ? 'Todo' : trimP ? anioP + ' · trimestre ' + (TRIMESTRES[trimP] || trimP) : 'Año ' + anioP + ' completo');
    dato('Partes', exp.partes.join(', '));
    dato('Gestiones', documentos.length);
    dato('Archivos en las carpetas', exp.archivos);
    dato('Suma de los importes', totalGastos, EUROS);
    dato('', 'Suma ingresos y gastos juntos. Por separado están en la hoja «Resumen».').getCell(2).font = { italic: true, color: { argb: 'FF666666' } };
    const pend = dato('Pendiente de revisar', exp.pendientes.length ? exp.pendientes.length + (exp.pendientes.length === 1 ? ' aviso' : ' avisos') + ': mira la hoja «Pendiente de revisar».' : 'Nada');
    if (exp.pendientes.length) pend.getCell(2).font = { bold: true, color: { argb: 'FFC0392B' } };
    nota.addRow([]);
    titulo('Cómo encontrar un documento');
    dato('Desde este Excel', 'Busca la gestión en su hoja y pulsa «📄 Ver». Si tiene más documentos, cada uno tiene su enlace en la misma fila.');
    dato('Desde las carpetas', 'Entra en PERSONAL o EMPRESARIAL y luego en su apartado. El nombre de cada archivo empieza por el número de la gestión: es el mismo de la columna «Nº» de este Excel.');
    dato('Varios documentos', 'Todos los documentos de una gestión empiezan por el mismo número.');
    nota.addRow([]);
    titulo('Qué hay en cada hoja');
    dato('Pendiente de revisar', 'Documentos obligatorios que faltan y archivos que no se han podido abrir.');
    dato('Resumen', 'Totales por apartado, cuenta, inversión y trimestre.');
    dato('Personal y Empresarial', 'Las gestiones con importe: una fila cada una, con todos los datos que se rellenaron.');
    if (sueltos.length) dato('Sin clasificar', 'Gestiones que todavía no se han colocado en ningún apartado.');
    dato('Documentación', 'Contratos, escrituras, presupuestos y otros documentos que no son un gasto. No cuentan en los totales.');
    nota.addRow([]);
    dato('Importante', 'Los números valen solo para esta copia: en otra exportación pueden cambiar. Los enlaces funcionan mientras este Excel esté junto a sus carpetas. Estos archivos no están cifrados: cualquiera que tenga la carpeta puede verlos.');

    revisar.columns = [{ header: 'Nº', width: 7 }, { header: 'Dónde está', width: 55 }, { header: 'Gestión', width: 40 }, { header: 'Qué hay que revisar', width: 70 }];
    cabecera(revisar);
    revisar.views = [{ state: 'frozen', ySplit: 1 }];
    for (const x of exp.pendientes) revisar.addRow([x.num, x.donde, x.documento, x.que]).alignment = { vertical: 'top', wrapText: true };
    if (!exp.pendientes.length) revisar.addRow(['', 'Nada pendiente: están todos los documentos obligatorios y se han abierto todos los archivos.']);
  } else {
    const leeme = libro.addWorksheet('Léeme');
    leeme.getColumn(1).width = 100;
    [
    'Este Excel lo rellena DocuBox automáticamente cada vez que guardas un documento.',
    'Está ordenado como la app: la hoja "Personal" y la hoja "Empresarial", con una franja de color por cada opción y otra por cada apartado (cuenta, inversión…).',
    'Si algún documento aún no tiene opción, sale en la hoja "Sin clasificar".',
    'La hoja "Documentación" tiene lo que no es un gasto: Documentación importante, Presupuestos mensuales, Organización empresarial, Proyectos y Asesorías, con su fecha de caducidad (en rojo si ya caducó). No cuenta en los totales.',
    'La hoja "Resumen" tiene los totales: por opción, por apartado, el resultado de cada cuenta e inversión, por trimestre y por método de pago.',
    'Si lo cambias a mano, tus cambios se perderán la próxima vez que se actualice.',
    'Los importes salen de los datos que rellenas tú o que lee la app: revísalos antes de usarlos.',
    'De las tarjetas solo se guardan los 4 últimos números.',
    'Para ver un documento, pulsa «📄 Ver» en su fila: se abre directamente (DocuBox tiene que estar abierto, y te pide la contraseña si hace falta).',
    'El enlace «📄 Ver» funciona en el ordenador donde está DocuBox, con la app abierta (también desde la web de Proton Drive en ese ordenador). Desde el móvil u otro ordenador no se puede abrir: los documentos solo se abren con tu llave.',
    'Actualizado el ' + new Date().toLocaleString('es-ES')
    ].forEach((t) => leeme.addRow([t]));
  }

  const destino = path.join(carpeta, exp ? NOMBRE_EXPORTADO : NOMBRE);
  const tmp = path.join(carpeta, '~' + NOMBRE + '.tmp');
  await libro.xlsx.writeFile(tmp);
  fs.renameSync(tmp, destino); // falla si el Excel está abierto en Windows: se reintenta después
  return destino;
}

module.exports = { crearExcel, ordenRuta, NOMBRE, NOMBRE_EXPORTADO, nombreHoja, ENLACE };
