'use strict';
// Personal / Empresarial: opciones, apartados fijos y propios, cuentas, empresas, billeteras y proyectos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../public/shared/catalogo.js');

test('catálogo: áreas, opciones y apartados como en el plan', () => {
  assert.deepStrictEqual(C.AREAS.map((a) => a.nombre), ['Personal', 'Empresarial']);
  assert.deepStrictEqual(C.AREAS[0].opciones.map((o) => C.OPCIONES[o].nombre), ['Deudas', 'Compras personales', 'Salud', 'Educación', '% Repartición de bienes', 'Documentación importante', 'Presupuestos mensuales']);
  assert.deepStrictEqual(C.AREAS[1].opciones.map((o) => C.OPCIONES[o].nombre), ['Organización financiera cuentas bancarias', 'Organización empresarial', 'Documentación importante', 'Donativos', 'Inversiones', 'Proyectos', 'Asesorías']);
  assert.ok(C.OPCIONES.compras.apartados.some((a) => a.nombre === 'Ocio'));
  assert.deepStrictEqual(C.OPCIONES['doc-personal'].apartados.map((a) => a.nombre), ['Antecedentes', 'Pasaporte compulsado', 'DNI compulsado', 'Carnet de conducir', 'Billeteras cripto', 'Información personal']);
  assert.strictEqual(C.OPCIONES.presupuestos.apartados.length, 10);
  assert.ok(C.rutaValida({}, { opcion: 'salud', partes: ['medico'] }));
  assert.strictEqual(C.rutaValida({}, { opcion: 'salud', partes: [] }), null, 'hace falta el apartado');
  assert.strictEqual(C.rutaValida({}, { opcion: 'donativos', partes: ['donativos-ofrecidos'] }), null, 'falta el apartado dentro del lado');
  // Documentación: solo en sus opciones (Documentación importante, Organización empresarial, Proyectos)
  assert.deepStrictEqual(C.opcionesPara('documentacion').sort(), ['doc-personal', 'presupuestos', 'org-empresarial', 'doc-empresarial', 'proyectos', 'asesorias'].sort());
  assert.deepStrictEqual(C.OPCIONES.asesorias.apartados.map((a) => a.nombre), ['Legal', 'Financiera', 'Comercial', 'Administrativa']);
  assert.ok(C.rutaValida({}, { opcion: 'asesorias', partes: ['legal'] }));
  assert.ok(!C.opcionesPara('ticket').includes('proyectos'));
  // Presupuestos mensuales: solo se sube el archivo, sea cual sea el tipo; siempre es Documentación
  assert.deepStrictEqual(Object.keys(C.OPCIONES).filter(C.sinFormulario), require('../public/shared/campos.js').SIN_FORMULARIO);
  assert.ok(C.admiteTipo('presupuestos', 'ticket'));
  // y a sus apartados fijos se les suman los propios
  const conPropio = { arboles: { presupuestos: [{ id: 'g1', nombre: 'Gimnasio', hijos: [] }] } };
  assert.deepStrictEqual(C.arbol('presupuestos', conPropio).slice(-2).map((n) => [n.nombre, n.propio, n.colgable, n.admiteHijos]), [['Efectivo', false, true, false], ['Gimnasio', true, true, false]]);
  assert.ok(C.rutaValida(conPropio, { opcion: 'presupuestos', partes: ['g1'] }));
  // todos los apartados admiten añadir más
  Object.keys(C.OPCIONES).forEach((o) => assert.ok(C.admitePropios(o), o));
  const mas = { arboles: {
    salud: [{ id: 's1', nombre: 'Óptica', hijos: [] }],
    donativos: [{ id: 'donativos-ofrecidos', fijo: true, hijos: [{ id: 'd1', nombre: 'Parroquia', hijos: [] }] }],
    proyectos: [{ id: 'p1', nombre: 'Viajes', hijos: [] }]
  } };
  assert.ok(C.rutaValida(mas, { opcion: 'salud', partes: ['s1'] }));
  assert.ok(C.rutaValida(mas, { opcion: 'donativos', partes: ['donativos-ofrecidos', 'd1'] }));
  assert.strictEqual(C.rutaValida(mas, { opcion: 'donativos', partes: ['donativos-recibidos', 'd1'] }), null);
  assert.strictEqual(C.bloqueDe('proyectos', mas, ['p1']), 'proyecto');
  assert.deepStrictEqual(C.requeridos('donativos'), ['DUE DILIGENCE', 'DESCARGO DE RESPONSABILIDAD']);
  assert.deepStrictEqual(C.requeridos('inversiones'), C.requeridos('donativos'));
  assert.deepStrictEqual(C.requeridos('salud'), []);
  assert.strictEqual(C.encajar({}, { opcion: 'presupuestos', partes: ['gasolina'] }, 'ticket').tipo, 'documentacion');
  assert.strictEqual(C.encajar({}, { opcion: 'proyectos', partes: ['x'] }, 'ticket').tipo, 'documentacion');
  assert.strictEqual(C.encajar({}, { opcion: 'salud', partes: ['medico'] }, 'documentacion').tipo, 'otro');

  const p = { arboles: {
    'org-financiera': [{ id: 'c', nombre: 'BBVA', datos: { pais: 'España', banco: 'BBVA', numero: 'ES12 0000 1111 2222 3333 4455', empresa: 'Casa Lola' }, hijos: [{ id: 'ingresos', nombre: 'Ingresos', fijo: true, hijos: [] }, { id: 'gastos', nombre: 'Gastos', fijo: true, hijos: [] }] }],
    'doc-personal': [{ id: 'billeteras-cripto', fijo: true, hijos: [{ id: 'w', nombre: 'Ledger', datos: { marca: 'Ledger', moneda: 'BTC' }, hijos: [] }] }],
    proyectos: [{ id: 'personales-futuros', fijo: true, hijos: [{ id: 'pr', nombre: 'Casa playa', hijos: [] }] }]
  } };
  // la cuenta se ve con su número; los documentos van en Ingresos o Gastos
  assert.deepStrictEqual(C.nombres(p, { opcion: 'org-financiera', partes: ['c', 'gastos'] }), ['Organización financiera cuentas bancarias', 'BBVA · ES12 0000 1111 2222 3333 4455', 'Gastos']);
  assert.strictEqual(C.rutaValida(p, { opcion: 'org-financiera', partes: ['c'] }), null);
  // billeteras y proyectos: dentro de su apartado fijo, que solo sirve para agruparlos
  assert.ok(C.rutaValida(p, { opcion: 'doc-personal', partes: ['billeteras-cripto', 'w'] }));
  assert.strictEqual(C.rutaValida(p, { opcion: 'doc-personal', partes: ['billeteras-cripto'] }), null);
  assert.ok(C.rutaValida(p, { opcion: 'doc-personal', partes: ['dni-compulsado'] }));
  assert.ok(C.rutaValida(p, { opcion: 'proyectos', partes: ['personales-futuros', 'pr'] }));
  assert.deepStrictEqual(C.camposDeBloque('doc-personal', p, ['billeteras-cripto']).map((c) => c.clave), ['marca', 'moneda', 'red', 'direccion', 'qr']);
  assert.deepStrictEqual(C.camposDeBloque('org-financiera', p, []).map((c) => c.clave), ['pais', 'banco', 'numero', 'empresa']);
  assert.strictEqual(C.bloqueDe('proyectos', p, ['personales-futuros']), 'proyecto');
});

