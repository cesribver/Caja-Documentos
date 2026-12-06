'use strict';
// Prueba completa: crear caja, conectar el móvil por QR, hacer foto, guardar cifrado y abrirlo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearServidores } = require('../src/server');
const Formato = require('../public/shared/caja-formato.js');

let chromium;
try { ({ chromium } = require('playwright')); } catch { /* sin navegador: se salta */ }

function buscarCajas(dir) {
  return fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.caja')).map((f) => path.join(dir, String(f)));
}

test('formato: cifra y descifra', () => {
  const nacl = require('tweetnacl');
  const par = nacl.box.keyPair();
  const caja = Formato.crearCaja({ nombre: 'x', tipo: 'ticket' }, new Uint8Array([1, 2, 3]), par.publicKey);
  assert.deepStrictEqual(Formato.leerDatos(caja, par.secretKey), { nombre: 'x', tipo: 'ticket' });
  assert.deepStrictEqual(Array.from(Formato.leerContenido(caja, par.secretKey)), [1, 2, 3]);
  assert.throws(() => Formato.leerDatos(caja, nacl.box.keyPair().secretKey));
  assert.strictEqual(Formato.carpetaDe('2026-12-06'), '2026/T4');
  assert.strictEqual(Formato.carpetaDe('2026-01-31'), '2026/T1');
});

