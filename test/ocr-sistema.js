'use strict';
// Se ejecuta en GitHub en un Mac y un Windows de verdad: lee el ticket de ejemplo
// con el lector de texto del sistema y comprueba que salen los datos.
const fs = require('fs');
const path = require('path');
const OCR = require('../src/ocr');
const Reglas = require('../src/reglas');
const IA = require('../src/ia');

(async () => {
  await IA.probar({ proveedor: 'rapida' });
  console.log('Probar: OK');
  const texto = await OCR.leerImagen(fs.readFileSync(path.join(__dirname, 'fixtures', 'ticket.png')));
  console.log('--- Texto leído ---\n' + texto + '\n-------------------');
  const d = Reglas.extraer(texto, '');
  console.log(d);
  const fallos = [];
  if (d.total !== 12.5) fallos.push('total');
  if (d.fecha !== '2026-10-14') fallos.push('fecha');
  if (d.nif !== 'B12345678') fallos.push('nif');
  if (!/FERRETER/i.test(d.proveedor)) fallos.push('proveedor');
  if (fallos.length) { console.error('No se ha leído bien: ' + fallos.join(', ')); process.exit(1); }
  console.log('Lectura rápida: OK');
})().catch((e) => { console.error(e, e.detalle || ''); process.exit(1); });
