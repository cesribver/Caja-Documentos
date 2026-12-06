/*
 * Las casillas de cada documento (gastos). Para añadir una casilla nueva basta
 * con añadirla aquí: el móvil, la ventana "Datos" del ordenador y el Excel se
 * construyen a partir de esta lista.
 *
 *   clave:       nombre interno (no cambiar una vez usado)
 *   etiqueta:    lo que ve el usuario
 *   tipo:        'texto' | 'textoLargo' | 'euros' | 'porcentaje' | 'lista'
 *   lista:       para tipo 'lista': de dónde salen las opciones ('pagos' o 'categorias'),
 *                que el usuario gestiona en "Proyectos, pagos y categorías"
 *   obligatoria: si la lectura automática no la rellena, se marca en rojo
 *   movil:       se enseña también en el móvil
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CajaCampos = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CAMPOS = [
    { clave: 'proveedor', etiqueta: 'Proveedor', tipo: 'texto', obligatoria: true, movil: true, ayuda: 'Tienda, empresa, profesional…' },
    { clave: 'concepto', etiqueta: 'Concepto', tipo: 'texto', obligatoria: false, movil: true, ayuda: 'Gasolina, material, comida…' },
    { clave: 'descripcion', etiqueta: 'Descripción', tipo: 'textoLargo', obligatoria: false },
    { clave: 'categoria', etiqueta: 'Categoría', tipo: 'lista', lista: 'categorias', obligatoria: false, movil: true },
    { clave: 'numero', etiqueta: 'Nº de factura', tipo: 'texto', obligatoria: false },
    { clave: 'pago', etiqueta: 'Método de pago', tipo: 'lista', lista: 'pagos', obligatoria: true, movil: true },
    { clave: 'base', etiqueta: 'Importe sin IVA', tipo: 'euros', obligatoria: false },
    { clave: 'ivaPct', etiqueta: 'IVA (%)', tipo: 'porcentaje', obligatoria: false },
    { clave: 'importe', etiqueta: 'Importe total', tipo: 'euros', obligatoria: true, movil: true },
    { clave: 'notas', etiqueta: 'Notas', tipo: 'textoLargo', obligatoria: false }
  ];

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

  /** Deja las casillas limpias según su tipo (lo que llega del móvil, del ordenador o de la lectura). */
  function limpiar(valores) {
    var salida = {};
    valores = valores || {};
    // Versión anterior: "total" en vez de "importe", e IVA en euros.
    if ((valores.importe === undefined || valores.importe === '') && valores.total !== undefined) valores = Object.assign({}, valores, { importe: valores.total });
    CAMPOS.forEach(function (c) {
      var v = valores[c.clave];
      if (c.tipo === 'euros') salida[c.clave] = aNumero(v);
      else if (c.tipo === 'porcentaje') { var n = aNumero(v); salida[c.clave] = n !== null && n >= 0 && n <= 100 ? n : null; }
      else if (c.tipo === 'lista') salida[c.clave] = /^[a-z0-9-]{1,40}$/.test(String(v || '')) ? String(v) : '';
      else salida[c.clave] = String(v === undefined || v === null ? '' : v).slice(0, c.tipo === 'textoLargo' ? 1000 : 160);
    });
    return completar(salida);
  }

  function vacio(c, v) {
    return c.tipo === 'euros' || c.tipo === 'porcentaje' ? typeof v !== 'number' : !v;
  }

  return {
    CAMPOS: CAMPOS, TIPOS_PAGO: TIPOS_PAGO, CATEGORIAS_INICIALES: CATEGORIAS_INICIALES,
    aNumero: aNumero, limpiar: limpiar, vacio: vacio, completar: completar
  };
});