test('flujo completo en el navegador', { skip: !chromium }, async () => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-'));
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0 });
  const navegador = await chromium.launch();
  try {
    // ---- Ordenador: crear la caja ----
    const pc = await navegador.newPage();
    const errores = [];
    pc.on('pageerror', (e) => errores.push(e.message));
    await pc.goto(s.direccionPanel);
    await pc.fill('#crear-1', 'contraseña-segura');
    await pc.fill('#crear-2', 'contraseña-segura');
    await pc.click('text=Crear mi caja');
    const rescate = (await pc.textContent('#codigo-rescate')).trim();
    assert.match(rescate, /^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);
    await pc.check('#rescate-ok');
    await pc.click('#rescate-continuar');
    await pc.waitForSelector('#pantalla-principal:not([hidden])');
    // Asistente de primera vez: a mano
    await pc.waitForSelector('#dialogo-ajustes[open]');
    assert.ok(await pc.isDisabled('#ajustes-guardar'));
    await pc.click('.opcion[data-opcion="manual"]');
    await pc.click('#ajustes-guardar');
    await pc.waitForSelector('#dialogo-ajustes', { state: 'hidden' });

    // ---- Ordenador: mostrar QR ----
    await pc.click('#boton-movil');
    await pc.waitForFunction(() => document.getElementById('qr').dataset.direccion);
    const direccion = await pc.$eval('#qr', (i) => i.dataset.direccion);
    assert.match(direccion, /^http:\/\/[\d.]+:\d+\/m\/#e=.+&k=.+$/);

    // ---- Móvil: escanear (abrir la dirección del QR) desde la wifi (contexto NO seguro) ----
    const movilCtx = await navegador.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Mobile Safari/537.36'
    });
    const movil = await movilCtx.newPage();
    movil.on('pageerror', (e) => errores.push('móvil: ' + e.message));
    await movil.goto(direccion);
    await movil.waitForSelector('#vista-inicio:not([hidden])');
    assert.ok(await movil.isVisible('#recien-conectado'));
    // Guía del icono (Android) y la conexión guardada en la dirección
    assert.ok(await movil.isVisible('#guia-icono'));
    assert.ok(await movil.isVisible('#pasos-android'));
    assert.ok(await movil.isHidden('#pasos-iphone'));
    const direccionIcono = movil.url();
    assert.match(direccionIcono, /#c=[^~]+~.+/);
    // Como un icono de iPhone: otra "app" sin datos guardados, solo con la dirección
    const icono = await (await navegador.newContext({ viewport: { width: 390, height: 844 }, isMobile: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' })).newPage();
    await icono.goto(direccionIcono);
    await icono.waitForSelector('#vista-inicio:not([hidden])');
    assert.ok(await icono.isVisible('#pasos-iphone'));
    await icono.click('#guia-hecho');
    assert.ok(await icono.isHidden('#guia-icono'));
    await icono.context().close();
    // El QR es de un solo uso
    const r = await fetch(new URL('/api/emparejar', direccion), { method: 'POST', body: JSON.stringify({ codigo: new URLSearchParams(new URL(direccion).hash.slice(1)).get('e') }) });
    assert.strictEqual(r.status, 403);
    await pc.waitForSelector('#movil-conectado:not([hidden])', { timeout: 8000 });
    await pc.click('#cerrar-dialogo-movil');

    // ---- Móvil: hacer foto (2 páginas), elegir tipo, guardar ----
    const foto = await movil.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 800; c.height = 1100;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 800, 1100);
      x.fillStyle = '#000'; x.font = '60px sans-serif'; x.fillText('FACTURA 123', 80, 200);
      const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg'));
      return Array.from(new Uint8Array(await b.arrayBuffer()));
    });
    const archivoFoto = { name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(foto) };
    await movil.setInputFiles('#entrada-camara', archivoFoto);
    await movil.waitForSelector('#vista-revisar:not([hidden])');
    await movil.click('#otra-pagina');
    await movil.setInputFiles('#entrada-camara', archivoFoto);
    await movil.waitForFunction(() => document.querySelectorAll('#paginas figure').length === 2);
    assert.ok(await movil.isDisabled('#guardar'));
    await movil.click('.tipo:has-text("Factura recibida")');
    await movil.fill('#fecha', '2026-05-14');
    // Modo manual: rellenar datos en el móvil
    assert.ok(await movil.isHidden('#aviso-ia'));
    await movil.click('#campos summary');
    await movil.fill('#c-proveedor', 'Ferretería López');
    await movil.fill('#c-nif', 'b-12345678');
    await movil.fill('#c-base', '100');
    await movil.fill('#c-iva', '21');
    await movil.fill('#c-total', '121,00');
    await movil.click('#guardar');
    await movil.waitForSelector('.envios li.guardado', { timeout: 10000 });
    assert.match(await movil.textContent('.envios li'), /Guardado en tu ordenador/);

    // ---- En disco: cifrado y en su trimestre ----
    const cajas = buscarCajas(carpeta);
    assert.strictEqual(cajas.length, 1);
    assert.ok(cajas[0].includes(path.join('2026', 'T2')));
    const bytes = fs.readFileSync(cajas[0]);
    assert.ok(!bytes.includes('%PDF') && !bytes.includes('Factura'), 'el archivo no debe verse sin cifrar');

    // ---- Ordenador: aparece en la lista y se puede ver ----
    await pc.selectOption('#filtro-anio', '2026');
    await pc.waitForSelector('.doc', { timeout: 8000 });
    assert.match(await pc.textContent('.trimestre h2'), /2\.º trimestre/);
    assert.match(await pc.textContent('.doc'), /Ferretería López/);
    assert.match(await pc.textContent('.doc'), /121,00/);
    assert.match(await pc.textContent('.doc'), /B12345678/);
    const id = path.basename(cajas[0], '.caja');
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const doc = await fetch(`${s.origenPanel}/api/documento/${id}?llave=${llave}`);
    assert.strictEqual(doc.headers.get('content-type'), 'application/pdf');
    const pdf = Buffer.from(await doc.arrayBuffer());
    assert.ok(pdf.subarray(0, 5).toString() === '%PDF-' && pdf.includes('/Count 2'));

    // ---- Sin la llave del panel no se entra ----
    assert.strictEqual((await fetch(`${s.origenPanel}/api/documentos`)).status, 403);
    // ---- El buzón del móvil no entrega documentos ----
    const base = new URL(direccion).origin;
    assert.strictEqual((await fetch(`${base}/api/documentos`)).status, 404);
    assert.strictEqual((await fetch(`${base}/api/subir`, { method: 'POST', body: 'x' })).status, 401);

    // ---- Cerrar, contraseña mala, rescate ----
    await pc.click('#boton-cerrar');
    await pc.waitForSelector('#pantalla-cerrada:not([hidden])');
    await pc.fill('#abrir-contrasena', 'mala-contraseña');
    await pc.click('#form-abrir button[type=submit]');
    await pc.waitForFunction(() => document.getElementById('abrir-error').textContent.length > 0);

    // Mientras está cerrada, el móvil puede seguir enviando
    await movil.setInputFiles('#entrada-camara', archivoFoto);
    await movil.click('.tipo:has-text("Ticket")');
    await movil.click('#guardar');
    await movil.waitForFunction(() => document.querySelectorAll('.envios li.guardado').length === 2, null, { timeout: 10000 });

    await pc.click('#ir-rescatar');
    await pc.fill('#rescatar-codigo', rescate.toLowerCase().replace(/-/g, ' '));
    await pc.fill('#rescatar-1', 'otra-contraseña');
    await pc.fill('#rescatar-2', 'otra-contraseña');
    await pc.click('#form-rescatar button[type=submit]');
    await pc.waitForSelector('#pantalla-principal:not([hidden])');
    await pc.waitForFunction(() => document.querySelectorAll('.doc').length === 2);

    // ---- Añadir desde el ordenador ----
    await pc.setInputFiles('#selector-archivos', { name: 'luz-noviembre.pdf', mimeType: 'application/pdf', buffer: pdf });
    await pc.click('#anadir-tipos .tipo-boton:has-text("Factura emitida")');
    await pc.click('#anadir-guardar');
    await pc.waitForFunction(() => document.querySelectorAll('.doc').length === 3);
    assert.match(await pc.textContent('#lista'), /luz-noviembre/);

    // ---- Rellenar datos en el ordenador y cambiar la fecha a otro trimestre ----
    await pc.click('.doc:has-text("luz-noviembre") button:has-text("Datos")');
    await pc.waitForSelector('#dialogo-datos[open]');
    await pc.fill('#d-proveedor', 'Eléctrica del Sur');
    await pc.fill('#d-total', '55,40');
    await pc.fill('#d-base', '45,79');
    await pc.fill('#d-iva', '9,61');
    await pc.fill('#d-fecha', '2026-08-03');
    await pc.click('#datos-guardar');
    await pc.waitForFunction(() => /3\.er trimestre/.test(document.getElementById('lista').textContent));
    assert.match(await pc.textContent('#lista'), /Eléctrica del Sur/);

    // ---- Excel actualizado con los 3 documentos ----
    const ExcelJS = require('exceljs');
    const rutaExcel = path.join(carpeta, 'Resumen de documentos.xlsx');
    let filas = 0;
    for (let i = 0; i < 40 && filas !== 4; i++) {
      await new Promise((ok) => setTimeout(ok, 250));
      if (!fs.existsSync(rutaExcel)) continue;
      const libro = new ExcelJS.Workbook();
      await libro.xlsx.readFile(rutaExcel).catch(() => {});
      filas = libro.getWorksheet('Documentos') ? libro.getWorksheet('Documentos').rowCount : 0;
    }
    assert.strictEqual(filas, 4, 'cabecera + 3 documentos');
    await new Promise((ok) => setTimeout(ok, 1500));
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.readFile(rutaExcel);
    const hojaDocs = libro.getWorksheet('Documentos');
    const proveedores = [];
    hojaDocs.eachRow((fila, n) => { if (n > 1) proveedores.push([fila.getCell(5).value, fila.getCell(10).value]); });
    assert.deepStrictEqual(proveedores.filter((p) => p[0]), [['Ferretería López', 121], ['Eléctrica del Sur', 55.4]]);
    const resumen = libro.getWorksheet('Resumen');
    let ivaSoportado = 0;
    resumen.eachRow((fila, n) => { if (n > 1) ivaSoportado += fila.getCell(9).value || 0; });
    assert.strictEqual(ivaSoportado, 21);

    await pc.screenshot({ path: path.join(__dirname, '..', '.tmp', 'pc.png') }).catch(() => {});
    await movil.screenshot({ path: path.join(__dirname, '..', '.tmp', 'movil.png') }).catch(() => {});
    assert.deepStrictEqual(errores, []);
  } finally {
    await navegador.close();
    await s.cerrar();
  }
});
