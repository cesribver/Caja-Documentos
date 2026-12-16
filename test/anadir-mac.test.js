'use strict';
// Subir un documento desde el ordenador dentro de un apartado: tiene que verse al momento,
// sin cambiar de apartado (también si su fecha es de otro año o va a Documentación).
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
    // 3) En Documentación
    await pc.click('#panel-bloques .bloque-tarjeta:has-text("Documentación")');
    const t3 = await subir('seguro', async () => { await pc.fill('#ac-titulo', 'Póliza Sanitas'); }, 'Póliza Sanitas');
    console.log('# tiempos (ms):', t1, t2, t3);

    // 4) Cada opción de Personal con apartados fijos, abriéndola y entrando en su primer apartado
    const opciones = [['Deudas', 'Financieras'], ['Compras personales', 'Vivienda'], ['Educación', 'Personal'], ['% Repartición de bienes', 'Hijos']];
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
    await pc.click('#panel-bloques .bloque-tarjeta:has(.bloque-nombre:text-is("Dental"))');
    await subir('dentista');
    assert.strictEqual(await pc.textContent('#excel-error'), '', 'sin avisos de error');
    assert.deepStrictEqual(errores, []);
  } finally {
    await navegador.close();
    await s.cerrar();
  }
});
