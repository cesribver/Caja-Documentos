'use strict';
// Subir un documento desde el ordenador dentro de un apartado: tiene que verse al momento,
// sin cambiar de apartado (también si su fecha es de otro año o es Documentación).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearServidores } = require('../src/server');

let chromium;
try { ({ chromium } = require('playwright')); } catch { /* sin navegador: se salta */ }

test('Mac: lo que añades en un apartado se ve al momento', { skip: !chromium, timeout: 180000 }, async () => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-'));
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-'));
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0, puertoEnlaces: 0, casa });
  const navegador = await chromium.launch();
  try {
    const pc = await navegador.newPage();
    pc.setDefaultTimeout(20000);
    const errores = [];
    pc.on('pageerror', (e) => { errores.push(e.message); console.log('# error en la página:', e.message); });
    pc.on('console', (m) => { if (m.type() === 'error') console.log('# consola:', m.text()); });
    await pc.goto(s.direccionPanel);
    await pc.fill('#crear-1', 'contraseña-segura');
    await pc.fill('#crear-2', 'contraseña-segura');
    await pc.click('text=Crear mi caja');
    await pc.check('#rescate-ok');
    await pc.click('#rescate-continuar');
    await pc.waitForSelector('#pantalla-principal:not([hidden])');
    // Abrir Salud y entrar en Médico
    await pc.click('.area-personal .chip.abrir');
    await pc.click('.area-personal .menu-opciones button:has-text("Salud")');
    await pc.click('#panel-bloques .bloque-tarjeta:has-text("Médico")');

    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    const subir = async (nombre, pasos, seVe = nombre) => {
      const [elegir] = await Promise.all([pc.waitForEvent('filechooser'), pc.click('#panel-anadir')]);
      await elegir.setFiles({ name: nombre + '.pdf', mimeType: 'application/pdf', buffer: pdf });
      await pc.waitForSelector('#dialogo-anadir[open]');
      if (pasos) await pasos();
      const inicio = Date.now();
      await pc.click('#anadir-guardar');
      await pc.waitForSelector('#dialogo-anadir', { state: 'hidden' });
      // tiene que salir en la lista sin tocar nada más
      await pc.waitForFunction((n) => document.getElementById('lista').textContent.includes(n), seVe, { timeout: 3000 })
        .catch(async () => { throw new Error('«' + nombre + '» no aparece. Lista: ' + await pc.textContent('#lista') + ' | Error: ' + await pc.textContent('#anadir-error') + ' | Errores: ' + errores.join(' / ')); });
      return Date.now() - inicio;
    };

    // 1) Hoy, tipo por defecto
    const t1 = await subir('receta-hoy');
    // 2) Con fecha de otro año
    const t2 = await subir('receta-antigua', async () => { await pc.fill('#anadir-fecha', '2024-05-10'); });
    // 3) En Documentación importante › DNI compulsado (formulario corto)
    await pc.click('.area-personal .chip.abrir');
    await pc.click('.area-personal .menu-opciones button:has-text("Documentación importante")');
    await pc.waitForFunction(() => document.getElementById('panel-titulo').textContent === 'Documentación importante');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("DNI compulsado"))');
    const t3 = await subir('dni', async () => { await pc.fill('#ac-titulo', 'DNI de César'); }, 'DNI de César');
    console.log('# tiempos (ms):', t1, t2, t3);

    // 4) Cada opción de Personal con apartados fijos, abriéndola y entrando en su primer apartado
    const opciones = [['Deudas', 'Financieras'], ['Compras personales', 'Ocio'], ['Educación', 'Personal'], ['% Repartición de bienes', 'Hijos'], ['Presupuestos mensuales', 'Gasolina']];
    for (const [opcion, apartado] of opciones) {
      await pc.click('.area-personal .chip.abrir');
      await pc.click('.area-personal .menu-opciones button:has-text("' + opcion + '")');
      await pc.waitForFunction((o) => document.getElementById('panel-titulo').textContent === o, opcion);
      await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("' + apartado + '"))');
      await subir('doc-' + apartado.toLowerCase());
      // y otro más en el mismo apartado, justo después
      await subir('otro-' + apartado.toLowerCase());
    }
    // 5) Volver a Salud por su etiqueta y subir otro en Dental
    await pc.click('.area-personal .chip:text-is("Salud")');
    await pc.waitForFunction(() => document.getElementById('panel-titulo').textContent === 'Salud');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Dental"))');
    await subir('dentista');
    assert.strictEqual(await pc.textContent('#excel-error'), '', 'sin avisos de error');

    // 6) Organización financiera: una cuenta (solo se ven los 4 últimos dígitos) con una tarjeta de pago
    await pc.click('.area-empresarial .chip.abrir');
    await pc.click('.area-empresarial .menu-opciones button:has-text("Organización financiera")');
    await pc.waitForFunction(() => document.getElementById('panel-titulo').textContent === 'Organización financiera');
    await pc.click('#panel-bloques .bloque-mas');
    await pc.waitForSelector('#dialogo-apartado[open]');
    assert.strictEqual(await pc.textContent('#apartado-titulo'), 'Nueva cuenta');
    await pc.fill('#bloque-pais', 'España');
    await pc.fill('#bloque-banco', 'BBVA');
    await pc.fill('#bloque-numero', 'ES12 0000 1111 2222 3333 4455');
    await pc.fill('#bloque-empresa', 'Casa Lola');
    await pc.click('#apartado-aceptar');
    await pc.waitForSelector('#dialogo-apartado', { state: 'hidden' });
    await pc.waitForSelector('#panel-bloques .bloque-nombre:text-is("BBVA · •••• 4455")');
    assert.strictEqual(await pc.textContent('#panel-bloques .bloque-datos'), 'España · Casa Lola');
    assert.ok(!(await pc.content()).includes('ES12'), 'el número entero no se ve en ningún sitio');
    await pc.click('#panel-bloques .tarjetas-pago .apartado-mas');
    await pc.waitForSelector('#dialogo-tarjeta[open]');
    await pc.fill('#tarjeta-nombre', 'Visa BBVA');
    await pc.selectOption('#tarjeta-clase', 'debito');
    await pc.fill('#tarjeta-ultimos', '1234');
    await pc.fill('#tarjeta-caduca', '0829');
    await pc.click('#tarjeta-aceptar');
    await pc.waitForSelector('#dialogo-tarjeta', { state: 'hidden' });
    assert.strictEqual(await pc.textContent('#panel-bloques .tarjeta-pago'), '💳 Visa BBVA ····1234 · débito · 08/29');
    // un gasto en BBVA › Gastos, pagado con esa tarjeta
    await pc.click('#panel-bloques .apartado-chip:text-is("Gastos")');
    await subir('gasto-bbva', async () => {
      assert.ok((await pc.$$eval('#ac-pago option', (o) => o.map((x) => x.textContent))).includes('Visa BBVA ····1234'), 'la tarjeta sale en Método de pago');
    });

    // 7) Billeteras cripto: una billetera con su dirección; sin imagen, DocuBox crea el QR
    await pc.click('.area-personal .chip:text-is("Documentación importante")');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Billeteras cripto")) .apartado-mas');
    await pc.waitForSelector('#dialogo-apartado[open]');
    assert.strictEqual(await pc.textContent('#apartado-titulo'), 'Nueva billetera en «Billeteras cripto»');
    await pc.fill('#bloque-marca', 'Ledger');
    await pc.fill('#bloque-moneda', 'BTC');
    await pc.fill('#bloque-red', 'Bitcoin');
    await pc.fill('#bloque-direccion', 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh');
    await pc.click('#apartado-aceptar');
    await pc.waitForSelector('#dialogo-apartado', { state: 'hidden' });
    await pc.click('#panel-bloques .apartado-chip:text-is("Ledger")');
    await pc.waitForSelector('#panel-bloques .detalle-bloque img.qr[src^="data:image/png"]');
    assert.strictEqual(await pc.textContent('#panel-bloques .detalle-bloque dd.direccion'), 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh');
    await subir('ledger-recibo', async () => { await pc.fill('#ac-titulo', 'Recibo Ledger'); }, 'Recibo Ledger');

    // 8) Proyectos › Personales/futuros › un proyecto nuevo
    await pc.click('.area-empresarial .chip.abrir');
    await pc.click('.area-empresarial .menu-opciones button:has-text("Proyectos")');
    await pc.waitForFunction(() => document.getElementById('panel-titulo').textContent === 'Proyectos');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Personales/futuros")) .apartado-mas');
    await pc.fill('#apartado-nombre', 'Casa de la playa');
    await pc.click('#apartado-aceptar');
    await pc.waitForSelector('#dialogo-apartado', { state: 'hidden' });
    await pc.click('#panel-bloques .apartado-chip:text-is("Casa de la playa")');
    await subir('planos', async () => { await pc.fill('#ac-titulo', 'Planos casa'); }, 'Planos casa');
    assert.strictEqual(await pc.textContent('#excel-error'), '', 'sin avisos de error');
    assert.deepStrictEqual(errores, []);
  } finally {
    await navegador.close();
    await s.cerrar();
  }
});
