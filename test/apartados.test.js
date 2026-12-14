'use strict';
// Personal / Empresarial: opciones de cada proyecto, apartados propios y dónde va cada documento.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../public/shared/catalogo.js');

test('catálogo: áreas, apartados fijos, lados y apartados propios', () => {
  assert.deepStrictEqual(C.AREAS.map((a) => a.nombre), ['Personal', 'Empresarial']);
  assert.ok(C.AREAS[0].opciones.includes('proyectos-personales'));
  assert.deepStrictEqual(C.AREAS[1].opciones, ['org-financiera', 'org-empresarial', 'inversiones']);
  assert.ok(C.rutaValida({}, { opcion: 'salud', partes: ['medico'] }));
  assert.strictEqual(C.rutaValida({}, { opcion: 'salud', partes: [] }), null, 'hace falta el apartado');
  assert.strictEqual(C.rutaValida({}, { opcion: 'donativos', partes: ['donativos-ofrecidos'] }), null, 'falta el apartado dentro del lado');
  const p = { arboles: {
    inversiones: [{ id: 'f', nombre: 'Fondo A', tipo: 'capital', hijos: [{ id: 'inversion', nombre: 'Inversión', fijo: true, hijos: [] }, { id: 'beneficio', nombre: 'Beneficio', fijo: true, hijos: [] }] }],
    'org-empresarial': [{ id: 'e', nombre: 'Casa Lola', tipo: 'sl', hijos: [] }] } };
  assert.strictEqual(C.rutaValida(p, { opcion: 'inversiones', partes: ['f'] }), null, 'en Inversiones hace falta Inversión o Beneficio');
  assert.deepStrictEqual(C.nombres(p, { opcion: 'inversiones', partes: ['f', 'beneficio'] }), ['Inversiones', 'Fondo A (Capital)', 'Beneficio']);
  assert.ok(C.rutaValida(p, { opcion: 'inversiones', partes: ['f', 'beneficio'] }));
  assert.ok(C.rutaValida(p, { opcion: 'org-empresarial', partes: ['e'] }), 'los documentos pueden ir en la empresa');
  assert.deepStrictEqual(C.nombres(p, { opcion: 'org-empresarial', partes: ['e'] }), ['Organización empresarial', 'Casa Lola (SL)']);
});

