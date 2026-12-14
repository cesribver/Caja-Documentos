/*
 * Dónde va cada documento: Proyecto › Opción › Apartado(s).
 *
 * Las opciones son fijas y están en dos áreas: Personal y Empresarial. Cada proyecto «abre» las
 * opciones que usa (proyecto.abiertas) y desde entonces se ven siempre con su color.
 *
 * Tipos de opción:
 *   - apartados fijos:            Salud › Médico
 *   - con dos lados y apartados:  Donativos › Donativos ofrecidos › Becas
 *   - libre (apartados propios, hasta 3 niveles, con el nombre que se quiera):
 *       Proyectos personales › Casa de la playa › Reforma › Cocina
 *       Organización financiera › Discos Manolo SL › Ingresos › Tienda › …
 *     (en Organización financiera cada apartado de primer nivel lleva dentro «Ingresos» y «Gastos»)
 *     Se guardan en proyecto.arboles[opcion] = [{ id, nombre, fijo?, hijos: [...] }]
 *   - por bloques con tipo: cada bloque (empresa, inversión) tiene un tipo y se agrupan por tipo:
 *       Organización empresarial › Casa Lola (SL) › Barcelona › …
 *       Inversiones › Piso calle Mayor (Inmobiliaria) › Inversión / Beneficio › …
 *     El tipo va en el bloque (nodo.tipo), no en la ruta: cambiarlo no mueve los documentos.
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
      return { id: n.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), nombre: n };
    });
  };

  var AREAS = [
    { id: 'personal', nombre: 'Personal', opciones: ['deudas', 'compras', 'salud', 'educacion', 'reparto', 'donativos', 'proyectos-personales'] },
    { id: 'empresarial', nombre: 'Empresarial', opciones: ['org-financiera', 'org-empresarial', 'inversiones'] }
  ];

  var OPCIONES = {
    'deudas': { nombre: 'Deudas', color: '#D1453B', apartados: lista(['Financieras', 'Personales', 'Del alma']) },
    'compras': { nombre: 'Compras personales', color: '#E08A1E', apartados: lista(['Vivienda', 'Medios de transporte', 'Vestuario', 'Mobiliario', 'Hobbies y deportes', 'Accesorios de lujo']) },
    'salud': { nombre: 'Salud', color: '#1F9D6B', apartados: lista(['Médico', 'Dental', 'Terapéutico', 'Estético', 'Mental']) },
    'educacion': { nombre: 'Educación', color: '#2F6FD6', apartados: lista(['Personal', 'Familia']) },
    'reparto': { nombre: '% Repartición de bienes', color: '#8B4FD1', apartados: lista(['Hijos', 'Familia']) },
    'donativos': { nombre: 'Donativos', color: '#D6407A', lados: lista(['Donativos ofrecidos', 'Donativos recibidos']), apartados: lista(['Fundaciones/organizaciones', 'Familia/amigos', 'Persona con necesidad', 'Becas']) },
    'proyectos-personales': { nombre: 'Proyectos personales', color: '#A0652E', libre: true, bloque: 'proyecto' },
    'org-financiera': { nombre: 'Organización financiera', color: '#5E8A1A', libre: true, bloque: 'empresa', tipos: lista(['SL', 'SA', 'LLC', 'Holding', 'Fundación', 'Trust']), ladosPrimerNivel: lista(['Ingresos', 'Gastos']) },
    'org-empresarial': { nombre: 'Organización empresarial', color: '#1E5F8C', libre: true, bloque: 'empresa', tipos: lista(['SL', 'SA', 'LLC', 'Holding', 'Fundación', 'Trust']) },
    'inversiones': { nombre: 'Inversiones', color: '#0E8C8C', libre: true, bloque: 'inversión', tipos: lista(['Inmobiliaria/bienes raíces', 'Capital', 'Medios de transporte', 'Minerales', 'Tecnología', 'Commodities', 'Fiducias', 'Plataformas de alto rendimiento', 'Joyería y arte', 'Cuidado del medio']), ladosPrimerNivel: lista(['Inversión', 'Beneficio']) }
  };

  var NIVELES_PROPIOS = 3; // niveles de apartados que crea el usuario (sin contar Ingresos/Gastos)

  function areaDe(opcion) {
    for (var i = 0; i < AREAS.length; i++) if (AREAS[i].opciones.indexOf(opcion) >= 0) return AREAS[i];
    return null;
  }

  function copiaFija(n, colgable, hijos) { return { id: n.id, nombre: n.nombre, fijo: true, colgable: colgable, hijos: hijos || [] }; }

  /**
   * Árbol de apartados de una opción en un proyecto. Cada nodo:
   * { id, nombre, fijo, colgable (se pueden poner documentos), propio (lo creó el usuario),
   *   nivelPropio (1..3), admiteHijos (se pueden crear apartados dentro), hijos }
   */
  /** ¿Se pueden crear apartados propios en esta opción? */
  function admitePropios(opcion) { var op = OPCIONES[opcion]; return !!(op && op.libre); }
  function nombreTipo(opcion, tipo) {
    var op = OPCIONES[opcion], t = op && op.tipos && op.tipos.filter(function (x) { return x.id === tipo; })[0];
    return t ? t.nombre : '';
  }

  function arbol(opcion, proyecto) {
    var op = OPCIONES[opcion];
    if (!op) return [];
    if (!op.libre) {
      if (op.lados) return op.lados.map(function (l) { return copiaFija(l, false, op.apartados.map(function (a) { return copiaFija(a, true); })); });
      return op.apartados.map(function (a) { return copiaFija(a, true); });
    }
    var guardado = (proyecto && proyecto.arboles && proyecto.arboles[opcion]) || [];
    var convertir = function (nodos, nivel) {
      return nodos.map(function (n) {
        if (n.fijo) return { id: n.id, nombre: n.nombre, fijo: true, colgable: true, propio: false, nivelPropio: nivel - 1, admiteHijos: nivel <= NIVELES_PROPIOS, hijos: convertir(n.hijos || [], nivel) };
        var conLados = op.ladosPrimerNivel && nivel === 1;
        return { id: n.id, nombre: n.nombre, tipo: nivel === 1 ? n.tipo : undefined, fijo: false, colgable: !conLados, propio: true, nivelPropio: nivel, admiteHijos: !conLados && nivel < NIVELES_PROPIOS, hijos: convertir(n.hijos || [], nivel + 1) };
      });
    };
    return convertir(Array.isArray(guardado) ? guardado : [], 1);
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
      return i === 0 && n.tipo ? n.nombre + ' (' + nombreTipo(ruta.opcion, n.tipo) + ')' : n.nombre;
    }));
  }

  /** ¿Está el documento (ruta) dentro de esta opción y camino? */
  function dentroDe(ruta, opcion, partes) {
    if (!ruta || ruta.opcion !== opcion) return false;
    for (var i = 0; i < (partes || []).length; i++) if (!ruta.partes || ruta.partes[i] !== partes[i]) return false;
    return true;
  }

  return { AREAS: AREAS, OPCIONES: OPCIONES, NIVELES_PROPIOS: NIVELES_PROPIOS, areaDe: areaDe, admitePropios: admitePropios, nombreTipo: nombreTipo, arbol: arbol, camino: camino, rutaValida: rutaValida, nombres: nombres, dentroDe: dentroDe };
});
