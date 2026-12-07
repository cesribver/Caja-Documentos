'use strict';
/* Crea un PDF muy sencillo con una foto (JPEG) por página. Sin librerías. */
(function (root) {
  var enc = new TextEncoder();

  // Datos del documento (para el ordenador) dentro del PDF: «DocuBox:<datos en base64>» en el campo Asunto.
  function textoDatos(meta) {
    var b = enc.encode(JSON.stringify(meta)), bin = '';
    for (var i = 0; i < b.length; i += 8192) bin += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
    return 'DocuBox:' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fotosAPdf(paginas, meta) { // [{ bytes: Uint8Array (JPEG), ancho, alto }], meta: datos opcionales
    var trozos = [], offsets = [], largo = 0;
    function poner(x) { var b = typeof x === 'string' ? enc.encode(x) : x; trozos.push(b); largo += b.length; }
    function objeto(n, cabecera, flujo) {
      offsets[n] = largo;
      poner(n + ' 0 obj\n' + cabecera);
      if (flujo) { poner('\nstream\n'); poner(flujo); poner('\nendstream'); }
      poner('\nendobj\n');
    }

    poner('%PDF-1.4\n');
    poner(new Uint8Array([37, 226, 227, 207, 211, 10])); // marca binaria
    var total = 2 + paginas.length * 3 + (meta ? 1 : 0);
    var kids = paginas.map(function (_, i) { return (3 + i * 3) + ' 0 R'; }).join(' ');
    objeto(1, '<< /Type /Catalog /Pages 2 0 R >>');
    objeto(2, '<< /Type /Pages /Kids [' + kids + '] /Count ' + paginas.length + ' >>');
    paginas.forEach(function (p, i) {
      var n = 3 + i * 3;
      // Ancho de página A4 (595 puntos), alto proporcional a la foto.
      var w = 595.28, h = Math.round((p.alto / p.ancho) * w * 100) / 100;
      var dibujo = enc.encode('q ' + w + ' 0 0 ' + h + ' 0 0 cm /Im0 Do Q');
      objeto(n, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /Im0 ' + (n + 1) + ' 0 R >> >> /Contents ' + (n + 2) + ' 0 R >>');
      objeto(n + 1, '<< /Type /XObject /Subtype /Image /Width ' + p.ancho + ' /Height ' + p.alto +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.bytes.length + ' >>', p.bytes);
      objeto(n + 2, '<< /Length ' + dibujo.length + ' >>', dibujo);
    });
    if (meta) objeto(total, '<< /Subject (' + textoDatos(meta) + ') /Producer (DocuBox) >>');
    var inicioXref = largo;
    var xref = 'xref\n0 ' + (total + 1) + '\n0000000000 65535 f \n';
    for (var i = 1; i <= total; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    poner(xref);
    poner('trailer\n<< /Size ' + (total + 1) + ' /Root 1 0 R' + (meta ? ' /Info ' + total + ' 0 R' : '') + ' >>\nstartxref\n' + inicioXref + '\n%%EOF\n');

    var salida = new Uint8Array(largo), pos = 0;
    trozos.forEach(function (t) { salida.set(t, pos); pos += t.length; });
    return salida;
  }

  /**
   * Añade los datos a un PDF que ya existe (uno que el usuario elige del móvil) sin tocar sus páginas:
   * una «actualización incremental» al final del archivo. Devuelve null si no se puede (se usa el PDF tal cual).
   */
  function ponerDatosEnPdf(bytes, meta) {
    try {
      var cola = '', ini = Math.max(0, bytes.length - 4096);
      for (var i = ini; i < bytes.length; i++) cola += String.fromCharCode(bytes[i]);
      var m = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(cola);
      if (!m) return null;
      var prev = parseInt(m[1], 10), dic = '';
      for (var j = prev; j < Math.min(bytes.length, prev + 20000); j++) dic += String.fromCharCode(bytes[j]);
      if (/\/Encrypt/.test(dic)) return null;
      var tam = /\/Size\s+(\d+)/.exec(dic), raiz = /\/Root\s+(\d+)\s+(\d+)\s+R/.exec(dic);
      if (!tam || !raiz) return null;
      var n = parseInt(tam[1], 10);
      var obj = '\n' + n + ' 0 obj\n<< /Subject (' + textoDatos(meta) + ') /Producer (DocuBox) >>\nendobj\n';
      var posObj = bytes.length + 1, posXref = bytes.length + obj.length;
      var cierre = 'xref\n' + n + ' 1\n' + String(posObj).padStart(10, '0') + ' 00000 n \n' +
        'trailer\n<< /Size ' + (n + 1) + ' /Root ' + raiz[1] + ' ' + raiz[2] + ' R /Info ' + n + ' 0 R /Prev ' + prev + ' >>\n' +
        'startxref\n' + posXref + '\n%%EOF\n';
      var extra = enc.encode(obj + cierre), salida = new Uint8Array(bytes.length + extra.length);
      salida.set(bytes, 0); salida.set(extra, bytes.length);
      return salida;
    } catch (e) { return null; }
  }

  root.fotosAPdf = fotosAPdf;
  root.ponerDatosEnPdf = ponerDatosEnPdf;
})(typeof self !== 'undefined' ? self : this);
