'use strict';
// App del móvil en internet: se configura con el QR, guarda sin el ordenador y el PDF llega por Proton Drive.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');

let chromium;
try { ({ chromium } = require('playwright')); } catch { /* sin navegador: se salta */ }

test('app del móvil en internet: QR, guardar sin conexión e importar desde Proton Drive', { skip: !chromium, timeout: 180000 }, async () => {
  const web = fs.mkdtempSync(path.join(os.tmpdir(), 'docubox-web-'));
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'web-movil.js'), web]);
  assert.ok(fs.existsSync(path.join(web, 'sw.js')));
  assert.match(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), /docubox-web/);
  const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
  const estatico = http.createServer((req, res) => {
    const f = path.join(web, decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/^\/docubox\//, '/')).replace(/\/$/, '/index.html'));
    if (!f.startsWith(web) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream' });
    res.end(fs.readFileSync(f));
  });
  await new Promise((ok) => estatico.listen(0, '127.0.0.1', ok));
  const origenWeb = `http://127.0.0.1:${estatico.address().port}/docubox/`;

  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-web-'));
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-web-'));
  const proton = path.join(casa, 'Library', 'CloudStorage', 'ProtonDrive-cesar@proton.me-folder');
  fs.mkdirSync(proton, { recursive: true });
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0, puertoEnlaces: 0, casa, webMovil: origenWeb });
  const navegador = await chromium.launch();
  try {
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const cab = { 'X-Caja-Llave': llave, 'Content-Type': 'application/json' };
    const post = (ruta, json) => fetch(s.origenPanel + ruta, { method: 'POST', headers: cab, body: JSON.stringify(json || {}) });
    assert.strictEqual((await post('/api/crear', { contrasena: 'contraseña-segura' })).status, 200);
    const qr = await (await post('/api/emparejar')).json();
    assert.ok(qr.web.startsWith(origenWeb + '#d='), qr.web);
    assert.ok(qr.qr.startsWith('data:image/png'), 'cabe en un código QR');
    assert.ok(!qr.aviso);

    const movil = await (await navegador.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    const errores = [];
    movil.on('pageerror', (e) => errores.push(e.message));
    await movil.goto(qr.web);
    await movil.waitForSelector('#vista-inicio:not([hidden])');
    assert.ok(await movil.isVisible('#recien-conectado'));
    assert.ok(movil.url().includes('#d='), 'la configuración queda en la dirección (para el icono)');

    // Sin el ordenador: se apaga DocuBox y el móvil sigue funcionando
    const foto = await movil.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 400; c.height = 500;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 500);
      const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg'));
      return Array.from(new Uint8Array(await b.arrayBuffer()));
    });
    await movil.setInputFiles('#entrada-camara', { name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(foto) });
    await movil.waitForSelector('#vista-revisar:not([hidden])');
    await movil.click('#tipos .tipo:has-text("Factura")');
    await movil.click('#campos summary');
    await movil.fill('#c-proveedor', 'Gasolinera Sol');
    await movil.fill('#c-importe', '50');
    // una opción nueva añadida en el móvil
    await movil.click('label:has(#c-pago) .nueva-opcion');
    await movil.fill('label:has(#c-pago) .fila-nueva input', 'Tarjeta Revolut');
    await movil.click('label:has(#c-pago) .fila-nueva button');
    assert.strictEqual(await movil.$eval('#c-pago', (x) => x.selectedOptions[0].textContent), 'Tarjeta Revolut');
    // ¿Dónde va? Todas las opciones a la vista; una cuenta nueva creada en el móvil, en Organización financiera cuentas bancarias › Ingresos
    assert.strictEqual(await movil.$('#ruta-areas .chip.mas'), null);
    await movil.click('#ruta-areas .chip:has-text("Organización financiera cuentas bancarias")');
    await movil.click('.nuevo-ruta');
    assert.strictEqual(await movil.getAttribute('.form-nuevo input', 'placeholder'), 'Banco');
    await movil.fill('.form-nuevo input', 'Banco Sol');
    await movil.click('.form-nuevo .crear');
    await movil.waitForSelector('.selector-ruta .lados');
    assert.strictEqual(await movil.textContent('.selector-ruta .lados [aria-pressed="true"]'), 'Ingresos');
    await movil.click('#guardar');
    await movil.waitForSelector('#vista-inicio:not([hidden])');
    await movil.waitForSelector('#envios li .enviar-proton');
    assert.match(await movil.textContent('#envios li'), /Falta enviarlo a Proton Drive/);

    // El PDF que se compartiría con Proton Drive
    const pdf = await movil.evaluate(() => new Promise((ok, mal) => {
      const p = indexedDB.open('caja-documentos', 1);
      p.onsuccess = () => {
        const r = p.result.transaction('envios').objectStore('envios').getAll();
        r.onsuccess = () => ok({ nombre: r.result[0].proton.nombre, bytes: Array.from(r.result[0].proton.pdf) });
      };
      p.onerror = () => mal(p.error);
    }));
    fs.mkdirSync(path.join(proton, 'DocuBox'), { recursive: true });
    fs.writeFileSync(path.join(proton, 'DocuBox', pdf.nombre), Buffer.from(pdf.bytes));
    assert.strictEqual((await (await post('/api/importar-proton')).json()).importados, 1);
    const docs = (await (await fetch(s.origenPanel + '/api/documentos', { headers: cab })).json()).documentos;
    assert.strictEqual(docs.length, 1);
    assert.strictEqual(docs[0].campos.proveedor, 'Gasolinera Sol');
    assert.strictEqual(docs[0].campos.importe, 50);
    const estado = await (await fetch(s.origenPanel + '/api/estado', { headers: cab })).json();
    const pagos = estado.organizacion.pagos;
    const revolut = pagos.find((p) => p.nombre === 'Tarjeta Revolut');
    assert.ok(revolut, 'la opción nueva del móvil se añade a la lista del ordenador');
    assert.strictEqual(docs[0].campos.pago, revolut.id);
    // la cuenta creada en el móvil existe ahora en el ordenador, y el documento está dentro
    const fin = estado.organizacion.proyectos[0].arboles['org-financiera'];
    assert.deepStrictEqual(fin.map((e) => [e.nombre, e.datos.banco]), [['Banco Sol', 'Banco Sol']]);
    assert.deepStrictEqual(docs[0].ruta, { opcion: 'org-financiera', partes: [fin[0].id, 'ingresos'] });
    assert.ok(estado.organizacion.proyectos[0].abiertas.includes('org-financiera'));

    // Presupuestos mensuales: se elige el concepto y se guarda; ni «¿Qué es?» ni formulario (solo el nombre)
    await movil.setInputFiles('#entrada-camara', { name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(foto) });
    await movil.waitForSelector('#vista-revisar:not([hidden])');
    await movil.click('#ruta-areas .chip:has-text("Presupuestos mensuales")');
    // apartado nuevo creado en el móvil: llega al ordenador con el documento
    await movil.click('#ruta-apartados .nuevo-ruta');
    await movil.fill('#ruta-apartados .form-nuevo input', 'Gimnasio');
    await movil.click('#ruta-apartados .crear');
    assert.ok(!(await movil.isVisible('#tipos')));
    assert.deepStrictEqual(await movil.$$eval('#lista-campos input, #lista-campos select, #lista-campos textarea', (x) => x.map((e) => e.id)), ['c-titulo']);
    await movil.click('#guardar');
    await movil.waitForSelector('#vista-inicio:not([hidden])');
    const pdf2 = await movil.evaluate((primero) => new Promise((ok, mal) => {
      const p = indexedDB.open('caja-documentos', 1);
      p.onsuccess = () => {
        const r = p.result.transaction('envios').objectStore('envios').getAll();
        r.onsuccess = () => { const e = r.result.find((x) => x.proton.nombre !== primero); ok({ nombre: e.proton.nombre, bytes: Array.from(e.proton.pdf) }); };
      };
      p.onerror = () => mal(p.error);
    }), pdf.nombre);
    fs.writeFileSync(path.join(proton, 'DocuBox', pdf2.nombre), Buffer.from(pdf2.bytes));
    assert.strictEqual((await (await post('/api/importar-proton')).json()).importados, 1);
    const docs2 = (await (await fetch(s.origenPanel + '/api/documentos', { headers: cab })).json()).documentos;
    const pres = docs2.find((d) => d.ruta && d.ruta.opcion === 'presupuestos');
    const arbolPres = (await (await fetch(s.origenPanel + '/api/estado', { headers: cab })).json()).organizacion.proyectos[0].arboles.presupuestos;
    assert.deepStrictEqual(arbolPres.map((n) => n.nombre), ['Gimnasio']);
    assert.deepStrictEqual([pres.tipo, pres.ruta.partes], ['documentacion', [arbolPres[0].id]]);
    assert.match(pres.nombre, /^Presupuesto Gimnasio /);

    // Donativos: sin los dos documentos obligatorios no se puede guardar
    await movil.setInputFiles('#entrada-camara', { name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(foto) });
    await movil.waitForSelector('#vista-revisar:not([hidden])');
    await movil.click('#ruta-areas .chip:has-text("Donativos")');
    await movil.click('#tipos .tipo >> nth=0');
    assert.ok(await movil.isDisabled('#guardar'));
    for (const n of ['DUE DILIGENCE', 'DESCARGO DE RESPONSABILIDAD']) {
      await movil.setInputFiles('.requerido[data-nombre="' + n + '"] input', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 ' + n) });
      await movil.waitForSelector('.requerido[data-nombre="' + n + '"] button:has-text("Subido")');
    }
    assert.ok(!(await movil.isDisabled('#guardar')));
    assert.deepStrictEqual(errores, []);
  } finally {
    await navegador.close();
    await s.cerrar();
    estatico.close();
  }
});
