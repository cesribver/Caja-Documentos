'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { extraer, importes, fechasDe } = require('../src/reglas');

test('importes y fechas', () => {
  assert.deepStrictEqual(importes('TOTAL   1.234,56 €'), [1234.56]);
  assert.deepStrictEqual(importes('IVA 21%   10,50'), [10.5]);
  assert.deepStrictEqual(importes('21,00 %'), []);
  assert.deepStrictEqual(fechasDe('Fecha: 05/03/2026 10:22'), ['2026-03-05']);
  assert.deepStrictEqual(fechasDe('12 de marzo de 2026'), ['2026-03-12']);
  assert.deepStrictEqual(fechasDe('2026-11-30'), ['2026-11-30']);
  assert.deepStrictEqual(fechasDe('31/02/2026'), []);
});

test('factura recibida', () => {
  const texto = [
    'FONTANERÍA GARCÍA S.L.',
    'C/ Mayor 12, 28001 Madrid',
    'CIF: B-12345678',
    'FACTURA Nº: F-2026/0153',
    'Fecha: 14/10/2026',
    'Cliente: César Pérez   NIF: 12345678Z',
    'Reparación grifo   1   80,00',
    'Base imponible   100,00',
    'IVA 21%   21,00',
    'TOTAL FACTURA   121,00 €'
  ].join('\n');
  const d = extraer(texto, '12345678Z');
  assert.deepStrictEqual(d, { tipo: 'factura-recibida', fecha: '2026-10-14', proveedor: 'FONTANERÍA GARCÍA S.L.', nif: 'B12345678', numero: 'F-2026/0153', base: 100, iva: 21, total: 121, importe: 121, pagoTipo: '', ultimos4: '' });
});

test('ticket de supermercado (IVA incluido, sin base)', () => {
  const texto = [
    'SUPERMERCADOS LA PLAZA',
    'NIF A28012345',
    'FACTURA SIMPLIFICADA 2026-001-778899',
    '03/12/26   18:41',
    'LECHE ENTERA   1,05',
    'PAN   0,90',
    'TOTAL (€)   12,35',
    'IVA 10%   BASE 11,23   CUOTA 1,12',
    'GRACIAS POR SU VISITA'
  ].join('\n');
  const d = extraer(texto, '');
  assert.strictEqual(d.tipo, 'ticket');
  assert.strictEqual(d.fecha, '2026-12-03');
  assert.strictEqual(d.proveedor, 'SUPERMERCADOS LA PLAZA');
  assert.strictEqual(d.nif, 'A28012345');
  assert.strictEqual(d.total, 12.35);
});

test('el NIF del usuario no se toma por el del proveedor', () => {
  const texto = ['Ferretería López', 'B87654321', 'Factura 2026-15', 'Fecha 01/12/2026', 'Cliente: César 12345678Z', 'Base 200,00', 'IVA 42,00', 'Total 242,00'].join('\n');
  const d = extraer(texto, '12345678z');
  assert.strictEqual(d.tipo, 'factura-recibida');
  assert.strictEqual(d.nif, 'B87654321');
  assert.deepStrictEqual([d.base, d.iva, d.total], [200, 42, 242]);
});

test('lo que no encuentra se queda vacío', () => {
  const d = extraer('hola\nesto no es una factura', '');
  assert.deepStrictEqual([d.fecha, d.nif, d.base, d.iva, d.total], [undefined, '', null, null, null]);
});
