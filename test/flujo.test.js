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
  return fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.caja') && !String(f).includes('.adjuntos')).map((f) => path.join(dir, String(f)));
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
  // Una "casa" de mentira con Proton Drive instalado (como en un Mac)
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-'));
  const proton = path.join(casa, 'Library', 'CloudStorage', 'ProtonDrive-cesar@proton.me-folder');
  fs.mkdirSync(proton, { recursive: true });
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0, puertoEnlaces: 0, casa });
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
    // ---- Ordenador: proyectos y una tarjeta (una opción de la lista «Métodos de pago») ----
    await pc.click('#boton-organizar');
    await pc.waitForSelector('#dialogo-organizar[open]');
    await pc.fill('#org-proyectos li input', 'Bar Pepe');
    await pc.press('#org-proyectos li input', 'Enter');
    await pc.click('#nuevo-proyecto'); // al salir de la casilla se guarda el nombre
    await pc.waitForFunction(() => document.getElementById('filtro-proyecto').textContent.includes('Bar Pepe'));
    await pc.fill('#nuevo-proyecto', 'Reformas');
    await pc.click('#anadir-proyecto');
    await pc.waitForFunction(() => document.querySelectorAll('#org-proyectos li').length === 2);
    // Listas compartidas: una opción nueva en «Métodos de pago»
    const pagos = '#org-listas details:has-text("Métodos de pago")';
    await pc.click(pagos + ' summary');
    await pc.fill(pagos + ' .nuevo input', 'Visa BBVA');
    await pc.click(pagos + ' .nuevo button');
    await pc.waitForFunction(() => Array.from(document.querySelectorAll('#org-listas li input')).some((i) => i.value === 'Visa BBVA'));
    await pc.click('#cerrar-organizar');
    await pc.waitForSelector('#dialogo-organizar', { state: 'hidden' });
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const estadoPc = await (await fetch(`${s.origenPanel}/api/estado`, { headers: { 'X-Caja-Llave': llave } })).json();
    assert.deepStrictEqual(estadoPc.organizacion.proyectos.map((p) => p.nombre), ['Bar Pepe', 'Reformas']);
    assert.ok(estadoPc.organizacion.pagos.some((p) => p.nombre === 'Visa BBVA'));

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
    await movil.click('#tipos .tipo:has-text("Factura")');
    assert.match(await movil.textContent('#guardar'), /proyecto/);
    await movil.click('#proyectos .tipo:has-text("Reformas")');
    await movil.fill('#fecha', '2026-05-14');
    // Modo manual: rellenar datos en el móvil
    await movil.click('#campos summary');
    await movil.fill('#c-proveedor', 'Ferretería López');
    await movil.fill('#c-concepto', 'Material de obra');
    await movil.selectOption('#c-categoria', { label: 'Material' });
    await movil.selectOption('#c-pago', { label: 'Visa BBVA' });
    await movil.fill('#c-importe', '121,00');
    // Otro documento del mismo gasto (un contrato en PDF)
    const contrato = Buffer.from('%PDF-1.4\n% contrato de obra\n%%EOF');
    await movil.setInputFiles('#entrada-extra', { name: 'contrato.pdf', mimeType: 'application/pdf', buffer: contrato });
    await movil.waitForSelector('#lista-extra li:has-text("contrato.pdf")');
    await movil.click('#guardar');
    await movil.waitForSelector('.envios li.guardado', { timeout: 10000 });
    assert.match(await movil.textContent('.envios li'), /Guardado en tu ordenador/);

    // ---- En disco: cifrado y en su trimestre ----
    const cajas = buscarCajas(carpeta);
    assert.strictEqual(cajas.length, 1);
    assert.ok(cajas[0].includes(path.join('Reformas', '2026', 'T2')), cajas[0]);
    const bytes = fs.readFileSync(cajas[0]);
    assert.ok(!bytes.includes('%PDF') && !bytes.includes('Factura'), 'el archivo no debe verse sin cifrar');
    const dirExtra = cajas[0].replace(/\.caja$/, '.adjuntos');
    const extras = fs.readdirSync(dirExtra);
    assert.strictEqual(extras.length, 1);
    assert.ok(!fs.readFileSync(path.join(dirExtra, extras[0])).includes('contrato'), 'el contrato también va cifrado');

    // ---- Ordenador: aparece en la lista y se puede ver ----
    // Mis proyectos: cada uno con su apartado
    await pc.waitForFunction(() => /1 documento · 121,00/.test(document.getElementById('tarjetas-proyectos').textContent), null, { timeout: 8000 });
    await pc.click('.tarjeta-proyecto:has-text("Bar Pepe")');
    await pc.waitForSelector('#vista-documentos:not([hidden])');
    assert.strictEqual(await pc.textContent('#titulo-proyecto'), 'Bar Pepe');
    assert.ok(await pc.isVisible('#vacio'), 'Bar Pepe todavía está vacío');
    await pc.click('#volver-proyectos');
    await pc.click('.tarjeta-proyecto:has-text("Todos los documentos")');
    await pc.waitForSelector('.doc', { timeout: 8000 });
    assert.match(await pc.textContent('.doc'), /📎 2/);
    assert.match(await pc.textContent('.trimestre h2'), /2\.º trimestre/);
    assert.match(await pc.textContent('.doc'), /Ferretería López/);
    assert.match(await pc.textContent('.doc'), /121,00/);
    assert.match(await pc.textContent('.doc'), /Visa BBVA/);
    assert.match(await pc.textContent('.doc'), /Reformas/);
    const id = path.basename(cajas[0], '.caja');
    // Un proyecto con documentos no se puede borrar
    const reformas = estadoPc.organizacion.proyectos[1].id;
    const borrar = await fetch(`${s.origenPanel}/api/proyectos/${reformas}/borrar`, { method: 'POST', headers: { 'X-Caja-Llave': llave } });
    assert.strictEqual(borrar.status, 400);
    // Los otros documentos del gasto: verlos y añadir uno más desde el ordenador
    await pc.click('.doc:has-text("Ferretería") button:has-text("Datos")');
    await pc.waitForSelector('#dialogo-datos[open]');
    assert.match(await pc.textContent('#lista-adjuntos'), /contrato\.pdf/);
    const idExtra = path.basename(extras[0], '.caja');
    const verExtra = await fetch(`${s.origenPanel}/api/documento/${id}/adjunto/${idExtra}?llave=${llave}`);
    assert.strictEqual(verExtra.headers.get('content-type'), 'application/pdf');
    assert.deepStrictEqual(Buffer.from(await verExtra.arrayBuffer()), contrato);
    await pc.setInputFiles('#selector-adjuntos', { name: 'datos-proveedor.txt', mimeType: 'text/plain', buffer: Buffer.from('Ferretería López, B12345678') });
    await pc.waitForFunction(() => document.querySelectorAll('#lista-adjuntos li').length === 2);
    await pc.click('#datos-cancelar');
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
    await movil.click('#tipos .tipo:has-text("Ticket")');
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
    await pc.setInputFiles('#selector-archivos', [
      { name: 'luz-noviembre.pdf', mimeType: 'application/pdf', buffer: pdf },
      { name: 'contrato-luz.pdf', mimeType: 'application/pdf', buffer: contrato }
    ]);
    await pc.click('#anadir-juntos .tipo-boton[data-juntos="si"]');
    assert.match(await pc.textContent('#nota-juntos'), /luz-noviembre\.pdf/);
    await pc.click('#anadir-tipos .tipo-boton:has-text("Ticket")');
    await pc.click('#anadir-guardar');
    assert.match(await pc.textContent('#anadir-error'), /proyecto/);
    await pc.click('#anadir-proyectos .tipo-boton:has-text("Bar Pepe")');
    await pc.click('#anadir-guardar');
    await pc.waitForFunction(() => document.querySelectorAll('.doc').length === 3);
    assert.match(await pc.textContent('#lista'), /luz-noviembre/);

    // ---- Rellenar datos en el ordenador y cambiar la fecha a otro trimestre ----
    await pc.click('.doc:has-text("luz-noviembre") button:has-text("Datos")');
    await pc.waitForSelector('#dialogo-datos[open]');
    await pc.fill('#c-proveedor', 'Eléctrica del Sur');
    await pc.fill('#c-importe', '55,40');
    await pc.fill('#c-ivaPct', '21');
    await pc.fill('#c-notas', 'Recibo de la luz');
    await pc.fill('#d-fecha', '2026-08-03');
    assert.match(await pc.textContent('#lista-adjuntos'), /contrato-luz\.pdf/);
    await pc.click('#datos-guardar');
    await pc.waitForFunction(() => /3\.er trimestre/.test(document.getElementById('lista').textContent));
    // Al cambiar de trimestre, sus otros documentos se mueven con él
    const luzCaja = buscarCajas(path.join(carpeta, 'Bar Pepe')).filter((f) => !f.includes('.adjuntos'));
    assert.ok(luzCaja.length === 1 && luzCaja[0].includes(path.join('2026', 'T3')), luzCaja.join());
    assert.strictEqual(fs.readdirSync(luzCaja[0].replace(/\.caja$/, '.adjuntos')).length, 1);
    assert.match(await pc.textContent('#lista'), /Eléctrica del Sur/);

    // ---- Excel: una hoja por proyecto y un resumen ----
    const ExcelJS = require('exceljs');
    const rutaExcel = path.join(carpeta, 'Resumen de documentos.xlsx');
    const leerExcel = async () => { const l = new ExcelJS.Workbook(); await l.xlsx.readFile(rutaExcel); return l; };
    let libro = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((ok) => setTimeout(ok, 250));
      if (!fs.existsSync(rutaExcel)) continue;
      const l = await leerExcel().catch(() => null);
      const bar = l && l.getWorksheet('Bar Pepe');
      if (bar && bar.rowCount === 2 && bar.getRow(2).getCell(9).value === 'Eléctrica del Sur') { libro = l; break; }
    }
    assert.ok(libro, 'el Excel debe tener la hoja «Bar Pepe» con el recibo de la luz');
    assert.deepStrictEqual(libro.worksheets.map((h) => h.name), ['Resumen', 'Bar Pepe', 'Reformas', 'Léeme']);
    const cabeceras = libro.getWorksheet('Reformas').getRow(1).values.slice(1);
    assert.deepStrictEqual(cabeceras.slice(5, 8), ['Área', 'Opción', 'Apartado']);
    assert.deepStrictEqual(cabeceras.slice(8, 18), ['Proveedor', 'Concepto', 'Descripción', 'Categoría', 'Nº de factura', 'Método de pago', 'Importe sin IVA', 'IVA (%)', 'Importe total', 'Notas']);
    const luz = libro.getWorksheet('Bar Pepe').getRow(2).values;
    assert.deepStrictEqual([luz[9], luz[15], luz[16], luz[17], luz[18], luz[20]], ['Eléctrica del Sur', 45.79, 21, 55.4, 'Recibo de la luz', 1]);
    const ferreteria = libro.getWorksheet('Reformas').getRow(2).values;
    assert.deepStrictEqual([ferreteria[9], ferreteria[10], ferreteria[12], ferreteria[14], ferreteria[17], ferreteria[20]], ['Ferretería López', 'Material de obra', 'Material', 'Visa BBVA', 121, 2]);
    assert.strictEqual(libro.getWorksheet('Reformas').rowCount, 3, 'la ferretería y el ticket enviado con la caja cerrada');
    // Enlace «📄 Ver» que abre la app con ese documento
    const enlace = ferreteria[1];
    const urlVer = `http://127.0.0.1:${s.puertoEnlaces}/ver/${id}`;
    assert.strictEqual(enlace.text, '📄 Ver (3)', 'la factura y sus 2 documentos más');
    assert.strictEqual(enlace.hyperlink, urlVer);
    // El enlace enseña los documentos en el navegador (sin abrir el formulario de DocuBox)
    const respuestaVer = await fetch(urlVer);
    assert.strictEqual(respuestaVer.status, 200);
    const paginaVer = await respuestaVer.text();
    assert.strictEqual((paginaVer.match(/target="doc"/g) || []).length, 3, 'la factura y sus 2 documentos más');
    const pdfVer = await fetch(urlVer + '/archivo');
    assert.strictEqual(pdfVer.headers.get('content-type'), 'application/pdf');
    assert.ok(await pc.isHidden('#dialogo-datos'), 'no se abre el formulario');
    const estadoOtraWeb = await new Promise((ok, mal) => require('http').get({ host: '127.0.0.1', port: s.puertoEnlaces, path: '/ver/' + id, headers: { Host: 'malo.example:' + s.puertoEnlaces } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', mal));
    assert.strictEqual(estadoOtraWeb, 403, 'otra web no puede usarlo');

    // ---- Exportar sin cifrar: PDF normales y un Excel que los abre ----
    const destinoExport = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-export-'));
    const exp = await (await fetch(`${s.origenPanel}/api/exportar`, { method: 'POST', headers: { 'X-Caja-Llave': llave, 'Content-Type': 'application/json' }, body: JSON.stringify({ destino: destinoExport }) })).json();
    assert.ok(exp.documentos >= 2, JSON.stringify(exp));
    const libroExp = new ExcelJS.Workbook(); await libroExp.xlsx.readFile(path.join(exp.carpeta, 'Resumen de documentos.xlsx'));
    const enlaceExp = libroExp.getWorksheet('Reformas').getRow(2).getCell(1).value;
    const archivoExp = path.join(exp.carpeta, ...decodeURIComponent(enlaceExp.hyperlink).split('/'));
    assert.ok(fs.existsSync(archivoExp), 'el enlace del Excel exportado apunta al PDF: ' + enlaceExp.hyperlink);
    assert.strictEqual(fs.readFileSync(archivoExp).subarray(0, 4).toString(), '%PDF', 'el PDF no está cifrado');
    const carpetaGasto = fs.readdirSync(path.dirname(archivoExp)).sort();
    assert.strictEqual(carpetaGasto.length, 4, 'la ficha, la factura y sus 2 documentos más: ' + carpetaGasto.join(', '));
    assert.strictEqual(carpetaGasto[0], '1 Datos del formulario.pdf');
    const ficha = fs.readFileSync(path.join(path.dirname(archivoExp), carpetaGasto[0])).toString('latin1');
    assert.match(ficha, /Ferreter\\355a L\\363pez/, 'la ficha lleva los datos del formulario');
    assert.match(ficha, /Visa BBVA/);
    const textoResumen = [];
    libro.getWorksheet('Resumen').eachRow((f) => textoResumen.push(f.values.slice(1).join('|')));
    assert.ok(textoResumen.some((t) => t.startsWith('Visa BBVA|||1|0|0|121')), textoResumen.join('\n'));
    assert.ok(textoResumen.some((t) => t.startsWith('Bar Pepe|2026|3.º (jul-sep)|1|45.79|9.61|55.4')), textoResumen.join('\n'));

    // ---- Copia del Excel en Proton Drive ----
    await pc.click('#boton-copia-excel');
    await pc.waitForSelector('#dialogo-excel[open]');
    assert.ok(await pc.isHidden('#sin-proton'), 'Proton Drive está instalado');
    await pc.click('#nubes .tipo-boton:has-text("Proton Drive (cesar@proton.me)")');
    await pc.waitForFunction(() => /Ahora se copia en/.test(document.getElementById('estado-copia').textContent));
    const copia = path.join(proton, 'DocuBox', 'Resumen de documentos.xlsx');
    for (let i = 0; i < 40 && !fs.existsSync(copia); i++) await new Promise((ok) => setTimeout(ok, 250));
    assert.ok(fs.existsSync(copia), 'la copia está en Proton Drive');
    await pc.screenshot({ path: path.join(__dirname, '..', '.tmp', 'excel-nube.png') }).catch(() => {});
    await pc.click('#cerrar-excel');

    // Con la caja cerrada, el enlace pide la contraseña y después enseña el documento
    await pc.click('#boton-cerrar');
    await pc.waitForSelector('#pantalla-cerrada:not([hidden])');
    const esperando = await (await fetch(urlVer)).text();
    assert.match(esperando, /Escribe tu contraseña/);
    assert.match(esperando, /http-equiv="refresh"/, 'la página espera sola');
    await pc.fill('#abrir-contrasena', 'otra-contraseña');
    await pc.click('#form-abrir button[type=submit]');
    await pc.waitForSelector('#pantalla-principal:not([hidden])');
    const yaAbierto = await (await fetch(urlVer + '?esperando=1')).text();
    assert.strictEqual((yaAbierto.match(/target="doc"/g) || []).length, 3, 'después de la contraseña se ve el documento');

    await pc.screenshot({ path: path.join(__dirname, '..', '.tmp', 'pc.png') }).catch(() => {});
    await movil.screenshot({ path: path.join(__dirname, '..', '.tmp', 'movil.png') }).catch(() => {});
    assert.deepStrictEqual(errores, []);
  } finally {
    await navegador.close();
    await s.cerrar();
  }
});
