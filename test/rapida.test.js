'use strict';
// Lectura rápida (con el lector de texto simulado) y aviso de los datos que faltan.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const OCR = require('../src/ocr');

let chromium;
try { ({ chromium } = require('playwright')); } catch { /* sin navegador */ }

test('agrupar trozos en líneas', () => {
  const texto = OCR.agruparLineas([
    { t: '12,50 €', x: 0.8, y: 0.50, h: 0.03 }, { t: 'TOTAL', x: 0.1, y: 0.505, h: 0.03 },
    { t: 'FERRETERÍA', x: 0.3, y: 0.05, h: 0.04 }
  ]);
  assert.strictEqual(texto, 'FERRETERÍA\nTOTAL   12,50 €');
});

test('lectura rápida: rellena lo que encuentra y avisa de lo que falta', { skip: !chromium }, async () => {
  // Ticket sin NIF ni desglose de IVA
  process.env.CAJA_OCR_FALSO = 'BAR EL RINCÓN\nFecha 20/11/2026\nCAFÉ   1,40\nTOSTADA   2,10\nTOTAL   3,50 €\nGRACIAS POR SU VISITA';
  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-rapida-'));
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0 });
  const navegador = await chromium.launch();
  try {
    const pc = await navegador.newPage({ viewport: { width: 1200, height: 900 } });
    const errores = [];
    pc.on('pageerror', (e) => errores.push(e.message));
    await pc.goto(s.direccionPanel);
    await pc.fill('#crear-1', 'contraseña-segura');
    await pc.fill('#crear-2', 'contraseña-segura');
    await pc.click('text=Crear mi caja');
    await pc.check('#rescate-ok');
    await pc.click('#rescate-continuar');
    await pc.waitForSelector('#dialogo-ajustes[open]');
    await pc.click('.opcion[data-opcion="rapida"]');
    await pc.click('#probar-ia');
    await pc.waitForSelector('#probar-ok:not([hidden])');
    await pc.screenshot({ path: path.join(__dirname, '..', '.tmp', 'asistente-rapida.png') }).catch(() => {});
    await pc.click('#ajustes-guardar');
    await pc.waitForSelector('#dialogo-ajustes', { state: 'hidden' });

    // Una foto desde el ordenador
    const foto = fs.readFileSync(path.join(__dirname, 'fixtures', 'ticket.png'));
    await pc.setInputFiles('#selector-archivos', { name: 'ticket.png', mimeType: 'image/png', buffer: foto });
    await pc.click('#anadir-guardar');
    await pc.selectOption('#filtro-anio', '');
    await pc.waitForFunction(() => /Falta:/.test(document.getElementById('lista').textContent), null, { timeout: 10000 });
    const texto = await pc.textContent('#lista');
    assert.match(texto, /BAR EL RINC/);
    assert.match(texto, /3,50/);
    assert.match(texto, /Falta: NIF, base, IVA/);
    assert.match(texto, /20\/11\/2026/);

    // En Datos, lo que falta sale en rojo; al rellenarlo y guardar, el aviso desaparece
    await pc.click('.doc button:has-text("Datos")');
    await pc.waitForSelector('#dialogo-datos[open]');
    assert.match(await pc.textContent('#datos-ia-error'), /No se ha podido leer: NIF, base, IVA/);
    assert.deepStrictEqual(await pc.$$eval('#form-datos input.falta', (l) => l.map((i) => i.id)), ['d-nif', 'd-base', 'd-iva']);
    await pc.screenshot({ path: path.join(__dirname, '..', '.tmp', 'faltan.png') }).catch(() => {});
    await pc.fill('#d-nif', 'B11223344');
    await pc.fill('#d-base', '3,18');
    await pc.fill('#d-iva', '0,32');
    await pc.click('#datos-guardar');
    await pc.waitForFunction(() => !/Falta:/.test(document.getElementById('lista').textContent));
    assert.match(await pc.textContent('#lista'), /B11223344/);
    assert.deepStrictEqual(errores, []);
  } finally {
    delete process.env.CAJA_OCR_FALSO;
    await navegador.close();
    await s.cerrar();
  }
});
