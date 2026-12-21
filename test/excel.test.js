'use strict';
// El Excel está ordenado como la app: Personal, Empresarial (por opción y apartado) y Sin clasificar.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');
const { crearExcel } = require('../src/excel.js');

test('Excel: hojas Personal y Empresarial agrupadas por opción y apartado', async () => {
  const lados = [{ id: 'ingresos', nombre: 'Ingresos', fijo: true, hijos: [] }, { id: 'gastos', nombre: 'Gastos', fijo: true, hijos: [] }];
  const org = { proyectos: [{ id: 'p', nombre: 'Principal', carpeta: '', arboles: {
    'org-financiera': [{ id: 'b', nombre: 'Sabadell', datos: { banco: 'Sabadell', numero: '1111' }, hijos: JSON.parse(JSON.stringify(lados)) }, { id: 'a', nombre: 'BBVA', datos: { banco: 'BBVA', numero: 'ES12 0000 4455' }, hijos: JSON.parse(JSON.stringify(lados)) }],
    'org-empresarial': [{ id: 'e', nombre: 'Casa Lola', tipo: 'sl', datos: { nombre: 'Casa Lola' }, hijos: [] }]
  } }], pagos: [], categorias: [] };
  const doc = (id, fecha, ruta, importe) => ({ id, fecha, anio: fecha.slice(0, 4), trimestre: 'T1', tipo: 'factura', ruta, campos: { proveedor: id, importe }, anadido: fecha + 'T10:00:00Z' });
  const docs = [
    doc('Venta Lola', '2026-01-05', { opcion: 'org-financiera', partes: ['a', 'ingresos'] }, 1000),
    doc('Harina', '2026-01-02', { opcion: 'org-financiera', partes: ['b', 'gastos'] }, 200),
    doc('Luz Lola', '2026-01-03', { opcion: 'org-financiera', partes: ['a', 'gastos'] }, 300),
    doc('Dentista', '2026-02-01', { opcion: 'salud', partes: ['medico'] }, 60),
    doc('Suelto', '2026-02-02', null, 10),
    Object.assign(doc('Escritura', '2026-01-10', { opcion: 'org-empresarial', partes: ['e'] }, 5000), { tipo: 'documentacion', campos: { titulo: 'Escritura Casa Lola', caduca: '2020-01-01', importe: 5000 } }),
    Object.assign(doc('Póliza', '2026-01-11', { opcion: 'doc-personal', partes: ['antecedentes'] }, null), { tipo: 'documentacion', campos: { titulo: 'Antecedentes penales' } })
  ];
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'excel-'));
  const ruta = await crearExcel(docs, carpeta, org, 'http://127.0.0.1:1/ver/');
  const libro = new ExcelJS.Workbook(); await libro.xlsx.readFile(ruta);
  assert.deepStrictEqual(libro.worksheets.map((h) => h.name), ['Resumen', 'Personal', 'Empresarial', 'Sin clasificar', 'Documentación', 'Léeme']);
  const filas = (nombre) => { const v = []; libro.getWorksheet(nombre).eachRow((f, n) => { if (n > 1) v.push(f.getCell(9).value || f.getCell(1).value); }); return v; };
  // Franja de la opción, franja de cada cuenta (en el orden de la app, con sus 4 últimos dígitos) y sus documentos
  assert.deepStrictEqual(filas('Empresarial'), ['Organización financiera', 'Sabadell · •••• 1111', 'Harina', 'BBVA · •••• 4455', 'Venta Lola', 'Luz Lola']);
  assert.deepStrictEqual(filas('Personal'), ['Salud', 'Médico', 'Dentista']);
  assert.deepStrictEqual(filas('Sin clasificar'), ['Suelto']);
  const cab = libro.getWorksheet('Empresarial').getRow(1).values.slice(1, 9);
  assert.deepStrictEqual(cab, ['Documento', 'Fecha', 'Año', 'Trimestre', 'Tipo de documento', 'Opción', 'Apartado', 'Subapartado']);
  let venta = null; libro.getWorksheet('Empresarial').eachRow((f) => { if (f.getCell(9).value === 'Venta Lola') venta = f.values; });
  assert.deepStrictEqual([venta[6], venta[7], venta[8]], ['Organización financiera', 'BBVA · •••• 4455', 'Ingresos']);
  assert.strictEqual(venta[1].hyperlink, 'http://127.0.0.1:1/ver/Venta Lola', 'el enlace «📄 Ver» sigue igual');
  // Resumen sin «proyecto» y con el resultado de cada cuenta; el nº de cuenta entero no sale nunca
  const texto = []; libro.getWorksheet('Resumen').eachRow((f) => texto.push(f.values.slice(1).join('|')));
  assert.ok(!texto.join('\n').toLowerCase().includes('proyecto'), texto.join('\n'));
  assert.ok(texto.includes('Organización financiera|BBVA · •••• 4455|1000|300|700|0.7'), texto.join('\n'));
  assert.ok(texto.some((t) => t.startsWith('Empresarial|Organización financiera|3|')), texto.join('\n'));
  // Documentación: hoja aparte, ordenada como la app, fuera de los totales
  const docRows = []; libro.getWorksheet('Documentación').eachRow((f, n) => { if (n > 1) docRows.push(f.getCell(7).value || f.getCell(1).value); });
  assert.deepStrictEqual(docRows, ['Personal · Documentación importante', 'Antecedentes', 'Antecedentes penales', 'Empresarial · Organización empresarial', 'Casa Lola (SL)', 'Escritura Casa Lola']);
  assert.deepStrictEqual(libro.getWorksheet('Documentación').getRow(1).values.slice(1, 10), ['Documento', 'Fecha', 'Área', 'Opción', 'Apartado', 'Subapartado', 'Nombre del documento', 'Caduca el', 'Notas']);
  const todo = []; libro.eachSheet((h) => h.eachRow((f) => todo.push(JSON.stringify(f.values))));
  assert.ok(!todo.join('').includes('ES12'), 'el nº de cuenta entero no sale en el Excel');
  assert.ok(!texto.join('\n').includes('5000'), 'la Documentación no suma');
});

test('Excel: sin documentos, Personal y Empresarial salen vacías y no hay Sin clasificar', async () => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'excel-'));
  const libro = new ExcelJS.Workbook(); await libro.xlsx.readFile(await crearExcel([], carpeta, null));
  assert.deepStrictEqual(libro.worksheets.map((h) => h.name), ['Resumen', 'Personal', 'Empresarial', 'Documentación', 'Léeme']);
});
