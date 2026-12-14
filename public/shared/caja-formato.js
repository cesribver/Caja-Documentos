/*
 * Formato de los archivos ".caja" (compartido por el ordenador y el móvil).
 *
 * Cada documento se cierra con la clave PÚBLICA del ordenador ("sobre sellado"):
 *   sobre = clavePublicaEfimera(32) | nonce(24) | nacl.box(datos)
 * Solo la clave secreta del ordenador (que a su vez está protegida con la
 * contraseña del usuario) puede abrirlo. El móvil nunca conoce esa clave.
 *
 * Archivo .caja = "CAJA1\n" | longitud del sobre de datos (uint32, big endian)
 *                 | sobre(datos en JSON) | sobre(contenido del archivo)
 *
 * Funciona en navegador (usa window.nacl) y en Node (require('tweetnacl')).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('tweetnacl'));
  } else {
    root.CajaFormato = factory(root.nacl);
  }
})(typeof self !== 'undefined' ? self : this, function (nacl) {
  'use strict';

  var MAGIA = [67, 65, 74, 65, 49, 10]; // "CAJA1\n"
  var enc = new TextEncoder();
  var dec = new TextDecoder();

  function sellar(datos, clavePublica) {
    var efimera = nacl.box.keyPair();
    var nonce = nacl.randomBytes(nacl.box.nonceLength);
    var cifrado = nacl.box(datos, nonce, clavePublica, efimera.secretKey);
    var salida = new Uint8Array(32 + 24 + cifrado.length);
    salida.set(efimera.publicKey, 0);
    salida.set(nonce, 32);
    salida.set(cifrado, 56);
    return salida;
  }

  function abrirSobre(sobre, claveSecreta) {
    if (sobre.length < 56 + nacl.box.overheadLength) throw new Error('Sobre dañado');
    var datos = nacl.box.open(sobre.subarray(56), sobre.subarray(32, 56), sobre.subarray(0, 32), claveSecreta);
    if (!datos) throw new Error('No se puede abrir el documento');
    return datos;
  }

  /** Crea un archivo .caja con los datos (objeto) y el contenido (bytes). */
  function crearCaja(datos, contenido, clavePublica) {
    var sobreDatos = sellar(enc.encode(JSON.stringify(datos)), clavePublica);
    var sobreContenido = sellar(contenido, clavePublica);
    var salida = new Uint8Array(6 + 4 + sobreDatos.length + sobreContenido.length);
    salida.set(MAGIA, 0);
    new DataView(salida.buffer).setUint32(6, sobreDatos.length, false);
    salida.set(sobreDatos, 10);
    salida.set(sobreContenido, 10 + sobreDatos.length);
    return salida;
  }

  function partes(caja) {
    if (!esCaja(caja)) throw new Error('No es un archivo de DocuBox');
    var largo = new DataView(caja.buffer, caja.byteOffset, caja.byteLength).getUint32(6, false);
    if (10 + largo > caja.length) throw new Error('Archivo dañado');
    return { datos: caja.subarray(10, 10 + largo), contenido: caja.subarray(10 + largo) };
  }

  function esCaja(caja) {
    if (!caja || caja.length < 10) return false;
    for (var i = 0; i < MAGIA.length; i++) if (caja[i] !== MAGIA[i]) return false;
    return true;
  }

  function esPdf(b) {
    return !!b && b.length > 8 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // «%PDF»
  }

  function leerDatos(caja, claveSecreta) {
    return JSON.parse(dec.decode(abrirSobre(partes(caja).datos, claveSecreta)));
  }

  function leerContenido(caja, claveSecreta) {
    return abrirSobre(partes(caja).contenido, claveSecreta);
  }

  /** Cambia los datos (p. ej. el tipo) sin tocar el contenido cifrado. */
  function cambiarDatos(caja, nuevosDatos, clavePublica) {
    var p = partes(caja);
    var sobreDatos = sellar(enc.encode(JSON.stringify(nuevosDatos)), clavePublica);
    var salida = new Uint8Array(10 + sobreDatos.length + p.contenido.length);
    salida.set(MAGIA, 0);
    new DataView(salida.buffer).setUint32(6, sobreDatos.length, false);
    salida.set(sobreDatos, 10);
    salida.set(p.contenido, 10 + sobreDatos.length);
    return salida;
  }

  /** Carpeta de año y trimestre a partir de una fecha "AAAA-MM-DD". */
  function carpetaDe(fecha) {
    var m = /^(\d{4})-(\d{2})-\d{2}$/.exec(fecha || '');
    if (!m) throw new Error('Fecha no válida');
    return m[1] + '/T' + (Math.floor((parseInt(m[2], 10) - 1) / 3) + 1);
  }

  function aBase64Url(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function deBase64Url(texto) {
    var b = texto.replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    var s = atob(b);
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  return {
    crearCaja: crearCaja,
    leerDatos: leerDatos,
    leerContenido: leerContenido,
    cambiarDatos: cambiarDatos,
    esCaja: esCaja,
    esPdf: esPdf,
    carpetaDe: carpetaDe,
    aBase64Url: aBase64Url,
    deBase64Url: deBase64Url,
    TIPOS: {
      'factura-recibida': 'Factura',
      'ticket': 'Ticket',
      'documentacion': 'Documentación',
      'otro': 'Otro'
    }
  };
});
