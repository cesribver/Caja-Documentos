// Exportar sin cifrar: carpetas y Excel que un auditor pueda seguir.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const ExcelJS = require('exceljs');

test('exportar: dos carpetas, un número por gestión y avisos de lo que falta', async () => {
  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-exp-'));
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0, puertoEnlaces: 0 });
  try {
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const subir = async (ruta, datos, texto) => (await fetch(s.origenPanel + ruta, { method: 'POST', headers: { 'X-Caja-Llave': llave, 'X-Caja-Datos': encodeURIComponent(JSON.stringify({ mime: 'application/pdf', ...datos })), 'Content-Type': 'application/octet-stream' }, body: Buffer.from('%PDF-1.4 ' + texto) })).json();
    const post = (ruta, json) => fetch(s.origenPanel + ruta, { method: 'POST', headers: { 'X-Caja-Llave': llave, 'Content-Type': 'application/json' }, body: JSON.stringify(json) });
    assert.strictEqual((await post('/api/crear', { contrasena: 'contraseña-segura' })).status, 200);
    const becas = { opcion: 'donativos', partes: ['donativos-ofrecidos', 'becas'] };
    const ana = await subir('/api/anadir', { nombre: 'justificante', tipo: 'otro', fecha: '2026-12-20', ruta: becas, campos: { proveedor: 'Ana', importe: 100 } }, 'ana');
    for (const n of ['DUE DILIGENCE', 'DESCARGO DE RESPONSABILIDAD']) await subir('/api/documento/' + ana.id + '/adjuntos', { nombre: n + '.pdf' }, n);
    await subir('/api/anadir', { nombre: 'justificante', tipo: 'otro', fecha: '2026-12-01', ruta: becas, campos: { proveedor: 'Luis', importe: 50 } }, 'luis');
    await subir('/api/anadir', { nombre: 'receta', tipo: 'otro', fecha: '2026-12-30', ruta: { opcion: 'salud', partes: ['medico'] }, campos: { proveedor: 'Farmacia: Lola / Sol.', importe: 20 } }, 'farmacia');
    await subir('/api/anadir', { nombre: 'Presupuesto diciembre', tipo: 'documentacion', fecha: '2026-12-01', ruta: { opcion: 'presupuestos', partes: ['gasolina'] }, campos: {} }, 'pres');
    await subir('/api/anadir', { nombre: 'Ticket 30/12/2026', tipo: 'ticket', fecha: '2026-12-30' }, 'suelto');
    const roto = await subir('/api/anadir', { nombre: 'roto', tipo: 'ticket', fecha: '2026-12-29' }, 'roto');
    const cajas = fs.readdirSync(carpeta, { recursive: true }).map(String);
    fs.writeFileSync(path.join(carpeta, cajas.find((f) => f.endsWith(roto.id + '.caja'))), 'dañado');

    const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-exp-destino-'));
    const r = await (await post('/api/exportar', { destino })).json();
    if (process.env.VER_EXPORTACION) fs.writeFileSync(process.env.VER_EXPORTACION, r.carpeta);
    const archivos = fs.readdirSync(r.carpeta, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(r.carpeta, f)).isFile()).map((f) => f.split(path.sep).join('/')).sort();
    assert.deepStrictEqual(archivos, [
      '0 ÍNDICE.xlsx',
      'EMPRESARIAL/Donativos/003 - Donativos ofrecidos - Becas - 2026-12-01 - Luis.pdf',
      'EMPRESARIAL/Donativos/004 - DESCARGO DE RESPONSABILIDAD.pdf',
      'EMPRESARIAL/Donativos/004 - DUE DILIGENCE.pdf',
      'EMPRESARIAL/Donativos/004 - Donativos ofrecidos - Becas - 2026-12-20 - Ana.pdf',
      'PERSONAL/Presupuestos mensuales/002 - Gasolina - 2026-12-01 - Presupuesto diciembre.pdf',
      'PERSONAL/Salud/001 - Médico - 2026-12-30 - Farmacia Lola Sol.pdf',
      'Sin clasificar/005 - 2026-12-30 - Ticket.pdf'
    ].sort());

    const libro = new ExcelJS.Workbook(); await libro.xlsx.readFile(path.join(r.carpeta, '0 ÍNDICE.xlsx'));
    assert.deepStrictEqual(libro.worksheets.map((h) => h.name), ['Léeme', 'Pendiente de revisar', 'Resumen', 'Personal', 'Empresarial', 'Sin clasificar', 'Documentación']);
    // todos los archivos están enlazados una vez, desde la fila con su número
    const enlazados = [];
    for (const h of libro.worksheets) h.eachRow((f) => f.eachCell((c) => {
      if (!c.value || !c.value.hyperlink) return;
      const a = decodeURIComponent(c.value.hyperlink); enlazados.push(a);
      assert.ok(path.basename(a).startsWith(f.getCell(1).value + ' - '), a);
    }));
    assert.deepStrictEqual(enlazados.sort(), archivos.filter((a) => !a.endsWith('.xlsx')));
    const avisos = [];
    libro.getWorksheet('Pendiente de revisar').eachRow((f, i) => { if (i > 1) avisos.push([f.getCell(1).value || '', f.getCell(4).value]); });
    assert.deepStrictEqual(avisos.slice(0, 2), [['003', 'Falta DUE DILIGENCE.'], ['003', 'Falta DESCARGO DE RESPONSABILIDAD.']]);
    assert.strictEqual(avisos.length, 3); assert.match(avisos[2][1], /dañado/);
    const leeme = {};
    libro.getWorksheet('Léeme').eachRow((f) => { if (f.getCell(2).value !== null) leeme[f.getCell(1).value] = f.getCell(2).value; });
    assert.deepStrictEqual([leeme.Periodo, leeme.Gestiones, leeme['Archivos en las carpetas'], leeme['Total de los importes']], ['Todo', 5, 7, 170]);
  } finally { await s.cerrar(); }
});