test('API: cuentas con tarjetas, empresas, billeteras, proyectos y borrar con contraseña', async () => {
  const { crearServidores } = require('../src/server');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-apartados-'));
  const s = await crearServidores({ carpetaDocumentos: carpeta, puertoMovil: 0, puertoEnlaces: 0 });
  try {
    const llave = new URLSearchParams(new URL(s.direccionPanel).hash.slice(1)).get('llave');
    const cab = { 'X-Caja-Llave': llave, 'Content-Type': 'application/json' };
    const post = (ruta, json) => fetch(s.origenPanel + ruta, { method: 'POST', headers: cab, body: JSON.stringify(json || {}) });
    const org = async () => (await (await fetch(s.origenPanel + '/api/estado', { headers: cab })).json()).organizacion;
    const docs = async () => (await (await fetch(s.origenPanel + '/api/documentos', { headers: cab })).json()).documentos;
    const anadir = (d) => fetch(s.origenPanel + '/api/anadir', { method: 'POST', headers: { 'X-Caja-Llave': llave, 'X-Caja-Datos': encodeURIComponent(JSON.stringify(d)), 'Content-Type': 'application/octet-stream' }, body: Buffer.from('%PDF-1.4 prueba') });
    assert.strictEqual((await post('/api/crear', { contrasena: 'contraseña-segura' })).status, 200);
    const p = (await org()).proyectos[0];
    const base = '/api/proyectos/' + p.id + '/apartados';

    // Salud: además de los fijos se pueden añadir apartados (sin repetir nombre)
    assert.strictEqual((await post('/api/proyectos/' + p.id + '/abrir', { opcion: 'salud' })).status, 200);
    assert.strictEqual((await post(base, { opcion: 'salud', nombre: 'médico' })).status, 400);
    assert.strictEqual((await post(base, { opcion: 'salud', nombre: 'Óptica' })).status, 200);
    // Donativos: se añaden dentro de ofrecidos o recibidos, no sueltos
    assert.strictEqual((await post(base, { opcion: 'donativos', nombre: 'Parroquia' })).status, 400);
    assert.strictEqual((await post(base, { opcion: 'donativos', ruta: ['donativos-recibidos'], nombre: 'Parroquia' })).status, 200);

    // ---- Organización financiera: cuentas bancarias ----
    assert.strictEqual((await post(base, { opcion: 'org-financiera', datos: { pais: 'España' } })).status, 400, 'hace falta el banco');
    const cuenta = await (await post(base, { opcion: 'org-financiera', datos: { pais: 'España', banco: 'BBVA', numero: 'ES12 0000 1111 2222 3333 4455', empresa: 'Casa Lola' } })).json();
    let fin = (await org()).proyectos[0].arboles['org-financiera'];
    assert.deepStrictEqual(fin[0].hijos.map((h) => h.nombre), ['Ingresos', 'Gastos']);
    assert.strictEqual(fin[0].nombre, 'BBVA');
    assert.strictEqual(fin[0].datos.numero, 'ES12 0000 1111 2222 3333 4455', 'el número entero');
    // otra cuenta del mismo banco, con otro número: vale
    assert.strictEqual((await post(base, { opcion: 'org-financiera', datos: { banco: 'BBVA', numero: '9999 8888' } })).status, 200);
    // cambiar los datos de la cuenta
    assert.strictEqual((await post(base + '/renombrar', { opcion: 'org-financiera', ruta: cuenta.ruta, datos: { pais: 'Andorra', banco: 'BBVA', numero: 'AD12 3456', empresa: 'Casa Lola' } })).status, 200);
    fin = (await org()).proyectos[0].arboles['org-financiera'];
    assert.deepStrictEqual([fin[0].datos.pais, fin[0].datos.numero], ['Andorra', 'AD12 3456']);
    // tarjetas de pago de la cuenta: salen en «Método de pago»
    assert.strictEqual((await post('/api/pagos', { nombre: 'Visa', cuenta: cuenta.id, clase: 'credito' })).status, 400, 'faltan los 4 dígitos');
    const visa = await (await post('/api/pagos', { nombre: 'Visa BBVA', cuenta: cuenta.id, clase: 'debito', ultimos4: '1234', caduca: '08/29' })).json();
    assert.deepStrictEqual([visa.tipo, visa.clase, visa.caduca, visa.cuenta], ['tarjeta', 'debito', '08/29', cuenta.id]);
    const sub = await (await post(base, { opcion: 'org-financiera', ruta: [...cuenta.ruta, 'gastos'], nombre: 'Oficina' })).json();
    // un gasto en BBVA › Gastos › Oficina
    const rutaGasto = { opcion: 'org-financiera', partes: sub.ruta };
    assert.strictEqual((await anadir({ nombre: 'Factura', tipo: 'factura-recibida', fecha: '2026-12-01', mime: 'application/pdf', ruta: rutaGasto, campos: { pago: visa.id, importe: '30' } })).status, 200);
    const [gasto] = await docs();
    assert.deepStrictEqual(gasto.ruta, rutaGasto);
    // a la cuenta sin Ingresos/Gastos, no
    assert.strictEqual((await post('/api/documento/' + gasto.id + '/datos', { ruta: { opcion: 'org-financiera', partes: cuenta.ruta }, campos: {} })).status, 400);
    // borrar la cuenta: pide la contraseña, el gasto va a la Papelera y sus tarjetas desaparecen
    const sin = await post(base + '/borrar', { opcion: 'org-financiera', ruta: cuenta.ruta });
    assert.strictEqual(sin.status, 403);
    assert.strictEqual((await post(base + '/borrar', { opcion: 'org-financiera', ruta: cuenta.ruta, contrasena: 'mala' })).status, 403);
    assert.strictEqual((await (await post(base + '/borrar', { opcion: 'org-financiera', ruta: cuenta.ruta, contrasena: 'contraseña-segura' })).json()).aPapelera, 1);
    assert.strictEqual((await docs()).length, 0);
    assert.ok(!(await org()).pagos.some((x) => x.id === visa.id));

    // ---- Organización empresarial: empresas con tipo, país y función; solo documentación ----
    assert.strictEqual((await post(base, { opcion: 'org-empresarial', datos: { nombre: 'Sin tipo' } })).status, 400, 'hace falta el tipo');
    const emp = await (await post(base, { opcion: 'org-empresarial', tipo: 'sl', datos: { nombre: 'Casa Lola', pais: 'España', funcion: 'Restaurante' } })).json();
    assert.strictEqual((await post(base, { opcion: 'org-empresarial', ruta: emp.ruta, nombre: 'Barcelona' })).status, 400, 'las empresas no tienen apartados dentro');
    let empresas = (await org()).proyectos[0].arboles['org-empresarial'];
    assert.deepStrictEqual([empresas[0].nombre, empresas[0].tipo, empresas[0].datos.funcion], ['Casa Lola', 'sl', 'Restaurante']);
    // aunque llegue como factura, en una empresa es Documentación (formulario corto)
    assert.strictEqual((await anadir({ nombre: 'escritura.pdf', tipo: 'factura-recibida', fecha: '2026-03-01', mime: 'application/pdf', ruta: { opcion: 'org-empresarial', partes: emp.ruta }, campos: { titulo: 'Escritura de constitución', caduca: '2030-01-31', importe: '99' } })).status, 200);
    let escritura = (await docs()).find((d) => d.nombre === 'escritura.pdf');
    assert.strictEqual(escritura.tipo, 'documentacion');
    assert.deepStrictEqual(escritura.campos, { titulo: 'Escritura de constitución', caduca: '2030-01-31', notas: '' }, 'sin importes');
    // y un ticket en Salud no puede ser Documentación
    assert.strictEqual((await anadir({ nombre: 'receta.pdf', tipo: 'documentacion', fecha: '2026-03-02', mime: 'application/pdf', ruta: { opcion: 'salud', partes: ['medico'] } })).status, 200);
    assert.strictEqual((await docs()).find((d) => d.nombre === 'receta.pdf').tipo, 'otro');

    // ---- Documentación importante (Personal): billeteras cripto dentro de su apartado ----
    assert.strictEqual((await post(base, { opcion: 'doc-personal', nombre: 'Otro' })).status, 400, 'los apartados son fijos');
    assert.strictEqual((await post(base, { opcion: 'doc-personal', ruta: ['dni-compulsado'], nombre: 'Otro' })).status, 400, 'en el DNI no se crea nada');
    const qr = 'data:image/png;base64,iVBORw0KGgo=';
    const wallet = await (await post(base, { opcion: 'doc-personal', ruta: ['billeteras-cripto'], datos: { marca: 'Ledger', moneda: 'BTC', red: 'Bitcoin', direccion: 'bc1qxyz', qr } })).json();
    const dp = (await org()).proyectos[0].arboles['doc-personal'];
    assert.deepStrictEqual(dp.map((n) => [n.id, n.fijo, n.hijos.length]), [['billeteras-cripto', true, 1]]);
    assert.deepStrictEqual([dp[0].hijos[0].nombre, dp[0].hijos[0].datos.direccion, dp[0].hijos[0].datos.qr], ['Ledger', 'bc1qxyz', qr]);
    assert.deepStrictEqual(wallet.ruta, ['billeteras-cripto', wallet.id]);
    assert.strictEqual((await post(base, { opcion: 'doc-personal', ruta: wallet.ruta, nombre: 'Dentro' })).status, 400, 'una billetera no tiene apartados dentro');
    assert.strictEqual((await post(base, { opcion: 'doc-personal', ruta: ['billeteras-cripto'], datos: { marca: 'ledger' } })).status, 400, 'nombre repetido');
    // el QR de una dirección
    const imagen = (await (await post('/api/qr', { texto: 'bc1qxyz' })).json()).imagen;
    assert.match(imagen, /^data:image\/png;base64,/);

    // ---- Proyectos: dos apartados fijos y dentro, los proyectos con nombre (hasta 3 niveles) ----
    const casa = await (await post(base, { opcion: 'proyectos', ruta: ['personales-futuros'], nombre: 'Casa de la playa' })).json();
    const reforma = await (await post(base, { opcion: 'proyectos', ruta: casa.ruta, nombre: 'Reforma' })).json();
    const cocina = await (await post(base, { opcion: 'proyectos', ruta: reforma.ruta, nombre: 'Cocina' })).json();
    assert.strictEqual((await post(base, { opcion: 'proyectos', ruta: cocina.ruta, nombre: 'Más' })).status, 400);
    await post(base, { opcion: 'proyectos', ruta: ['info-y-directrices-de-proyectos-paquetes'], nombre: 'Paquete verano' });
    assert.strictEqual((await post(base + '/renombrar', { opcion: 'proyectos', ruta: reforma.ruta, nombre: 'Obra' })).status, 200);
    assert.strictEqual((await post(base + '/borrar', { opcion: 'proyectos', ruta: ['personales-futuros'] })).status, 400, 'los apartados fijos no se borran');
    assert.deepStrictEqual(C.nombres((await org()).proyectos[0], { opcion: 'proyectos', partes: reforma.ruta }), ['Proyectos', 'Personales/futuros', 'Casa de la playa', 'Obra']);

    // ---- Documentación importante (Empresarial): apartados con nombre ----
    const poderes = await (await post(base, { opcion: 'doc-empresarial', nombre: 'Poderes notariales' })).json();
    assert.ok(C.rutaValida((await org()).proyectos[0], { opcion: 'doc-empresarial', partes: poderes.ruta }));

    // ---- Inversiones: cada inversión trae Inversión y Beneficio ----
    await post(base, { opcion: 'inversiones', nombre: 'Fondo A', tipo: 'capital' });
    assert.deepStrictEqual((await org()).proyectos[0].arboles.inversiones[0].hijos.map((h) => h.nombre), ['Inversión', 'Beneficio']);

    // ---- Formularios por opción: Deudas con una casilla propia; las demás, el general ----
    const generalAntes = (await org()).campos.map((c) => c.clave);
    const acreedor = await (await post('/api/campos', { etiqueta: 'Acreedor', tipo: 'texto', opcion: 'deudas' })).json();
    let o = await org();
    assert.deepStrictEqual(o.campos.map((c) => c.clave), generalAntes, 'el general no cambia');
    assert.deepStrictEqual(o.camposPorOpcion.deudas.map((c) => c.clave), [...generalAntes, acreedor.clave]);
    await anadir({ nombre: 'prestamo.pdf', tipo: 'otro', fecha: '2026-04-01', mime: 'application/pdf', ruta: { opcion: 'deudas', partes: ['financieras'] }, campos: { [acreedor.clave]: 'Banco Pichincha', importe: '500' } });
    await anadir({ nombre: 'dentista.pdf', tipo: 'otro', fecha: '2026-04-02', mime: 'application/pdf', ruta: { opcion: 'salud', partes: ['dental'] }, campos: { [acreedor.clave]: 'No', importe: '60' } });
    const lista = await docs();
    assert.strictEqual(lista.find((d) => d.nombre === 'prestamo.pdf').campos[acreedor.clave], 'Banco Pichincha');
    assert.strictEqual(lista.find((d) => d.nombre === 'dentista.pdf').campos[acreedor.clave], undefined, 'Salud usa el general');
    // quitar una casilla en el de Deudas no toca el general
    assert.strictEqual((await post('/api/campos/' + generalAntes[0] + '/borrar', { opcion: 'deudas' })).status, 200);
    o = await org();
    assert.ok(!o.camposPorOpcion.deudas.some((c) => c.clave === generalAntes[0]));
    assert.ok(o.campos.some((c) => c.clave === generalAntes[0]));
    // una opción de documentación parte del formulario corto
    await post('/api/campos', { etiqueta: 'Notario', tipo: 'texto', opcion: 'asesorias' });
    assert.deepStrictEqual((await org()).camposPorOpcion.asesorias.map((c) => c.clave), ['titulo', 'caduca', 'notas', 'x-notario']);
    await post('/api/campos', { etiqueta: 'Límite', tipo: 'euros', opcion: 'presupuestos' });
    assert.deepStrictEqual((await org()).camposPorOpcion.presupuestos.map((c) => c.clave), ['titulo', 'x-limite']);
    // copiar las casillas de Deudas a Salud y Donativos: iguales, pero independientes
    assert.strictEqual((await post('/api/campos/copiar', { opcion: 'deudas', a: [] })).status, 400);
    assert.strictEqual((await post('/api/campos/copiar', { opcion: 'deudas', a: ['no-existe'] })).status, 400);
    assert.strictEqual((await post('/api/campos/copiar', { opcion: 'deudas', a: ['salud', 'donativos'] })).status, 200);
    o = await org();
    assert.deepStrictEqual(o.camposPorOpcion.salud, o.camposPorOpcion.deudas);
    assert.strictEqual((await post('/api/campos/' + acreedor.clave + '/borrar', { opcion: 'salud' })).status, 200);
    o = await org();
    assert.ok(!o.camposPorOpcion.salud.some((c) => c.clave === acreedor.clave));
    assert.ok(o.camposPorOpcion.deudas.some((c) => c.clave === acreedor.clave));
    assert.ok(o.camposPorOpcion.donativos.some((c) => c.clave === acreedor.clave));
    // con casillas propias en todos los apartados, el QR del móvil sigue cabiendo
    assert.strictEqual((await post('/api/campos/copiar', { opcion: 'deudas', a: Object.keys(C.OPCIONES).filter((x) => x !== 'deudas') })).status, 200);
    assert.strictEqual((await (await post('/api/emparejar')).json()).aviso, '');

    // si deja de ser Documentación… en una empresa no puede: sigue siendo Documentación
    assert.strictEqual((await post('/api/documento/' + escritura.id + '/tipo', { tipo: 'ticket' })).status, 200);
    escritura = (await docs()).find((d) => d.id === escritura.id);
    assert.strictEqual(escritura.tipo, 'documentacion');
  } finally {
    await s.cerrar();
  }
});