test('API: abrir opciones, crear apartados propios y borrar con contraseña', async () => {
  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-apartados-'));
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0, puertoEnlaces: 0 });
  try {
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const cab = { 'X-Caja-Llave': llave, 'Content-Type': 'application/json' };
    const post = (ruta, json) => fetch(s.origenPanel + ruta, { method: 'POST', headers: cab, body: JSON.stringify(json || {}) });
    const org = async () => (await (await fetch(s.origenPanel + '/api/estado', { headers: cab })).json()).organizacion;
    const docs = async () => (await (await fetch(s.origenPanel + '/api/documentos', { headers: cab })).json()).documentos;
    assert.strictEqual((await post('/api/crear', { contrasena: 'contraseña-segura' })).status, 200);
    const p = (await org()).proyectos[0];
    assert.deepStrictEqual(p.abiertas, []);

    // Abrir Salud
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/abrir', { opcion: 'salud' })).status, 200);
    assert.deepStrictEqual((await org()).proyectos[0].abiertas, ['salud']);
    // En Salud los apartados son fijos
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'salud', nombre: 'Otro' })).status, 400);

    // Organización financiera: un apartado propio trae Ingresos y Gastos dentro
    const discos = await (await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'org-financiera', nombre: 'Discos Manolo SL', tipo: 'sl' })).json();
    const arbol = (await org()).proyectos[0].arboles['org-financiera'];
    assert.deepStrictEqual(arbol[0].hijos.map((h) => h.nombre), ['Ingresos', 'Gastos']);
    const tienda = await (await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'org-financiera', ruta: [discos.id, 'ingresos'], nombre: 'Tienda' })).json();
    assert.deepStrictEqual(tienda.ruta, [discos.id, 'ingresos', tienda.id]);
    // nombres repetidos no
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'org-financiera', ruta: [discos.id, 'ingresos'], nombre: 'tienda' })).status, 400);
    // máximo tres niveles propios
    const n2 = await (await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'proyectos-personales', nombre: 'Casa' })).json();
    const n3 = await (await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'proyectos-personales', ruta: n2.ruta, nombre: 'Reforma' })).json();
    const n4 = await (await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'proyectos-personales', ruta: n3.ruta, nombre: 'Cocina' })).json();
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'proyectos-personales', ruta: n4.ruta, nombre: 'Más' })).status, 400);
    // Organización empresarial: cada empresa es un bloque con su tipo (SL, Holding…)
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'org-empresarial', nombre: 'Sin tipo' })).status, 400, 'hace falta el tipo');
    const emp = await (await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'org-empresarial', nombre: 'Casa Lola', tipo: 'sl' })).json();
    const pizz = await (await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'org-empresarial', nombre: 'Pizzería Pepe', tipo: 'sl' })).json();
    await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'org-empresarial', ruta: emp.ruta, nombre: 'Barcelona' });
    let empresas = (await org()).proyectos[0].arboles['org-empresarial'];
    assert.deepStrictEqual(empresas.map((e) => [e.nombre, e.tipo, e.hijos.length]), [['Casa Lola', 'sl', 1], ['Pizzería Pepe', 'sl', 0]], 'cada empresa por separado');
    // cambiar el tipo
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/apartados/renombrar', { opcion: 'org-empresarial', ruta: pizz.ruta, nombre: 'Pizzería Pepe', tipo: 'holding' })).status, 200);
    empresas = (await org()).proyectos[0].arboles['org-empresarial'];
    assert.strictEqual(empresas[1].tipo, 'holding');
    // Inversiones: cada inversión trae Inversión y Beneficio dentro
    const fondo = await (await post('/api/proyectos/' + p.id + '/apartados', { opcion: 'inversiones', nombre: 'Fondo A', tipo: 'capital' })).json();
    const arbInv = (await org()).proyectos[0].arboles.inversiones;
    assert.deepStrictEqual(arbInv[0].hijos.map((h) => h.nombre), ['Inversión', 'Beneficio']);
    assert.ok(C.rutaValida((await org()).proyectos[0], { opcion: 'inversiones', partes: [...fondo.ruta, 'beneficio'] }));
    // cambiar el nombre
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/apartados/renombrar', { opcion: 'proyectos-personales', ruta: n3.ruta, nombre: 'Obra' })).status, 200);

    // Un documento en Discos Manolo SL › Ingresos › Tienda (la opción se abre sola)
    const ruta = { opcion: 'org-financiera', partes: tienda.ruta };
    const datos = { nombre: 'Factura', tipo: 'factura-emitida', fecha: '2026-12-01', mime: 'application/pdf', proyecto: p.id, ruta };
    const r = await fetch(s.origenPanel + '/api/anadir', { method: 'POST', headers: { 'X-Caja-Llave': llave, 'X-Caja-Datos': encodeURIComponent(JSON.stringify(datos)), 'Content-Type': 'application/octet-stream' }, body: Buffer.from('%PDF-1.4 prueba') });
    assert.strictEqual(r.status, 200);
    const [doc] = await docs();
    assert.deepStrictEqual(doc.ruta, ruta);
    assert.ok((await org()).proyectos[0].abiertas.includes('org-financiera'));

    // Cambiar el documento de sitio: a un apartado que no admite documentos, no
    assert.strictEqual((await post('/api/documento/' + doc.id + '/datos', { ruta: { opcion: 'org-financiera', partes: [discos.id] }, campos: {} })).status, 400);

    // Borrar «Discos Manolo SL» con documentos: pide la contraseña y manda el documento a la Papelera
    const sin = await post('/api/proyectos/' + p.id + '/apartados/borrar', { opcion: 'org-financiera', ruta: [discos.id] });
    assert.strictEqual(sin.status, 403);
    assert.strictEqual((await sin.json()).necesitaContrasena, true);
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/apartados/borrar', { opcion: 'org-financiera', ruta: [discos.id], contrasena: 'mala' })).status, 403);
    const ok = await (await post('/api/proyectos/' + p.id + '/apartados/borrar', { opcion: 'org-financiera', ruta: [discos.id], contrasena: 'contraseña-segura' })).json();
    assert.strictEqual(ok.aPapelera, 1);
    assert.strictEqual((await docs()).length, 0);
    assert.ok(fs.readdirSync(path.join(carpeta, 'Papelera')).some((f) => f.startsWith(doc.id)));
    assert.deepStrictEqual((await org()).proyectos[0].arboles['org-financiera'], []);
    // vacío: se borra sin contraseña
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/apartados/borrar', { opcion: 'proyectos-personales', ruta: n2.ruta })).status, 200);
  } finally {
    await s.cerrar();
  }
});
