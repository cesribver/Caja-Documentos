'use strict';
// Modo con IA: asistente de primera vez, botón "Probar" y lectura automática (con IAs de mentira).
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

let chromium;
try { ({ chromium } = require('playwright')); } catch { /* sin navegador: se salta */ }

function servidorFalso(manejador) {
  const peticiones = [];
  const s = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (t) => { cuerpo += t; });
    req.on('end', () => {
      const p = { url: req.url, cabeceras: req.headers, cuerpo: cuerpo ? JSON.parse(cuerpo) : null };
      peticiones.push(p);
      const [estado, respuesta] = manejador(p);
      res.writeHead(estado, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(respuesta));
    });
  });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok({ s, peticiones, url: `http://127.0.0.1:${s.address().port}` })));
}

const LEIDO = { tipo: 'factura-recibida', fecha: '2026-02-11', proveedor: 'Papelería Sol S.L.', concepto: 'Material de oficina', descripcion: '', categoria: 'material', numero: 'F-2026/77', base: '50.00', ivaPct: '', importe: '60.50', pagoTipo: 'tarjeta', ultimos4: '' };

test('IA local (Ollama): saca las fotos del PDF del móvil', async () => {
  const falso = await servidorFalso((p) => p.url === '/api/chat'
    ? [200, { message: { content: JSON.stringify(LEIDO) } }]
    : [200, { models: [{ name: 'gemma4:latest' }] }]);
  process.env.CAJA_OLLAMA_URL = falso.url;
  delete require.cache[require.resolve('../src/ia')];
  const IA = require('../src/ia');
  global.self = global;
  require('../public/m/pdf.js');
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = self.fotosAPdf([{ bytes: jpeg, ancho: 10, alto: 20 }, { bytes: jpeg, ancho: 10, alto: 20 }]);
  assert.deepStrictEqual(IA.jpegsDePdf(pdf), [jpeg.toString('base64'), jpeg.toString('base64')]);
  const campos = await IA.leerDocumento({ proveedor: 'local', modelo: 'gemma4' }, { bytes: pdf, mime: 'application/pdf' });
  assert.strictEqual(campos.importe, 60.5);
  assert.strictEqual(falso.peticiones.at(-1).cuerpo.messages[0].images.length, 2);
  assert.deepStrictEqual(await IA.estadoLocal('gemma4'), { instalada: true, modeloListo: true });
  falso.s.close();
});

test('IA en internet (Claude): asistente, probar y lectura automática', { skip: 'Lectura automática desactivada de momento' }, async () => {
  const falso = await servidorFalso((p) => {
    const clave = p.cabeceras['x-api-key'] || String(p.cabeceras.authorization || '').replace(/^Bearer /, '');
    if (clave !== 'clave-buena') {
      return [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }];
    }
    return [200, {
      id: 'msg_1', type: 'message', role: 'assistant', model: p.cuerpo.model, stop_reason: 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: JSON.stringify(LEIDO) }], usage: { input_tokens: 10, output_tokens: 10 }
    }];
  });
  process.env.CAJA_CLAUDE_URL = falso.url;
  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-ia-'));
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

    // Asistente: IA en internet → Claude → clave → Probar
    await pc.waitForSelector('#dialogo-ajustes[open]');
    await pc.click('.opcion[data-opcion="internet"]');
    await pc.click('#proveedores .tipo-boton:has-text("Claude")');
    await pc.fill('#clave-ia', 'clave-mala');
    await pc.click('#probar-ia');
    await pc.waitForFunction(() => /no es válida/.test(document.getElementById('ajustes-error').textContent));
    assert.ok(await pc.isDisabled('#ajustes-guardar'));
    await pc.fill('#clave-ia', 'clave-buena');
    await pc.click('#probar-ia');
    await pc.waitForSelector('#probar-ok:not([hidden])');
    await pc.screenshot({ path: path.join(__dirname, '..', '.tmp', 'asistente.png') }).catch(() => {});
    await pc.click('#ajustes-guardar');
    await pc.waitForSelector('#dialogo-ajustes', { state: 'hidden' });

    // La clave se guarda cifrada
    const caja = fs.readFileSync(path.join(carpeta, 'caja.json'), 'utf8');
    assert.ok(!caja.includes('clave-buena'));
    assert.match(caja, /"modo": "ia"/);

    // Móvil en modo IA: no pide tipo ni datos
    await pc.click('#boton-movil');
    await pc.waitForFunction(() => document.getElementById('qr').dataset.direccion);
    const direccion = await pc.$eval('#qr', (i) => i.dataset.direccion);
    await pc.click('#cerrar-dialogo-movil');
    const movil = await (await navegador.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })).newPage();
    movil.on('pageerror', (e) => errores.push('móvil: ' + e.message));
    await movil.goto(direccion);
    await movil.waitForSelector('#vista-inicio:not([hidden])');
    const foto = await movil.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 300; c.height = 400;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 300, 400);
      const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg'));
      return Array.from(new Uint8Array(await b.arrayBuffer()));
    });
    await movil.setInputFiles('#entrada-camara', { name: 'f.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(foto) });
    await movil.waitForSelector('#vista-revisar:not([hidden])');
    assert.match(await movil.textContent('#nota-campos'), /intentará leer el ordenador/);
    assert.ok(!(await movil.isDisabled('#guardar')), 'en modo IA se puede guardar sin elegir tipo');
    await movil.click('#guardar');
    await movil.waitForSelector('.envios li.guardado', { timeout: 10000 });

    // El ordenador lo lee solo: proveedor, importes, tipo y fecha (cambia de trimestre)
    await pc.click('.tarjeta-proyecto:has-text("General")');
    await pc.selectOption('#filtro-anio', '2026');
    await pc.waitForFunction(() => /Papelería Sol/.test(document.getElementById('lista').textContent), null, { timeout: 15000 });
    const texto = await pc.textContent('#lista');
    assert.match(texto, /1\.er trimestre/);
    assert.match(texto, /60,50/);
    assert.match(texto, /leído con IA/);
    assert.strictEqual(await pc.$eval('.doc select.tipo', (e) => e.value), 'factura-recibida');
    assert.ok(fs.readdirSync(path.join(carpeta, 'General', '2026', 'T1')).some((f) => f.endsWith('.caja')));

    const peticion = falso.peticiones.at(-1).cuerpo;
    assert.strictEqual(peticion.model, 'claude-opus-5-5');
    assert.strictEqual(peticion.messages[0].content[0].type, 'document');
    assert.strictEqual(peticion.output_config.format.type, 'json_schema');
    assert.match(peticion.messages[0].content[1].text, /Categorías posibles: Material, Transporte/);

    // Abrir los datos y volver a leer con IA a mano
    await pc.click('.doc button:has-text("Datos")');
    await pc.waitForSelector('#dialogo-datos[open]');
    assert.strictEqual(await pc.inputValue('#c-proveedor'), 'Papelería Sol S.L.');
    assert.strictEqual(await pc.inputValue('#c-ivaPct'), '21', 'el % de IVA se calcula con la base y el total');
    assert.strictEqual(await pc.$eval('#c-pago', (e) => e.selectedOptions[0].textContent), 'Tarjeta', 'la única tarjeta');
    assert.strictEqual(await pc.$eval('#c-categoria', (e) => e.selectedOptions[0].textContent), 'Material');
    assert.ok(await pc.isVisible('#datos-leer'));
    await pc.screenshot({ path: path.join(__dirname, '..', '.tmp', 'datos.png') }).catch(() => {});
    assert.deepStrictEqual(errores, []);
  } finally {
    await navegador.close();
    await s.cerrar();
    falso.s.close();
  }
});
