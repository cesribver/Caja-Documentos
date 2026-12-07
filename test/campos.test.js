'use strict';
// Casillas y listas configurables: se crean en el ordenador y el móvil las recibe.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Campos = require('../public/shared/campos.js');

test('limpiar respeta los tipos de casilla que define la caja', () => {
  const casillas = [
    { clave: 'a', tipo: 'texto' }, { clave: 'b', tipo: 'numero' }, { clave: 'c', tipo: 'fecha' },
    { clave: 'd', tipo: 'lista', lista: 'x' }, { clave: 'importe', tipo: 'euros' }
  ];
  const l = Campos.limpiar({ a: 'hola', b: '3,5', c: '2026-12-07', d: 'abc123', importe: '12,50', otra: 'no' }, casillas);
  assert.deepStrictEqual([l.a, l.b, l.c, l.d, l.importe, l.otra], ['hola', 3.5, '2026-12-07', 'abc123', 12.5, undefined]);
  assert.strictEqual(Campos.limpiar({ c: 'ayer' }, casillas).c, '');
  assert.strictEqual(Campos.claveNueva('Nº de obra', ['x-n-de-obra']), 'x-n-de-obra-2');
});

test('crear listas y casillas por la API', async () => {
  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-campos-'));
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0 });
  try {
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const cab = { 'X-Caja-Llave': llave, 'Content-Type': 'application/json' };
    const post = (ruta, json) => fetch(s.origenPanel + ruta, { method: 'POST', headers: cab, body: JSON.stringify(json || {}) });
    const estado = async () => (await (await fetch(s.origenPanel + '/api/estado', { headers: cab })).json()).organizacion;
    assert.strictEqual((await post('/api/crear', { contrasena: 'contraseña-segura' })).status, 200);

    // Una lista nueva, con opciones
    const lista = await (await post('/api/listas', { nombre: 'Proveedores' })).json();
    const op = await (await post('/api/listas/' + lista.id + '/opciones', { nombre: 'Ferretería López' })).json();
    const repetida = await (await post('/api/listas/' + lista.id + '/opciones', { nombre: 'ferretería lópez' })).json();
    assert.strictEqual(repetida.id, op.id, 'no se repiten las opciones');

    // Una casilla de tipo lista que usa esa lista (y también «Métodos de pago» en otra)
    const campo = await (await post('/api/campos', { etiqueta: 'Proveedor habitual', tipo: 'lista', lista: lista.id, requerida: true })).json();
    assert.strictEqual(campo.clave, 'x-proveedor-habitual');
    assert.strictEqual((await post('/api/campos', { etiqueta: 'Otra', tipo: 'lista', lista: 'no-existe' })).status, 400);
    assert.strictEqual((await post('/api/campos', { etiqueta: 'Fecha de entrega', tipo: 'fecha' })).status, 200);

    // No se puede borrar una lista que usa una casilla
    assert.strictEqual((await post('/api/listas/' + lista.id + '/borrar')).status, 400);

    let o = await estado();
    assert.deepStrictEqual(o.campos.slice(-2).map((c) => c.etiqueta), ['Proveedor habitual', 'Fecha de entrega']);
    assert.ok(o.campos.find((c) => c.clave === campo.clave).requerida);
    assert.deepStrictEqual(o.listas[0].opciones.map((x) => x.nombre), ['Ferretería López']);

    // Reordenar y quitar
    await post('/api/campos/' + campo.clave + '/mover', { direccion: 'abajo' });
    o = await estado();
    assert.strictEqual(o.campos[o.campos.length - 1].clave, campo.clave);
    await post('/api/campos/' + campo.clave + '/borrar');
    assert.strictEqual((await post('/api/listas/' + lista.id + '/borrar')).status, 200);
    o = await estado();
    assert.strictEqual(o.listas.length, 0);
    assert.ok(!o.campos.some((c) => c.clave === campo.clave));
  } finally {
    await s.cerrar();
  }
});
