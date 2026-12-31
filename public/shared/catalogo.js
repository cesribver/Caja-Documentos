/*
 * Dónde va cada documento: Opción › Apartado(s). Dos áreas: Personal y Empresarial.
 * Cada opción se «abre» al usarla (proyecto.abiertas) y desde entonces se ve con su color.
 * (Por dentro hay un solo «proyecto», el principal, que guarda lo abierto y los apartados.)
 *
 * Clases de opción:
 *   - apartados fijos:            Salud › Médico
 *   - con dos lados y apartados:  Donativos › Donativos ofrecidos › Becas
 *   - fijos con bloques propios:  Documentación importante › Billeteras cripto › Ledger BTC
 *                                 Proyectos › Personales/futuros › Casa de la playa
 *     (el apartado fijo lleva abierto: true; lo creado se guarda en proyecto.arboles[opcion] bajo
 *      un nodo { id: <id del fijo>, fijo: true, hijos: [...] })
 *   - libres (bloques propios, hasta 3 niveles):
 *       Organización financiera cuentas bancarias › BBVA · ES12 3456 … › Ingresos / Gastos › …
 *       Organización empresarial › Casa Lola (SL) › …
 *       Inversiones › Piso calle Mayor (Inmobiliaria) › Inversión / Beneficio › …
 *     Se guardan en proyecto.arboles[opcion] = [{ id, nombre, tipo?, datos?, tarjetas?, hijos }]
 *
 * Bloques con datos (camposBloque): cuentas (país, banco, nº de cuenta, empresa), empresas (país,
 * función), billeteras (moneda, red, dirección, QR). El campo con nombre: true es el nombre del bloque.
 *
 * soloDocumentos: opciones para documentación (sin importes ni totales): sus documentos son siempre
 * de tipo 'documentacion' (formulario corto) y los demás tipos van en las demás opciones.
 *
 * Un documento guarda ruta = { opcion: 'salud', partes: ['medico'] } (ids del camino).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CajaCatalogo = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var lista = function (nombres) {
    return nombres.map(function (n) {
      return { id: n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), nombre: n };
    });
  };
  var con = function (l, id, extra) { l.forEach(function (a) { if (a.id === id) Object.assign(a, extra); }); return l; };

  var TIPOS_EMPRESA = ['SL', 'SA', 'LLC', 'Holding', 'Fundación', 'Trust'];

  var AREAS = [
    { id: 'personal', nombre: 'Personal', opciones: ['deudas', 'compras', 'salud', 'educacion', 'reparto', 'doc-personal', 'presupuestos'] },
    { id: 'empresarial', nombre: 'Empresarial', opciones: ['org-financiera', 'org-empresarial', 'doc-empresarial', 'donativos', 'inversiones', 'proyectos', 'asesorias'] }
  ];

  var OPCIONES = {
    'deudas': { nombre: 'Deudas', color: '#D1453B', ampliable: true, apartados: lista(['Financieras', 'Personales', 'Del alma']) },
    'compras': { nombre: 'Compras personales', color: '#E08A1E', ampliable: true, apartados: lista(['Vivienda', 'Medios de transporte', 'Vestuario', 'Mobiliario', 'Hobbies y deportes', 'Accesorios de lujo', 'Ocio']) },
    'salud': { nombre: 'Salud', color: '#1F9D6B', ampliable: true, apartados: lista(['Médico', 'Dental', 'Terapéutico', 'Estético', 'Mental']) },
    'educacion': { nombre: 'Educación', color: '#2F6FD6', ampliable: true, apartados: lista(['Personal', 'Familia']) },
    'reparto': { nombre: '% Repartición de bienes', color: '#8B4FD1', ampliable: true, apartados: lista(['Hijos', 'Familia']) },
    'doc-personal': {
      nombre: 'Documentación importante', color: '#6B5B4B', soloDocumentos: true, ampliable: true,
      apartados: con(lista(['Antecedentes', 'Pasaporte compulsado', 'DNI compulsado', 'Carnet de conducir', 'Billeteras cripto', 'Información personal']), 'billeteras-cripto', {
        abierto: true, bloque: 'billetera', niveles: 1,
        camposBloque: [
          { clave: 'marca', etiqueta: 'Marca / nombre de la billetera', nombre: true },
          { clave: 'moneda', etiqueta: 'Moneda' },
          { clave: 'red', etiqueta: 'Red' },
          { clave: 'direccion', etiqueta: 'Dirección pública' },
          { clave: 'qr', etiqueta: 'Imagen del QR', tipo: 'imagen' }
        ]
      })
    },
    // se sube el presupuesto a su apartado, sin preguntar qué es: nombre y fecha, más las casillas que
    // añada el usuario. ampliable: a los apartados fijos se les suman los que cree él
    'presupuestos': { nombre: 'Presupuestos mensuales', color: '#B5832A', soloDocumentos: true, sinFormulario: true, ampliable: true, apartados: lista(['Servicios públicos', 'Servicios administrativos', 'Ocio', 'Gasolina', 'Mascotas', 'Teléfonos móviles', 'Internet', 'Salud', 'Educación', 'Efectivo']) },
    'org-financiera': {
      nombre: 'Organización financiera cuentas bancarias', titulo: 'Cuentas bancarias', color: '#5E8A1A', libre: true, bloque: 'cuenta', tarjetas: true,
      ladosPrimerNivel: lista(['Ingresos', 'Gastos']),
      camposBloque: [
        { clave: 'pais', etiqueta: 'País' },
        { clave: 'banco', etiqueta: 'Banco', nombre: true },
        { clave: 'numero', etiqueta: 'Nº de cuenta', enTitulo: true }, // sale junto al banco: «BBVA · ES12 …»
        { clave: 'empresa', etiqueta: 'Empresa a la que corresponde' }
      ]
    },
    'org-empresarial': {
      nombre: 'Organización empresarial', color: '#1E5F8C', libre: true, bloque: 'empresa', soloDocumentos: true, niveles: 1, // los documentos van en la empresa, sin apartados dentro
      tipos: lista(TIPOS_EMPRESA),
      camposBloque: [
        { clave: 'nombre', etiqueta: 'Nombre de la empresa', nombre: true },
        { clave: 'pais', etiqueta: 'País' },
        { clave: 'funcion', etiqueta: 'Función o para qué sirve' }
      ]
    },
    'doc-empresarial': { nombre: 'Documentación importante', color: '#4E5D6C', libre: true, bloque: 'apartado', soloDocumentos: true },
    'donativos': { nombre: 'Donativos', color: '#D6407A', ampliable: true, requeridos: ['DUE DILIGENCE', 'DESCARGO DE RESPONSABILIDAD'], lados: lista(['Donativos ofrecidos', 'Donativos recibidos']), apartados: lista(['Fundaciones/organizaciones', 'Familia/amigos', 'Persona con necesidad', 'Becas']) },
    'inversiones': { nombre: 'Inversiones', color: '#0E8C8C', libre: true, requeridos: ['DUE DILIGENCE', 'DESCARGO DE RESPONSABILIDAD'], bloque: 'inversión', tipos: lista(['Inmobiliaria/bienes raíces', 'Capital', 'Medios de transporte', 'Minerales', 'Tecnología', 'Commodities', 'Fiducias', 'Plataformas de alto rendimiento', 'Joyería y arte', 'Cuidado del medio']), ladosPrimerNivel: lista(['Inversión', 'Beneficio']) },
    'proyectos': {
      nombre: 'Proyectos', color: '#A0652E', soloDocumentos: true, ampliable: true,
      propios: { bloque: 'proyecto' }, // en los apartados que añada el usuario también se crean proyectos
      apartados: lista(['Personales/futuros', 'Info y directrices de proyectos/paquetes']).map(function (a) { return Object.assign(a, { abierto: true, bloque: 'proyecto', niveles: 3 }); })
    },
    'asesorias': { nombre: 'Asesorías', color: '#7A4E8C', soloDocumentos: true, ampliable: true, apartados: lista(['Legal', 'Financiera', 'Comercial', 'Administrativa']) }
  };

  var NIVELES_PROPIOS = 3; // niveles de apartados que crea el usuario (sin contar Ingresos/Gastos)

  function areaDe(opcion) {
    for (var i = 0; i < AREAS.length; i++) if (AREAS[i].opciones.indexOf(opcion) >= 0) return AREAS[i];
    return null;
  }

  var TIPO_DOC = 'documentacion';
  function soloDocumentos(opcion) { return !!(OPCIONES[opcion] && OPCIONES[opcion].soloDocumentos); }
  /** ¿Puede ir un documento de este tipo en esta opción? (Documentación ⇔ opciones de documentación) */
  function admiteTipo(opcion, tipo) { return sinFormulario(opcion) || soloDocumentos(opcion) === (tipo === TIPO_DOC); }
  /** Opciones donde solo se sube el archivo (Presupuestos mensuales): sin «¿Qué es?» y, de partida, solo con su nombre. */
  function sinFormulario(opcion) { return !!(OPCIONES[opcion] && OPCIONES[opcion].sinFormulario); }

  /** ¿Se pueden crear en el primer nivel? (opciones libres, y las fijas ampliables como Presupuestos mensuales) */
  function admiteEnRaiz(opcion) { var op = OPCIONES[opcion]; return !!(op && (op.libre || (op.ampliable && !op.lados))); }
  /** Archivos obligatorios de cada gestión en esta opción (Donativos e Inversiones). */
  function requeridos(opcion) { return (OPCIONES[opcion] && OPCIONES[opcion].requeridos) || []; }
  /** ¿Se pueden crear apartados propios en esta opción (en ella o dentro de un apartado fijo abierto)? */
  function admitePropios(opcion) {
    var op = OPCIONES[opcion];
    return !!(op && (admiteEnRaiz(opcion) || op.ampliable || (op.apartados || []).some(function (a) { return a.abierto; })));
  }
  function nombreTipo(opcion, tipo) {
    var op = OPCIONES[opcion], t = op && op.tipos && op.tipos.filter(function (x) { return x.id === tipo; })[0];
    return t ? t.nombre : '';
  }
  /** Últimos 4 dígitos de un número (de cuenta): «•••• 1234». */
  function oculto(numero) { var d = String(numero || '').replace(/\s+/g, ''); return d ? '•••• ' + d.slice(-4) : ''; }
  /** Nombre que se enseña de un bloque: el de una cuenta lleva su número. */
  function etiqueta(n) { return n.datos && n.datos.numero ? n.nombre + ' · ' + n.datos.numero : n.nombre; }

  /**
   * Árbol de apartados de una opción. Cada nodo:
   * { id, nombre, etiqueta, fijo, colgable (se pueden poner documentos), propio (lo creó el usuario),
   *   nivelPropio (1..3), admiteHijos (se pueden crear apartados dentro), bloque, camposHijos
   *   (casillas de lo que se crea dentro), tipo, datos, tarjetas, hijos }
   */
  function arbol(opcion, proyecto) {
    var op = OPCIONES[opcion];
    if (!op) return [];
    var guardado = (proyecto && proyecto.arboles && proyecto.arboles[opcion]) || [];
    if (!Array.isArray(guardado)) guardado = [];
    // nodos creados por el usuario (o Ingresos/Gastos dentro de un bloque)
    var convertir = function (nodos, nivel, max, conLadosEn, campos) {
      return nodos.map(function (n) {
        if (n.fijo) return { id: n.id, nombre: n.nombre, etiqueta: n.nombre, fijo: true, colgable: true, propio: false, nivelPropio: nivel - 1, admiteHijos: nivel <= max, bloque: 'apartado', hijos: convertir(n.hijos || [], nivel, max) };
        var conLados = conLadosEn && nivel === 1;
        return {
          id: n.id, nombre: n.nombre, etiqueta: etiqueta(n), tipo: nivel === 1 ? n.tipo : undefined,
          datos: nivel === 1 && campos ? (n.datos || {}) : undefined, tarjetas: nivel === 1 && op.tarjetas ? (n.tarjetas || []) : undefined,
          fijo: false, colgable: !conLados, propio: true, nivelPropio: nivel,
          admiteHijos: !conLados && nivel < max, bloque: 'apartado', hijos: convertir(n.hijos || [], nivel + 1, max)
        };
      });
    };
    if (!op.libre) {
      // los apartados fijos más los que haya creado el usuario («guardados» = lo que hay ahí)
      var apartadosDe = function (guardados) {
        var fijos = op.apartados.map(function (a) {
          if (!a.abierto) return copiaFija(a, true);
          var suyo = guardados.filter(function (g) { return g.id === a.id; })[0];
          var f = copiaFija(a, false, convertir((suyo && suyo.hijos) || [], 1, a.niveles || NIVELES_PROPIOS, false, a.camposBloque));
          f.admiteHijos = true; f.abierto = true; f.bloqueHijos = a.bloque; f.camposHijos = a.camposBloque || null;
          return f;
        });
        if (!op.ampliable) return fijos;
        var propios = guardados.filter(function (g) { return !g.fijo; });
        return fijos.concat(convertir(propios, 1, op.propios ? NIVELES_PROPIOS : 1).map(function (n) { if (op.propios) n.bloqueHijos = op.propios.bloque; return n; }));
      };
      // Donativos ofrecidos / recibidos: cada lado con los fijos y los suyos propios
      if (op.lados) return op.lados.map(function (l) {
        var suyo = guardado.filter(function (g) { return g.id === l.id; })[0];
        var f = copiaFija(l, false, apartadosDe((suyo && suyo.hijos) || []));
        f.admiteHijos = !!op.ampliable;
        return f;
      });
      return apartadosDe(guardado);
    }
    return convertir(guardado, 1, op.niveles || NIVELES_PROPIOS, !!op.ladosPrimerNivel, op.camposBloque);
  }
  function copiaFija(n, colgable, hijos) { return { id: n.id, nombre: n.nombre, etiqueta: n.nombre, fijo: true, colgable: colgable, propio: false, admiteHijos: false, hijos: hijos || [] }; }

  /** Casillas para crear un bloque dentro de «partes» (vacío = primer nivel), o null si es un apartado sin más. */
  function camposDeBloque(opcion, proyecto, partes) {
    var op = OPCIONES[opcion];
    if (!op) return null;
    if (!partes || !partes.length) return op.libre ? (op.camposBloque || null) : null;
    if (partes.length === 1 && !op.libre) {
      var a = (op.apartados || []).filter(function (x) { return x.id === partes[0]; })[0];
      return a && a.abierto ? (a.camposBloque || null) : null;
    }
    return null;
  }
  /** Cómo se llama lo que se crea en un sitio: «cuenta», «empresa», «billetera», «proyecto», «apartado». */
  function bloqueDe(opcion, proyecto, partes) {
    var op = OPCIONES[opcion];
    if (!op) return 'apartado';
    if (!partes || !partes.length) return op.libre ? op.bloque : 'apartado';
    if (partes.length === 1 && !op.libre) {
      var a = (op.apartados || []).filter(function (x) { return x.id === partes[0]; })[0];
      if (a && a.abierto) return a.bloque;
      if (!a && op.propios) return op.propios.bloque;
    }
    return 'apartado';
  }

  /** Árbol para elegir dónde va un documento de este tipo (vacío si el tipo no va en esta opción). */
  function arbolPara(opcion, proyecto, tipo) { return tipo === undefined || tipo === null || admiteTipo(opcion, tipo) ? arbol(opcion, proyecto) : []; }
  /** Opciones donde puede ir un documento de este tipo. */
  function opcionesPara(tipo) { return Object.keys(OPCIONES).filter(function (o) { return tipo === undefined || tipo === null || admiteTipo(o, tipo); }); }

  /**
   * Pone de acuerdo el tipo y el sitio: en las opciones de documentación todo es Documentación,
   * y en las demás un documento no puede ser Documentación (pasa a «Otro»). Devuelve { tipo, ruta }.
   */
  function encajar(proyecto, ruta, tipo) {
    if (!ruta || !OPCIONES[ruta.opcion]) return { tipo: tipo, ruta: undefined };
    if (soloDocumentos(ruta.opcion)) return { tipo: TIPO_DOC, ruta: ruta };
    return { tipo: tipo === TIPO_DOC ? 'otro' : tipo, ruta: ruta };
  }

  /** Camino de nodos para unas partes (ids). Devuelve [] si no existe. */
  function camino(nodos, partes) {
    var salida = [], actual = nodos;
    for (var i = 0; i < (partes || []).length; i++) {
      var n = actual.filter(function (x) { return x.id === partes[i]; })[0];
      if (!n) return [];
      salida.push(n); actual = n.hijos;
    }
    return salida;
  }

  /** ¿Se puede guardar un documento en esta ruta? Devuelve la ruta limpia o null. */
  function rutaValida(proyecto, ruta) {
    if (!ruta || typeof ruta !== 'object' || !OPCIONES[ruta.opcion] || !Array.isArray(ruta.partes)) return null;
    var partes = ruta.partes.slice(0, 8).map(String);
    var c = camino(arbol(ruta.opcion, proyecto), partes);
    if (!partes.length || c.length !== partes.length || !c[c.length - 1].colgable) return null;
    return { opcion: ruta.opcion, partes: partes };
  }

  /** Nombres del camino: ['Salud', 'Médico'] (opción incluida). */
  function nombres(proyecto, ruta) {
    if (!ruta || !OPCIONES[ruta.opcion]) return [];
    var c = camino(arbol(ruta.opcion, proyecto), ruta.partes);
    return [OPCIONES[ruta.opcion].nombre].concat(c.map(function (n, i) {
      return i === 0 && n.tipo ? n.etiqueta + ' (' + nombreTipo(ruta.opcion, n.tipo) + ')' : n.etiqueta;
    }));
  }

  /** ¿Está el documento (ruta) dentro de esta opción y camino? */
  function dentroDe(ruta, opcion, partes) {
    if (!ruta || ruta.opcion !== opcion) return false;
    for (var i = 0; i < (partes || []).length; i++) if (!ruta.partes || ruta.partes[i] !== partes[i]) return false;
    return true;
  }

  return { AREAS: AREAS, OPCIONES: OPCIONES, TIPO_DOC: TIPO_DOC, soloDocumentos: soloDocumentos, sinFormulario: sinFormulario, admiteEnRaiz: admiteEnRaiz, requeridos: requeridos, admiteTipo: admiteTipo, opcionesPara: opcionesPara, arbolPara: arbolPara, encajar: encajar, camposDeBloque: camposDeBloque, bloqueDe: bloqueDe, oculto: oculto, etiqueta: etiqueta, NIVELES_PROPIOS: NIVELES_PROPIOS, areaDe: areaDe, admitePropios: admitePropios, nombreTipo: nombreTipo, arbol: arbol, camino: camino, rutaValida: rutaValida, nombres: nombres, dentroDe: dentroDe };
});
