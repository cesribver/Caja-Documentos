'use strict';
// Documentos que llegan por Proton Drive: el móvil comparte un PDF con los datos dentro.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fotosAPdf, ponerDatosEnPdf } = require('../public/m/pdf.js');

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

test('el PDF del móvil lleva los datos dentro', () => {
  const pdf = fotosAPdf([{ bytes: JPEG, ancho: 10, alto: 10 }], { v: 1, id: 'a'.repeat(32) });
  const texto = Buffer.from(pdf).toString('latin1');
  const m = /\/Subject \(DocuBox:([A-Za-z0-9_-]+)\)/.exec(texto);
  assert.ok(m);
  assert.strictEqual(JSON.parse(Buffer.from(m[1], 'base64url').toString()).id, 'a'.repeat(32));
  // y también se pueden añadir a un PDF que ya existe
  const otro = ponerDatosEnPdf(fotosAPdf([{ bytes: JPEG, ancho: 10, alto: 10 }]), { v: 1, id: 'b'.repeat(32) });
  assert.ok(otro && /\/Subject \(DocuBox:/.test(Buffer.from(otro).toString('latin1')));
});

test('DocuBox importa los PDF de la carpeta de Proton Drive', async () => {
  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-proton-'));
  const proton = fs.mkdtempSync(path.join(os.tmpdir(), 'proton-drive-'));
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0 });
  try {
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const cab = { 'X-Caja-Llave': llave, 'Content-Type': 'application/json' };
    const post = (ruta, json) => fetch(s.origenPanel + ruta, { method: 'POST', headers: cab, body: JSON.stringify(json || {}) });
    assert.strictEqual((await post('/api/crear', { contrasena: 'contraseña-segura' })).status, 200);
    // la copia del Excel va a una carpeta y lo del móvil llega a otra
    assert.strictEqual((await post('/api/excel/copia', { ruta: proton, subcarpeta: true })).status, 200);
    const entrada = path.join(proton, 'Del móvil');
    fs.mkdirSync(entrada, { recursive: true });
    assert.strictEqual((await post('/api/proton/carpeta', { ruta: entrada })).status, 200);

    const id = 'c'.repeat(32);
    const pdf = fotosAPdf([{ bytes: JPEG, ancho: 10, alto: 10 }], { v: 1, id, fecha: '2026-11-20', proyecto: 'general', tipo: 'factura', nombre: 'Ferretería 20/11/2026', campos: { proveedor: 'Ferretería López', importe: '12,50' }, extras: 1 });
    fs.writeFileSync(path.join(entrada, 'Ferretería 20-11-2026 cccccc.pdf'), pdf);
    fs.writeFileSync(path.join(proton, 'otro-pdf-cualquiera.pdf'), fotosAPdf([{ bytes: JPEG, ancho: 10, alto: 10 }]));
    // un documento extra llega antes que su principal: se espera
    fs.writeFileSync(path.join(entrada, 'DocuBox-adj-' + id + '-1-contrato.pdf'), fotosAPdf([{ bytes: JPEG, ancho: 10, alto: 10 }]));

    const r = await (await post('/api/importar-proton')).json();
    assert.strictEqual(r.importados, 2, 'el principal y su otro documento');
    assert.deepStrictEqual(fs.readdirSync(entrada).filter((f) => f.endsWith('.pdf')), [], 'se borran de Proton Drive una vez importados');
    assert.ok(fs.existsSync(path.join(proton, 'otro-pdf-cualquiera.pdf')), 'no toca los PDF que no son de DocuBox');

    const docs = await (await fetch(s.origenPanel + '/api/documentos', { headers: cab })).json();
    const lista = docs.documentos || docs;
    assert.strictEqual(lista.length, 1);
    assert.strictEqual(lista[0].campos.proveedor, 'Ferretería López');
    assert.strictEqual(lista[0].campos.importe, 12.5);
    assert.strictEqual((await (await post('/api/importar-proton')).json()).importados, 0, 'no se importa dos veces');
  } finally {
    await s.cerrar();
  }
});

test('DocuBox encuentra Proton Drive solo, sin configurar nada', async () => {
  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-proton2-'));
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-'));
  const proton = path.join(casa, 'Library', 'CloudStorage', 'ProtonDrive-cesar@proton.me-folder');
  fs.mkdirSync(proton, { recursive: true });
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0, casa });
  try {
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const cab = { 'X-Caja-Llave': llave, 'Content-Type': 'application/json' };
    const post = (ruta, json) => fetch(s.origenPanel + ruta, { method: 'POST', headers: cab, body: JSON.stringify(json || {}) });
    assert.strictEqual((await post('/api/crear', { contrasena: 'contraseña-segura' })).status, 200);
    // uno en la raíz de Proton Drive y otro en la carpeta DocuBox
    fs.writeFileSync(path.join(proton, 'Uno.pdf'), fotosAPdf([{ bytes: JPEG, ancho: 10, alto: 10 }], { v: 1, id: 'd'.repeat(32), fecha: '2026-12-01', tipo: 'factura', nombre: 'Uno', campos: {} }));
    const r1 = await (await post('/api/importar-proton')).json();
    assert.strictEqual(r1.importados, 1);
    assert.ok(fs.existsSync(path.join(proton, 'DocuBox')), 'crea la carpeta DocuBox en Proton Drive');
    fs.writeFileSync(path.join(proton, 'DocuBox', 'Dos.pdf'), fotosAPdf([{ bytes: JPEG, ancho: 10, alto: 10 }], { v: 1, id: 'e'.repeat(32), fecha: '2026-12-02', tipo: 'factura', nombre: 'Dos', campos: {} }));
    assert.strictEqual((await (await post('/api/importar-proton')).json()).importados, 1);
    // y en una carpeta dentro de DocuBox (DocuBox › docs movil), sin tocar lo que no sea suyo
    const dentro = path.join(proton, 'DocuBox', 'docs movil');
    fs.mkdirSync(dentro);
    fs.writeFileSync(path.join(dentro, 'ajeno.pdf'), '%PDF-1.4 otro');
    fs.writeFileSync(path.join(dentro, 'Tres.pdf'), fotosAPdf([{ bytes: JPEG, ancho: 10, alto: 10 }], { v: 1, id: 'f'.repeat(32), fecha: '2026-12-03', tipo: 'factura', nombre: 'Tres', campos: {} }));
    assert.strictEqual((await (await post('/api/importar-proton')).json()).importados, 1);
    assert.deepStrictEqual(fs.readdirSync(dentro), ['ajeno.pdf']);
  } finally {
    await s.cerrar();
  }
});
