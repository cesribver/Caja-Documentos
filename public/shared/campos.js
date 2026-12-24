/*
 * Las casillas de cada documento (gastos). Estas son las que trae la app al empezar:
 * el usuario puede cambiarlas, añadir otras y quitarlas en el ordenador ("Casillas y listas").
 * Las casillas de cada caja se guardan en la caja (organizacion.campos); el móvil las recibe
 * al conectar y enseña el mismo formulario.
 *
 *   clave:       nombre interno (no cambiar una vez usado)
 *   etiqueta:    lo que ve el usuario
 *   tipo:        'texto' | 'textoLargo' | 'numero' | 'euros' | 'porcentaje' | 'fecha' | 'lista'
 *   lista:       para tipo 'lista': id de la lista de la que salen las opciones
 *                ('pagos', 'categorias' o cualquier lista que cree el usuario)
 *   obligatoria: (lectura automática) si no se lee, se marca en rojo
 *   requerida:   hay que rellenarla para poder guardar el documento (la elige el usuario)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CajaCampos = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CAMPOS = [
    { clave: 'proveedor', etiqueta: 'Proveedor', tipo: 'texto', obligatoria: true, ayuda: 'Tienda, empresa, profesional…' },
    { clave: 'concepto', etiqueta: 'Concepto', tipo: 'texto', obligatoria: false, ayuda: 'Gasolina, material, comida…' },
    { clave: 'descripcion', etiqueta: 'Descripción', tipo: 'textoLargo', obligatoria: false },
    { clave: 'categoria', etiqueta: 'Categoría', tipo: 'lista', lista: 'categorias', obligatoria: false },
    { clave: 'numero', etiqueta: 'Nº de factura', tipo: 'texto', obligatoria: false },
    { clave: 'pago', etiqueta: 'Método de pago', tipo: 'lista', lista: 'pagos', obligatoria: true },
    { clave: 'base', etiqueta: 'Importe sin IVA', tipo: 'euros', obligatoria: false },
    { clave: 'ivaPct', etiqueta: 'IVA (%)', tipo: 'porcentaje', obligatoria: false },
    { clave: 'importe', etiqueta: 'Importe total', tipo: 'euros', obligatoria: true },
    { clave: 'notas', etiqueta: 'Notas', tipo: 'textoLargo', obligatoria: false }
  ];

  // Documentación (contratos, escrituras, seguros…): formulario corto, sin importes.
  var CAMPOS_DOC = [
    { clave: 'titulo', etiqueta: 'Nombre del documento', tipo: 'texto', obligatoria: false, ayuda: 'Contrato de alquiler, escritura, póliza…' },
    { clave: 'caduca', etiqueta: 'Caduca el', tipo: 'fecha', obligatoria: false },
    { clave: 'notas', etiqueta: 'Notas', tipo: 'textoLargo', obligatoria: false }
  ];
  // Opciones donde solo se sube el archivo (las «sinFormulario» del catálogo): de partida, únicamente su nombre.
  var SIN_FORMULARIO = ['presupuestos'];
  var CAMPOS_NOMBRE = [{ clave: 'titulo', etiqueta: 'Nombre', tipo: 'texto', obligatoria: false }];
  /** Las casillas que lleva un documento según su tipo. */
  function para(tipo, campos) { return tipo === 'documentacion' ? CAMPOS_DOC : (campos || CAMPOS); }
  /**
   * El formulario de un documento según su opción: el propio de esa opción si se ha personalizado
   * (org.camposPorOpcion[opcion]); si no, el general (o el corto, si es Documentación).
   */
  function deOpcion(org, opcion, tipo) {
    var propios = org && org.camposPorOpcion && opcion && org.camposPorOpcion[opcion];
    if (propios && propios.length) return propios;
    if (SIN_FORMULARIO.indexOf(opcion) >= 0) return CAMPOS_NOMBRE;
    return para(tipo, org && org.campos);
  }

  var TIPOS_CAMPO = {
    texto: 'Texto corto',
    textoLargo: 'Texto largo',
    numero: 'Número',
    euros: 'Euros',
    porcentaje: 'Porcentaje',
    fecha: 'Fecha',
    lista: 'Lista de opciones'
  };

  /** Copia de las casillas iniciales, para guardarlas en la caja. */
  // Casillas que ya no salen al empezar: la opción y el apartado ya clasifican el documento,
  // y Concepto + Notas cubren lo que hacía Descripción.
  var QUITADAS = ['descripcion', 'categoria'];
  function camposIniciales() {
    return CAMPOS.filter(function (c) { return QUITADAS.indexOf(c.clave) < 0; }).map(function (c) { return Object.assign({}, c); });
  }

  /** Nombre interno nuevo a partir del nombre que ve el usuario (sin repetir los que ya hay). */
  function claveNueva(etiqueta, existentes) {
    var base = String(etiqueta || 'campo').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'campo';
    var clave = 'x-' + base, n = 2;
    while (existentes.indexOf(clave) >= 0) clave = 'x-' + base + '-' + (n++);
    return clave;
  }

  var TIPOS_PAGO = {
    efectivo: 'Efectivo',
    tarjeta: 'Tarjeta',
    transferencia: 'Transferencia',
    bizum: 'Bizum',
    domiciliacion: 'Domiciliación',
    otro: 'Otro'
  };

  var CATEGORIAS_INICIALES = ['Material', 'Transporte', 'Comidas', 'Suministros', 'Servicios', 'Otros'];
  var IVA_HABITUALES = [0, 4, 5, 10, 21];

  function redondear(n) { return Math.round(n * 100) / 100; }

  /** "12,50" / "1.234,56" / 12.5 -> número (o null). */
  function aNumero(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? redondear(v) : null;
    var t = String(v).replace(/[^\d,.-]/g, '');
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
    var n = Number(t);
    return t && Number.isFinite(n) ? redondear(n) : null;
  }

  /** Con dos de los tres datos (sin IVA, % de IVA, total) calcula el que falta. */
  function completar(s) {
    var base = s.base, pct = s.ivaPct, total = s.importe;
    var num = function (n) { return typeof n === 'number'; };
    if (num(total) && num(pct) && !num(base)) s.base = redondear(total / (1 + pct / 100));
    else if (num(base) && num(pct) && !num(total)) s.importe = redondear(base * (1 + pct / 100));
    else if (num(base) && num(total) && !num(pct) && base > 0 && total >= base) {
      var p = (total / base - 1) * 100;
      var cerca = IVA_HABITUALES.filter(function (h) { return Math.abs(h - p) < 0.6; })[0];
      s.ivaPct = cerca !== undefined ? cerca : Math.round(p * 10) / 10;
    }
    return s;
  }

  /**
   * Deja las casillas limpias según su tipo (lo que llega del móvil, del ordenador o de la lectura).
   * `campos`: las casillas de la caja (si no se dan, las iniciales).
   */
  function limpiar(valores, campos) {
    var salida = {};
    campos = campos || CAMPOS;
    valores = valores || {};
    // Versión anterior: "total" en vez de "importe", e IVA en euros.
    if ((valores.importe === undefined || valores.importe === '') && valores.total !== undefined) valores = Object.assign({}, valores, { importe: valores.total });
    campos.forEach(function (c) {
      var v = valores[c.clave];
      if (c.tipo === 'euros' || c.tipo === 'numero') salida[c.clave] = aNumero(v);
      else if (c.tipo === 'fecha') salida[c.clave] = /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
      else if (c.tipo === 'porcentaje') { var n = aNumero(v); salida[c.clave] = n !== null && n >= 0 && n <= 100 ? n : null; }
      else if (c.tipo === 'lista') salida[c.clave] = /^[a-z0-9-]{1,40}$/.test(String(v || '')) ? String(v) : '';
      else salida[c.clave] = String(v === undefined || v === null ? '' : v).slice(0, c.tipo === 'textoLargo' ? 1000 : 160);
    });
    return completar(salida);
  }

  function vacio(c, v) {
    return c.tipo === 'euros' || c.tipo === 'porcentaje' || c.tipo === 'numero' ? typeof v !== 'number' : !v;
  }

  return {
    CAMPOS: CAMPOS, CAMPOS_DOC: CAMPOS_DOC, SIN_FORMULARIO: SIN_FORMULARIO, para: para, deOpcion: deOpcion, TIPOS_CAMPO: TIPOS_CAMPO, camposIniciales: camposIniciales, QUITADAS: QUITADAS, claveNueva: claveNueva, TIPOS_PAGO: TIPOS_PAGO, CATEGORIAS_INICIALES: CATEGORIAS_INICIALES,
    aNumero: aNumero, limpiar: limpiar, vacio: vacio, completar: completar
  };
});
