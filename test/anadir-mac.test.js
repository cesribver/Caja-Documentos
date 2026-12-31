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
    // todas las opciones están a la vista: sin menú para abrirlas
    assert.strictEqual(await pc.$$eval('.area-personal .chip', (c) => c.length), 7);
    assert.strictEqual(await pc.$$eval('.area-empresarial .chip', (c) => c.length), 7);
    assert.strictEqual(await pc.$('.chip.abrir'), null);
    await pc.click('.area-personal .chip:text-is("Salud")');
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
    await pc.click('.area-personal .chip:text-is("Documentación importante")');
    await pc.waitForFunction(() => document.getElementById('panel-titulo').textContent === 'Documentación importante');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("DNI compulsado"))');
    const t3 = await subir('dni', async () => { await pc.fill('#ac-titulo', 'DNI de César'); }, 'DNI de César');
    console.log('# tiempos (ms):', t1, t2, t3);

    // 4) Cada opción de Personal con apartados fijos, abriéndola y entrando en su primer apartado
    const opciones = [['Deudas', 'Financieras'], ['Compras personales', 'Ocio'], ['Educación', 'Personal'], ['% Repartición de bienes', 'Hijos']];
    for (const [opcion, apartado] of opciones) {
      await pc.click('.area-personal .chip:text-is("' + opcion + '")');
      await pc.waitForFunction((o) => document.getElementById('panel-titulo').textContent === o, opcion);
      await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("' + apartado + '"))');
      await subir('doc-' + apartado.toLowerCase());
      // y otro más en el mismo apartado, justo después
      await subir('otro-' + apartado.toLowerCase());
    }
    // 4b) Presupuestos mensuales: solo el archivo, con su nombre puesto; sin «¿Qué son?» ni formulario; no suma
    await pc.click('.area-personal .chip:text-is("Presupuestos mensuales")');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Gasolina"))');
    await subir('presupuesto-gasolina', async () => {
      assert.ok(!(await pc.isVisible('#anadir-tipos')));
      assert.deepStrictEqual(await pc.$$eval('#anadir-campos input, #anadir-campos select, #anadir-campos textarea', (x) => x.map((e) => e.id)), ['ac-titulo']);
      assert.strictEqual(await pc.inputValue('#ac-titulo'), 'presupuesto-gasolina');
      // si se cambia a Salud vuelve su formulario, y al volver sigue siendo solo el archivo
      const opcion = '#anadir-ruta select[aria-label="Opción"]';
      await pc.selectOption(opcion, 'salud');
      assert.ok(await pc.isVisible('#anadir-tipos'));
      assert.ok(await pc.isVisible('#ac-proveedor'));
      await pc.selectOption(opcion, 'presupuestos');
      assert.ok(!(await pc.isVisible('#anadir-tipos')));
      await pc.selectOption('#anadir-ruta select[aria-label="Apartado, nivel 1"]', 'gasolina');
    });
    assert.strictEqual(await pc.textContent('#panel-totales'), '1 documento');
    // 5) Volver a Salud por su etiqueta y subir otro en Dental
    await pc.click('.area-personal .chip:text-is("Salud")');
    await pc.waitForFunction(() => document.getElementById('panel-titulo').textContent === 'Salud');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Dental"))');
    await subir('dentista');
    assert.strictEqual(await pc.textContent('#excel-error'), '', 'sin avisos de error');

    // 5b) Casillas y listas: un formulario propio para Deudas, con una casilla más
    await pc.click('#boton-organizar');
    await pc.waitForSelector('#dialogo-organizar[open]');
    // se abre en el apartado que se estaba viendo (Salud); se elige Deudas
    assert.strictEqual(await pc.textContent('#campos-titulo'), 'Casillas de: Salud');
    assert.strictEqual(await pc.$$eval('#campos-areas .chip', (c) => c.length), 14);
    // Presupuestos mensuales: sale con su única casilla (Nombre) y se le añade otra
    await pc.click('#campos-areas .chip:text-is("Presupuestos mensuales")');
    assert.deepStrictEqual(await pc.$$eval('#org-campos .nombre', (x) => x.map((e) => e.textContent)), ['Nombre']);
    await pc.click('#anadir-campo');
    await pc.fill('#campo-nombre', 'Límite');
    await pc.click('#campo-guardar');
    await pc.waitForSelector('#dialogo-campo', { state: 'hidden' });
    await pc.waitForFunction(() => document.getElementById('org-campos').textContent.includes('Límite'));
    await pc.click('#campos-areas .chip:text-is("Deudas")');
    assert.strictEqual(await pc.textContent('#campos-titulo'), 'Casillas de: Deudas');
    await pc.click('#anadir-campo');
    await pc.fill('#campo-nombre', 'Acreedor');
    await pc.click('#campo-guardar');
    await pc.waitForSelector('#dialogo-campo', { state: 'hidden' });
    await pc.waitForFunction(() => document.getElementById('org-campos').textContent.includes('Acreedor'));
    // los demás apartados no cambian
    await pc.click('#campos-areas .chip:text-is("Salud")');
    assert.ok(!(await pc.textContent('#org-campos')).includes('Acreedor'));
    // copiar las de Deudas a Donativos, y borrar allí una casilla
    await pc.click('#campos-areas .chip:text-is("Deudas")');
    await pc.click('#campos-copiar');
    await pc.check('#copiar-lista input[value="donativos"]');
    await pc.click('#copiar-aceptar');
    await pc.waitForSelector('#dialogo-copiar', { state: 'hidden' });
    await pc.click('#campos-areas .chip:text-is("Donativos")');
    assert.ok((await pc.textContent('#org-campos')).includes('Acreedor'));
    pc.once('dialog', (d) => d.accept());
    await pc.click('#org-campos li:has-text("Acreedor") button:text-is("Borrar")');
    await pc.waitForFunction(() => !document.getElementById('org-campos').textContent.includes('Acreedor'));
    await pc.click('#cerrar-organizar');
    // Presupuestos mensuales: apartado nuevo con el + (no puede llamarse como uno que ya hay) y su casilla al subir
    await pc.click('.area-personal .chip:text-is("Presupuestos mensuales")');
    await pc.click('#panel-bloques .bloque-mas');
    await pc.fill('#apartado-nombre', 'gasolina');
    await pc.click('#apartado-aceptar');
    await pc.waitForFunction(() => /Ya hay uno/.test(document.getElementById('apartado-error').textContent));
    await pc.fill('#apartado-nombre', 'Gimnasio');
    await pc.click('#apartado-aceptar');
    await pc.waitForSelector('#dialogo-apartado', { state: 'hidden' });
    await pc.click('#panel-bloques .bloque-nombre:text-is("Gimnasio")');
    assert.strictEqual(await pc.$$eval('#panel-bloques .bloque-tarjeta', (x) => x.length), 11);
    await subir('presupuesto-gimnasio', async () => {
      assert.strictEqual(await pc.inputValue('#ac-titulo'), 'presupuesto-gimnasio');
      await pc.fill('#ac-x-limite', '50');
    });
    // Donativos: apartado nuevo con + y gestión que no se guarda sin sus dos documentos
    await pc.click('.area-empresarial .chip:text-is("Donativos")');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Donativos ofrecidos")) .apartado-mas');
    await pc.fill('#apartado-nombre', 'Becas');
    await pc.click('#apartado-aceptar');
    await pc.waitForFunction(() => /Ya hay uno/.test(document.getElementById('apartado-error').textContent));
    await pc.fill('#apartado-nombre', 'Parroquia');
    await pc.click('#apartado-aceptar');
    await pc.waitForSelector('#dialogo-apartado', { state: 'hidden' });
    await pc.click('#panel-bloques .apartado-chip:text-is("Parroquia")');
    await subir('donativo', async () => {
      await pc.click('#anadir-guardar');
      assert.match(await pc.textContent('#anadir-error'), /DUE DILIGENCE, DESCARGO DE RESPONSABILIDAD/);
      for (const n of ['DUE DILIGENCE', 'DESCARGO DE RESPONSABILIDAD']) {
        await pc.setInputFiles('#anadir-requeridos .requerido[data-nombre="' + n + '"] input', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 ' + n) });
      }
    });
    await pc.waitForFunction(() => /📎/.test(document.body.textContent));
    // en Deudas sale la casilla; en Salud, no
    await pc.click('.area-personal .chip:text-is("Deudas")');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Financieras"))');
    await subir('prestamo', async () => {
      await pc.fill('#ac-x-acreedor', 'Banco Pichincha');
    });
    await pc.click('.area-personal .chip:text-is("Salud")');
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Médico"))');
    await subir('receta-otra', async () => {
      assert.strictEqual(await pc.$('#ac-x-acreedor'), null, 'Salud no tiene la casilla de Deudas');
    });

    // 6) Organización financiera cuentas bancarias: una cuenta (con su número entero) con una tarjeta de pago
    await pc.click('.area-empresarial .chip:text-is("Organización financiera cuentas bancarias")');
    // dentro, el título dice solo «Cuentas bancarias»
    await pc.waitForFunction(() => document.getElementById('panel-titulo').textContent === 'Cuentas bancarias');
    await pc.click('#panel-bloques .bloque-mas');
    await pc.waitForSelector('#dialogo-apartado[open]');
    assert.strictEqual(await pc.textContent('#apartado-titulo'), 'Nueva cuenta');
    await pc.fill('#bloque-pais', 'España');
    await pc.fill('#bloque-banco', 'BBVA');
    await pc.fill('#bloque-numero', 'ES12 0000 1111 2222 3333 4455');
    await pc.fill('#bloque-empresa', 'Casa Lola');
    await pc.click('#apartado-aceptar');
    await pc.waitForSelector('#dialogo-apartado', { state: 'hidden' });
    await pc.waitForSelector('#panel-bloques .bloque-nombre:text-is("BBVA · ES12 0000 1111 2222 3333 4455")');
    assert.strictEqual(await pc.textContent('#panel-bloques .bloque-datos'), 'España · Casa Lola');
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
    await pc.click('.area-empresarial .chip:text-is("Proyectos")');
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
