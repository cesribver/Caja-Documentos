'use strict';
/* Pantallas de la app de escritorio. Habla con el servidor local (127.0.0.1). */
(function () {
  // La llave del panel llega en la dirección (#llave=...) y no sale de esta ventana.
  var llave = new URLSearchParams(location.hash.slice(1)).get('llave') || sessionStorage.getItem('llave');
  if (llave) sessionStorage.setItem('llave', llave);
  history.replaceState(null, '', location.pathname);

  var TIPOS = CajaFormato.TIPOS;
  var $ = function (id) { return document.getElementById(id); };
  var estado = { documentos: [], ultimoCambio: 0, moviles: 0, archivos: [], tipoAnadir: 'factura-recibida' };

  function api(ruta, opciones) {
    opciones = opciones || {};
    var cabeceras = Object.assign({ 'X-Caja-Llave': llave }, opciones.cabeceras || {});
    var cuerpo = opciones.cuerpo;
    if (opciones.json !== undefined) { cabeceras['Content-Type'] = 'application/json'; cuerpo = JSON.stringify(opciones.json); }
    return fetch(ruta, { method: opciones.metodo || (cuerpo ? 'POST' : 'GET'), headers: cabeceras, body: cuerpo })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) { var e = new Error(d.error || 'Algo ha fallado'); e.estado = r.status; throw e; }
          return d;
        });
      });
  }

  function mostrar(nombre) {
    document.querySelectorAll('.pantalla').forEach(function (p) { p.hidden = p.id !== 'pantalla-' + nombre; });
    var foco = document.querySelector('#pantalla-' + nombre + ' input');
    if (foco) foco.focus();
  }

  function iniciar() {
    return api('/api/estado').then(function (e) {
      estado.moviles = e.moviles.length;
      estado.ajustes = e.ajustes; estado.proveedores = e.proveedores;
      $('carpeta').textContent = e.carpeta;
      pintarExcel(e.excel);
      if (!e.creada) return mostrar('bienvenida');
      if (!e.abierta) return mostrar('cerrada');
      mostrar('principal');
      if (e.ajustes && !e.ajustes.modo && !$('dialogo-ajustes').open) abrirAjustes(true);
      return cargarDocumentos();
    }).catch(function () {
      document.querySelector('#pantalla-cargando p').textContent = 'No se ha podido abrir. Cierra el programa y vuelve a abrirlo.';
    });
  }

  // ---------- Crear caja ----------
  $('form-crear').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var a = $('crear-1').value, b = $('crear-2').value;
    if (a !== b) { $('crear-error').textContent = 'Las dos contraseñas no coinciden.'; return; }
    var boton = ev.submitter; boton.disabled = true; boton.textContent = 'Creando…';
    api('/api/crear', { json: { contrasena: a } }).then(function (r) {
      $('codigo-rescate').textContent = r.rescate;
      $('imprimir-codigo').textContent = r.rescate;
      $('imprimir-fecha').textContent = new Date().toLocaleDateString('es-ES');
      mostrar('rescate');
    }).catch(function (e) {
      $('crear-error').textContent = e.message;
    }).then(function () { boton.disabled = false; boton.textContent = 'Crear mi caja'; });
  });

  $('imprimir-rescate').addEventListener('click', function () { window.print(); });
  $('rescate-ok').addEventListener('change', function () { $('rescate-continuar').disabled = !this.checked; });
  $('rescate-continuar').addEventListener('click', function () {
    $('codigo-rescate').textContent = ''; $('imprimir-codigo').textContent = '';
    iniciar();
  });

  // ---------- Abrir / rescatar ----------
  $('form-abrir').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var boton = ev.submitter; boton.disabled = true; boton.textContent = 'Abriendo…';
    $('abrir-error').textContent = '';
    api('/api/abrir', { json: { contrasena: $('abrir-contrasena').value } }).then(function () {
      $('abrir-contrasena').value = '';
      return iniciar();
    }).catch(function (e) { $('abrir-error').textContent = e.message; })
      .then(function () { boton.disabled = false; boton.textContent = 'Abrir'; });
  });
  $('ir-rescatar').addEventListener('click', function () { mostrar('rescatar'); });
  $('volver-abrir').addEventListener('click', function () { mostrar('cerrada'); });
  $('form-rescatar').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if ($('rescatar-1').value !== $('rescatar-2').value) { $('rescatar-error').textContent = 'Las dos contraseñas no coinciden.'; return; }
    api('/api/rescatar', { json: { codigo: $('rescatar-codigo').value, contrasena: $('rescatar-1').value } })
      .then(function () { $('form-rescatar').reset(); return iniciar(); })
      .catch(function (e) { $('rescatar-error').textContent = e.message; });
  });
  $('boton-cerrar').addEventListener('click', function () {
    api('/api/bloquear', { metodo: 'POST' }).then(function () {
      estado.documentos = []; $('lista').textContent = ''; mostrar('cerrada');
    });
  });

  // ---------- Lista de documentos ----------
  function cargarDocumentos() {
    return api('/api/documentos').then(function (r) {
      estado.documentos = r.documentos;
      estado.ultimoCambio = r.ultimoCambio;
      pintarFiltros();
      pintarLista();
    });
  }

  function pintarFiltros() {
    var sel = $('filtro-anio'), actual = sel.value;
    var anios = Array.from(new Set(estado.documentos.map(function (d) { return d.anio; }))).sort().reverse();
    var hoy = String(new Date().getFullYear());
    if (anios.indexOf(hoy) < 0) anios.unshift(hoy);
    sel.textContent = '';
    anios.forEach(function (a) { sel.appendChild(new Option(a, a)); });
    sel.appendChild(new Option('Todos', ''));
    sel.value = actual && (anios.indexOf(actual) >= 0 || actual === '') ? actual : anios[0];
    var tipo = $('filtro-tipo');
    if (tipo.options.length === 1) Object.keys(TIPOS).forEach(function (t) { tipo.appendChild(new Option(TIPOS[t], t)); });
  }

  var NOMBRES_T = { T1: '1.er trimestre (enero a marzo)', T2: '2.º trimestre (abril a junio)', T3: '3.er trimestre (julio a septiembre)', T4: '4.º trimestre (octubre a diciembre)' };

  function pintarLista() {
    var anio = $('filtro-anio').value, tipo = $('filtro-tipo').value;
    var docs = estado.documentos.filter(function (d) { return (!anio || d.anio === anio) && (!tipo || d.tipo === tipo); });
    var lista = $('lista');
    lista.textContent = '';
    $('vacio').hidden = estado.documentos.length > 0;
    $('total').textContent = docs.length === 1 ? '1 documento' : docs.length + ' documentos';
    var grupos = {};
    docs.forEach(function (d) { var k = d.anio + ' ' + d.trimestre; (grupos[k] = grupos[k] || []).push(d); });
    Object.keys(grupos).sort().reverse().forEach(function (k) {
      var partes = k.split(' ');
      var sec = document.createElement('section');
      sec.className = 'trimestre';
      var h = document.createElement('h2');
      h.textContent = NOMBRES_T[partes[1]] + ' · ' + partes[0];
      sec.appendChild(h);
      grupos[k].forEach(function (d) { sec.appendChild(fila(d)); });
      lista.appendChild(sec);
    });
  }

  function euros(n) {
    return typeof n === 'number' ? n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' }) : '';
  }

  var NOMBRES_CAMPO = { fecha: 'fecha', proveedor: 'proveedor', nif: 'NIF', base: 'base', iva: 'IVA', total: 'total' };
  function faltanDe(d) {
    return d.ia && d.ia.estado === 'leido' && !d.revisado && Array.isArray(d.ia.faltan) ? d.ia.faltan : [];
  }

  function detalleDe(d) {
    var c = d.campos || {};
    if (d.leyendo) return { texto: '⚡ Leyendo…' };
    if (d.ia && d.ia.estado === 'error' && !d.revisado) return { texto: '⚠️ No se pudo leer: pulsa ✏️ Datos y rellénalo', alerta: true };
    var faltan = faltanDe(d);
    if (faltan.length) return { texto: '⚠️ Falta: ' + faltan.map(function (k) { return NOMBRES_CAMPO[k]; }).join(', ') + ' — pulsa ✏️ Datos', alerta: true };
    var partes = [];
    if (c.nif) partes.push(c.nif);
    if (c.numero) partes.push('Nº ' + c.numero);
    if (!d.campos) return { texto: 'Sin datos todavía', alerta: true };
    if (d.ia && d.ia.estado === 'leido' && !d.revisado) partes.push(d.ia.quien === 'rapida' ? '⚡ leído solo: revísalo' : '🤖 leído con IA: revísalo');
    return { texto: partes.join(' · ') };
  }

  function fila(d) {
    var c = d.campos || {};
    var f = document.createElement('div');
    f.className = 'doc';
    var fecha = document.createElement('span');
    fecha.className = 'fecha';
    fecha.textContent = d.fecha ? d.fecha.split('-').reverse().join('/') : '';
    var info = document.createElement('span');
    info.className = 'info';
    var nombre = document.createElement('span');
    nombre.className = 'nombre';
    nombre.textContent = (c.proveedor || d.nombre) + (d.origen === 'movil' ? '  📱' : '');
    var det = detalleDe(d);
    var detalle = document.createElement('span');
    detalle.className = 'detalle' + (det.alerta ? ' alerta' : '');
    detalle.textContent = det.texto;
    info.appendChild(nombre); info.appendChild(detalle);
    var importe = document.createElement('span');
    importe.className = 'importe' + (typeof c.total === 'number' ? '' : ' sin-importe');
    importe.textContent = typeof c.total === 'number' ? euros(c.total) : '—';
    var tipo = document.createElement('select');
    tipo.className = 'tipo tipo-' + d.tipo;
    tipo.setAttribute('aria-label', 'Tipo de documento');
    Object.keys(TIPOS).forEach(function (t) { tipo.appendChild(new Option(TIPOS[t], t)); });
    tipo.value = d.tipo;
    tipo.addEventListener('change', function () {
      api('/api/documento/' + d.id + '/tipo', { json: { tipo: tipo.value } }).then(cargarDocumentos);
    });
    var datos = document.createElement('button');
    datos.className = 'boton pequeno';
    datos.type = 'button';
    datos.textContent = '✏️ Datos';
    datos.addEventListener('click', function () { abrirDatos(d); });
    var ver = document.createElement('button');
    ver.className = 'boton pequeno';
    ver.type = 'button';
    ver.textContent = 'Ver';
    ver.addEventListener('click', function () { verDocumento(d.id); });
    var quitar = document.createElement('button');
    quitar.className = 'boton pequeno suave';
    quitar.type = 'button';
    quitar.textContent = 'Quitar';
    quitar.addEventListener('click', function () {
      if (!confirm('¿Quitar «' + d.nombre + '»? Se moverá a la carpeta Papelera.')) return;
      api('/api/documento/' + d.id + '/papelera', { metodo: 'POST' }).then(cargarDocumentos);
    });
    if (d.danado) { tipo.disabled = true; ver.disabled = true; datos.disabled = true; }
    [fecha, info, importe, tipo, datos, ver, quitar].forEach(function (e) { f.appendChild(e); });
    return f;
  }

  function verDocumento(id) {
    window.open('/api/documento/' + id + '?llave=' + encodeURIComponent(llave), '_blank');
  }

  // ---------- Datos de un documento ----------
  var docAbierto = null;
  Object.keys(TIPOS).forEach(function (t) { $('d-tipo').appendChild(new Option(TIPOS[t], t)); });

  function aTexto(n) { return typeof n === 'number' ? n.toFixed(2).replace('.', ',') : ''; }

  function abrirDatos(d) {
    docAbierto = d;
    var c = d.campos || {};
    $('d-tipo').value = d.tipo;
    $('d-fecha').value = d.fecha || '';
    $('d-proveedor').value = c.proveedor || '';
    $('d-nif').value = c.nif || '';
    $('d-numero').value = c.numero || '';
    $('d-base').value = aTexto(c.base);
    $('d-iva').value = aTexto(c.iva);
    $('d-total').value = aTexto(c.total);
    $('d-nombre').value = d.nombre || '';
    $('datos-error').textContent = '';
    var faltan = faltanDe(d);
    ['fecha', 'proveedor', 'nif', 'base', 'iva', 'total'].forEach(function (k) { $('d-' + k).classList.toggle('falta', faltan.indexOf(k) >= 0); });
    var aviso = '';
    if (d.ia && d.ia.estado === 'error' && !d.revisado) aviso = '⚠️ ' + d.ia.mensaje;
    else if (faltan.length) aviso = '⚠️ No se ha podido leer: ' + faltan.map(function (k) { return NOMBRES_CAMPO[k]; }).join(', ') + '. Rellénalo a mano mirando el documento (botón 👁️ Ver).';
    $('datos-ia-error').textContent = aviso;
    $('datos-ia-error').className = aviso ? 'aviso-faltan' : '';
    $('datos-leer').hidden = !(estado.ajustes && estado.ajustes.proveedor);
    $('dialogo-datos').showModal();
  }

  $('datos-ver').addEventListener('click', function () { if (docAbierto) verDocumento(docAbierto.id); });
  $('datos-cancelar').addEventListener('click', function () { $('dialogo-datos').close(); });
  $('datos-guardar').addEventListener('click', function () {
    var boton = this;
    if (!$('d-fecha').value) { $('datos-error').textContent = 'Pon la fecha del documento.'; return; }
    boton.disabled = true;
    api('/api/documento/' + docAbierto.id + '/datos', { json: {
      tipo: $('d-tipo').value, fecha: $('d-fecha').value, nombre: $('d-nombre').value,
      campos: { proveedor: $('d-proveedor').value, nif: $('d-nif').value, numero: $('d-numero').value,
        base: $('d-base').value, iva: $('d-iva').value, total: $('d-total').value }
    } }).then(function () {
      $('dialogo-datos').close();
      return cargarDocumentos();
    }).catch(function (e) { $('datos-error').textContent = e.message; })
      .then(function () { boton.disabled = false; });
  });
  $('datos-leer').addEventListener('click', function () {
    var boton = this, id = docAbierto.id;
    boton.disabled = true; boton.textContent = '⚡ Leyendo…';
    $('datos-error').textContent = '';
    api('/api/documento/' + id + '/leer', { metodo: 'POST' }).then(cargarDocumentos).then(function () {
      var d = estado.documentos.filter(function (x) { return x.id === id; })[0];
      if (d) abrirDatos(d);
    }).catch(function (e) { $('datos-error').textContent = e.message; })
      .then(function () { boton.disabled = false; boton.textContent = '⚡ Leer automáticamente'; });
  });

  // ---------- Ajustes: ¿a mano o con IA? ----------
  var aj = { opcion: null, proveedor: null, probado: false, primeraVez: false, sondeo: null };

  function abrirAjustes(primeraVez) {
    var a = estado.ajustes || {};
    aj.primeraVez = !!primeraVez;
    aj.opcion = a.modo === 'ia' ? (a.proveedor === 'local' || a.proveedor === 'rapida' ? a.proveedor : 'internet') : (a.modo === 'manual' ? 'manual' : null);
    aj.proveedor = a.proveedor && a.proveedor !== 'local' && a.proveedor !== 'rapida' ? a.proveedor : null;
    aj.probado = a.modo === 'ia';
    $('nif-propio').value = a.nifPropio || '';
    $('clave-ia').value = '';
    $('modelo-ia').value = aj.proveedor ? (a.modelo || '') : '';
    $('ajustes-cancelar').hidden = aj.primeraVez;
    $('ajustes-error').textContent = '';
    $('probar-ok').hidden = true;
    pintarAjustes();
    $('dialogo-ajustes').showModal();
  }
  $('boton-ajustes').addEventListener('click', function () { abrirAjustes(false); });
  $('dialogo-ajustes').addEventListener('cancel', function (ev) { if (aj.primeraVez) ev.preventDefault(); });
  $('dialogo-ajustes').addEventListener('close', function () { clearInterval(aj.sondeo); });
  $('ajustes-cancelar').addEventListener('click', function () { $('dialogo-ajustes').close(); });

  document.querySelectorAll('#opciones-ia .opcion').forEach(function (b) {
    b.addEventListener('click', function () {
      aj.opcion = b.dataset.opcion;
      aj.probado = false;
      $('probar-ok').hidden = true; $('ajustes-error').textContent = '';
      pintarAjustes();
      if (aj.opcion === 'local') comprobarLocal();
    });
  });

  ['claude', 'openai', 'gemini'].forEach(function (p) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'tipo-boton'; b.dataset.proveedor = p;
    b.textContent = { claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini' }[p];
    b.addEventListener('click', function () {
      if (aj.proveedor !== p) { aj.probado = false; $('modelo-ia').value = ''; }
      aj.proveedor = p;
      $('probar-ok').hidden = true; $('ajustes-error').textContent = '';
      pintarAjustes();
    });
    $('proveedores').appendChild(b);
  });

  function proveedorElegido() { return aj.opcion === 'local' || aj.opcion === 'rapida' ? aj.opcion : aj.proveedor; }

  function pintarAjustes() {
    document.querySelectorAll('#opciones-ia .opcion').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.opcion === aj.opcion)); });
    document.querySelectorAll('#proveedores .tipo-boton').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.proveedor === aj.proveedor)); });
    $('panel-local').hidden = aj.opcion !== 'local';
    $('panel-rapida').hidden = aj.opcion !== 'rapida';
    $('panel-internet').hidden = aj.opcion !== 'internet';
    $('internet-pasos').hidden = !aj.proveedor;
    $('zona-nif').hidden = aj.opcion === 'manual' || !aj.opcion;
    var a = estado.ajustes || {};
    $('clave-guardada').hidden = !(a.tieneClave && a.proveedor === aj.proveedor);
    if (aj.proveedor && estado.proveedores) $('modelo-ia').placeholder = estado.proveedores[aj.proveedor].modelo;
    $('probar-ia').hidden = !(aj.opcion === 'local' || aj.opcion === 'rapida' || (aj.opcion === 'internet' && aj.proveedor));
    $('ajustes-guardar').disabled = !(aj.opcion === 'manual' || aj.probado);
    $('ajustes-guardar').textContent = aj.opcion && aj.opcion !== 'manual' && !aj.probado ? 'Pulsa «Probar» antes de guardar' : 'Guardar';
  }

  $('abrir-claves').addEventListener('click', function () {
    if (aj.proveedor && estado.proveedores) window.open(estado.proveedores[aj.proveedor].claves, '_blank');
  });
  $('clave-ia').addEventListener('input', function () { aj.probado = false; $('probar-ok').hidden = true; pintarAjustes(); });

  $('probar-ia').addEventListener('click', function () {
    var boton = this;
    boton.disabled = true; boton.textContent = '🔌 Probando…';
    $('ajustes-error').textContent = ''; $('probar-ok').hidden = true;
    api('/api/ia/probar', { json: { proveedor: proveedorElegido(), clave: $('clave-ia').value, modelo: $('modelo-ia').value } })
      .then(function () { aj.probado = true; $('probar-ok').hidden = false; })
      .catch(function (e) { aj.probado = false; $('ajustes-error').textContent = e.message; })
      .then(function () { boton.disabled = false; boton.textContent = '🔌 Probar'; pintarAjustes(); });
  });

  $('ajustes-guardar').addEventListener('click', function () {
    var cuerpo = { modo: aj.opcion === 'manual' ? 'manual' : 'ia', proveedor: proveedorElegido(), clave: $('clave-ia').value, modelo: $('modelo-ia').value, nifPropio: $('nif-propio').value };
    api('/api/ajustes', { json: cuerpo }).then(function () {
      $('clave-ia').value = '';
      $('dialogo-ajustes').close();
      return api('/api/estado');
    }).then(function (e) { estado.ajustes = e.ajustes; return cargarDocumentos(); })
      .catch(function (e) { $('ajustes-error').textContent = e.message; });
  });

  // IA local (Ollama)
  $('local-descargar-ollama').addEventListener('click', function () { window.open('https://ollama.com/download', '_blank'); });
  $('local-comprobar').addEventListener('click', comprobarLocal);
  $('local-preparar').addEventListener('click', function () {
    api('/api/ia/local/preparar', { json: {} }).then(function () { $('local-progreso').hidden = false; vigilarLocal(); })
      .catch(function (e) { $('ajustes-error').textContent = e.message; });
  });

  function comprobarLocal() {
    $('local-estado').textContent = 'Comprobando…';
    return api('/api/ia/local').then(function (l) {
      $('local-pasos').hidden = l.instalada;
      $('local-preparar-zona').hidden = !l.instalada || l.modeloListo;
      if (!l.instalada) $('local-estado').textContent = 'Primero hay que instalar Ollama, el programa gratuito que hace funcionar la IA en tu ordenador:';
      else if (l.modeloListo) $('local-estado').textContent = '✅ La IA está lista en este ordenador. Pulsa «Probar».';
      else if (l.progreso !== null && l.progreso < 100 && !l.error) { $('local-estado').textContent = 'Descargando la IA… ' + l.progreso + ' %'; vigilarLocal(); }
      else $('local-estado').textContent = 'Ollama está instalado. Falta descargar la IA (unos GB; puede tardar un rato).';
      if (l.error) $('ajustes-error').textContent = l.error;
    });
  }

  function vigilarLocal() {
    clearInterval(aj.sondeo);
    aj.sondeo = setInterval(function () {
      api('/api/ia/local').then(function (l) {
        $('local-progreso').hidden = false;
        $('local-progreso').value = l.progreso || 0;
        $('local-estado').textContent = 'Descargando la IA… ' + (l.progreso || 0) + ' %';
        if (l.error || l.progreso === 100) { clearInterval(aj.sondeo); comprobarLocal(); }
      });
    }, 1500);
  }

  $('filtro-anio').addEventListener('change', pintarLista);
  $('filtro-tipo').addEventListener('change', pintarLista);

  // Comprueba cada pocos segundos si ha llegado algo del móvil.
  setInterval(function () {
    if ($('pantalla-principal').hidden) return;
    api('/api/estado').then(function (e) {
      if (!e.abierta) return mostrar('cerrada');
      if (e.moviles.length > estado.moviles && $('dialogo-movil').open) {
        $('movil-conectado').hidden = false;
        pintarMoviles(e.moviles);
      }
      estado.moviles = e.moviles.length;
      estado.ajustes = e.ajustes;
      pintarExcel(e.excel);
      if (e.ultimoCambio !== estado.ultimoCambio) cargarDocumentos();
    }).catch(function () {});
  }, 3000);

  // ---------- Excel ----------
  function pintarExcel(x) {
    if (!x) return;
    $('boton-excel').hidden = !x.puedeAbrir;
    $('excel-error').textContent = x.error || '';
  }
  $('boton-excel').addEventListener('click', function () {
    api('/api/abrir-excel', { metodo: 'POST' }).catch(function (e) { $('excel-error').textContent = e.message; });
  });

  // ---------- Conectar el móvil ----------
  function pintarMoviles(moviles) {
    var ul = $('lista-moviles');
    ul.textContent = '';
    if (!moviles.length) { var li = document.createElement('li'); li.textContent = 'Ninguno todavía.'; ul.appendChild(li); }
    moviles.forEach(function (m) {
      var li = document.createElement('li');
      li.textContent = m.nombre + ' · desde el ' + new Date(m.desde).toLocaleDateString('es-ES') + ' ';
      var b = document.createElement('button');
      b.className = 'boton pequeno suave'; b.type = 'button'; b.textContent = 'Desconectar';
      b.addEventListener('click', function () {
        if (!confirm('¿Desconectar este móvil? Ya no podrá enviar documentos.')) return;
        api('/api/movil/' + m.id + '/quitar', { metodo: 'POST' }).then(function () {
          return api('/api/estado');
        }).then(function (e) { estado.moviles = e.moviles.length; pintarMoviles(e.moviles); });
      });
      li.appendChild(b);
      ul.appendChild(li);
    });
  }

  $('boton-movil').addEventListener('click', function () {
    $('movil-conectado').hidden = true;
    $('qr').removeAttribute('src');
    $('dialogo-movil').showModal();
    api('/api/emparejar', { metodo: 'POST' }).then(function (r) {
      $('qr').src = r.qr;
      $('qr').dataset.direccion = r.direccion;
    });
    api('/api/estado').then(function (e) { pintarMoviles(e.moviles); });
  });
  $('cerrar-dialogo-movil').addEventListener('click', function () { $('dialogo-movil').close(); });

  // ---------- Añadir desde el ordenador ----------
  function hoy() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  Object.keys(TIPOS).forEach(function (t) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'tipo-boton'; b.dataset.tipo = t; b.textContent = TIPOS[t];
    b.addEventListener('click', function () { estado.tipoTocado = true; elegirTipo(t); });
    $('anadir-tipos').appendChild(b);
  });
  function elegirTipo(t) {
    estado.tipoAnadir = t;
    document.querySelectorAll('#anadir-tipos .tipo-boton').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.tipo === t));
    });
  }

  $('boton-anadir').addEventListener('click', function () { $('selector-archivos').click(); });
  $('selector-archivos').addEventListener('change', function () {
    estado.archivos = Array.from(this.files);
    this.value = '';
    if (!estado.archivos.length) return;
    $('anadir-resumen').textContent = estado.archivos.length === 1 ? estado.archivos[0].name : estado.archivos.length + ' archivos';
    $('anadir-fecha').value = hoy();
    $('anadir-fecha').dataset.tocada = '';
    estado.tipoTocado = false;
    $('anadir-error').textContent = '';
    elegirTipo(estado.tipoAnadir);
    $('dialogo-anadir').showModal();
  });
  $('anadir-fecha').addEventListener('change', function () { this.dataset.tocada = '1'; });
  $('anadir-cancelar').addEventListener('click', function () { $('dialogo-anadir').close(); });
  $('anadir-guardar').addEventListener('click', function () {
    var boton = this; boton.disabled = true; boton.textContent = 'Guardando…';
    var fecha = $('anadir-fecha').value || hoy();
    estado.archivos.reduce(function (p, archivo) {
      return p.then(function () {
        var auto = estado.ajustes && estado.ajustes.modo === 'ia';
        var nombre = archivo.name.replace(/\.[^.]+$/, '');
        var datos = { nombre: nombre, nombreAutomatico: nombre, tipo: estado.tipoAnadir, fecha: fecha, mime: archivo.type,
          tipoPorIA: auto && !estado.tipoTocado, fechaPorIA: auto && !$('anadir-fecha').dataset.tocada };
        return api('/api/anadir', { cuerpo: archivo, cabeceras: { 'X-Caja-Datos': encodeURIComponent(JSON.stringify(datos)), 'Content-Type': 'application/octet-stream' } });
      });
    }, Promise.resolve()).then(function () {
      $('dialogo-anadir').close();
      return cargarDocumentos();
    }).catch(function (e) { $('anadir-error').textContent = e.message; })
      .then(function () { boton.disabled = false; boton.textContent = 'Guardar'; });
  });

  iniciar();
})();
