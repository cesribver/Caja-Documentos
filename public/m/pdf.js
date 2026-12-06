'use strict';
/* Crea un PDF muy sencillo con una foto (JPEG) por página. Sin librerías. */
(function (root) {
  var enc = new TextEncoder();

  function fotosAPdf(paginas) { // [{ bytes: Uint8Array (JPEG), ancho, alto }]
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
    var total = 2 + paginas.length * 3;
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
    var inicioXref = largo;
    var xref = 'xref\n0 ' + (total + 1) + '\n0000000000 65535 f \n';
    for (var i = 1; i <= total; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    poner(xref);
    poner('trailer\n<< /Size ' + (total + 1) + ' /Root 1 0 R >>\nstartxref\n' + inicioXref + '\n%%EOF\n');

    var salida = new Uint8Array(largo), pos = 0;
    trozos.forEach(function (t) { salida.set(t, pos); pos += t.length; });
    return salida;
  }

  root.fotosAPdf = fotosAPdf;
})(typeof self !== 'undefined' ? self : this);
