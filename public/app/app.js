'use strict';
/* Pantallas de la app de escritorio. Habla con el servidor local (127.0.0.1). */
(function () {
  // La llave del panel llega en la dirección (#llave=...) y no sale de esta ventana.
  var llave = new URLSearchParams(location.hash.slice(1)).get('llave') || sessionStorage.getItem('llave');
  if (llave) sessionStorage.setItem('llave', llave);
  history.replaceState(null, '', location.pathname);

  var TIPOS = CajaFormato.TIPOS;
  var CAMPOS = CajaCampos.CAMPOS;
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
      if (e.organizacion) estado.org = e.organizacion;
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
      return api('/api/estado');
    }).then(function (e) {
      if (e.organizacion) estado.org = e.organizacion;
      pintarFiltros();
      pintarLista();
      intentarVer();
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
    var pr = $('filtro-proyecto'), prActual = pr.value;
    pr.textContent = '';
    pr.appendChild(new Option('Todos', ''));
    org().proyectos.forEach(function (p) { pr.appendChild(new Option(p.nombre, p.id)); });
    pr.value = org().proyectos.some(function (p) { return p.id === estado.vista; }) ? estado.vista : '';
    var tipo = $('filtro-tipo');
    if (tipo.options.length === 1) Object.keys(TIPOS).forEach(function (t) { tipo.appendChild(new Option(TIPOS[t], t)); });
  }

  var NOMBRES_T = { T1: '1.er trimestre (enero a marzo)', T2: '2.º trimestre (abril a junio)', T3: '3.er trimestre (julio a septiembre)', T4: '4.º trimestre (octubre a diciembre)' };

  // ---------- Mis proyectos: un apartado para cada uno ----------
  function pintarProyectos() {
    var cont = $('tarjetas-proyectos');
    cont.textContent = '';
    var tarjeta = function (clase, icono, titulo, docs, alPulsar) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'tarjeta-proyecto ' + clase;
      var i = document.createElement('span'); i.className = 'icono'; i.textContent = icono;
      var t = document.createElement('strong'); t.textContent = titulo;
      b.appendChild(i); b.appendChild(t);
      if (docs) {
        var total = docs.reduce(function (a, d) { return a + (d.campos && typeof d.campos.importe === 'number' ? d.campos.importe : 0); }, 0);
        var c = document.createElement('span'); c.className = 'cifras';
        c.textContent = (docs.length === 1 ? '1 documento' : docs.length + ' documentos') + (total ? ' · ' + euros(Math.round(total * 100) / 100) : '');
        b.appendChild(c);
        var revisar = docs.filter(function (d) { return faltanDe(d).length || (d.ia && d.ia.estado === 'error' && !d.revisado); }).length;
        if (revisar) { var f = document.createElement('span'); f.className = 'aviso-falta'; f.textContent = '⚠️ ' + revisar + ' por completar'; b.appendChild(f); }
      }
      b.addEventListener('click', alPulsar);
      cont.appendChild(b);
    };
    org().proyectos.forEach(function (p) {
      tarjeta('', '🗂️', p.nombre, estado.documentos.filter(function (d) { return d.proyecto === p.id; }), function () { entrar(p.id); });
    });
    if (org().proyectos.length > 1) tarjeta('todos', '📚', 'Todos los documentos', estado.documentos, function () { entrar('todos'); });
    tarjeta('nuevo', '➕', 'Nuevo proyecto', null, function () { $('boton-organizar').click(); setTimeout(function () { $('nuevo-proyecto').focus(); }, 50); });
  }

  function entrar(vista) {
    estado.vista = vista;
    $('filtro-proyecto').value = vista && vista !== 'todos' ? vista : '';
    $('titulo-proyecto').textContent = vista === 'todos' ? 'Todos los documentos' : nombreProyecto(vista);
    $('filtro-anio').value = '';
    pintarLista();
    window.scrollTo(0, 0);
  }
  $('volver-proyectos').addEventListener('click', function () { estado.vista = null; pintarLista(); });
  $('anadir-aqui').addEventListener('click', function () {
    if (estado.vista && estado.vista !== 'todos') estado.proyectoAnadir = estado.vista;
    $('selector-archivos').click();
  });

  function pintarLista() {
    if (estado.vista && estado.vista !== 'todos' && !nombreProyecto(estado.vista)) estado.vista = null; // proyecto borrado
    $('vista-proyectos').hidden = !!estado.vista;
    $('vista-documentos').hidden = !estado.vista;
    if (!estado.vista) return pintarProyectos();
    $('titulo-proyecto').textContent = estado.vista === 'todos' ? 'Todos los documentos' : nombreProyecto(estado.vista);
    var anio = $('filtro-anio').value, tipo = $('filtro-tipo').value, proyecto = $('filtro-proyecto').value;
    var docs = estado.documentos.filter(function (d) { return (!anio || d.anio === anio) && (!tipo || d.tipo === tipo) && (!proyecto || d.proyecto === proyecto); });
    var lista = $('lista');
    lista.textContent = '';
    $('vacio').hidden = docs.length > 0;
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

  var NOMBRES_CAMPO = { fecha: 'fecha' };
  CAMPOS.forEach(function (c) { NOMBRES_CAMPO[c.clave] = c.etiqueta.toLowerCase(); });

  function org() { return estado.org || { proyectos: [], pagos: [], categorias: [] }; }
  function nombrePago(p) { return p.nombre + (p.ultimos4 ? ' ····' + p.ultimos4 : ''); }
  function opcionesDe(lista) {
    if (lista === 'pagos') return org().pagos.map(function (p) { return { id: p.id, nombre: nombrePago(p) }; });
    return (org()[lista] || []).map(function (x) { return { id: x.id, nombre: x.nombre }; });
  }
  function nombreEnLista(lista, id) {
    var o = opcionesDe(lista).filter(function (x) { return x.id === id; })[0];
    return o ? o.nombre : '';
  }
  function nombreProyecto(id) {
    var p = org().proyectos.filter(function (x) { return x.id === id; })[0];
    return p ? p.nombre : '';
  }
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
    if (c.concepto && c.proveedor) partes.push(c.concepto);
    if (c.categoria) partes.push(nombreEnLista('categorias', c.categoria));
    if (c.pago) partes.push(nombreEnLista('pagos', c.pago));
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
    if (org().proyectos.length > 1 && estado.vista === 'todos') {
      var etiqueta = document.createElement('span');
      etiqueta.className = 'proyecto';
      etiqueta.textContent = nombreProyecto(d.proyecto);
      nombre.appendChild(etiqueta);
    }
    nombre.appendChild(document.createTextNode((c.proveedor || c.concepto || d.nombre) + (d.origen === 'movil' ? '  📱' : '')));
    if (d.adjuntos && d.adjuntos.length) {
      var clip = document.createElement('span'); clip.className = 'clip';
      clip.textContent = '📎 ' + (d.adjuntos.length + 1);
      clip.title = (d.adjuntos.length + 1) + ' documentos en este gasto';
      nombre.appendChild(clip);
    }
    var det = detalleDe(d);
    var detalle = document.createElement('span');
    detalle.className = 'detalle' + (det.alerta ? ' alerta' : '');
    detalle.textContent = det.texto;
    info.appendChild(nombre); info.appendChild(detalle);
    var importe = document.createElement('span');
    importe.className = 'importe' + (typeof c.importe === 'number' ? '' : ' sin-importe');
    importe.textContent = typeof c.importe === 'number' ? euros(c.importe) : '—';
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

  // Las casillas salen de CajaCampos: para añadir una, basta con añadirla allí.
  CAMPOS.forEach(function (c) {
    var label = document.createElement('label');
    if (c.tipo === 'textoLargo') label.className = 'doble';
    label.appendChild(document.createTextNode(c.etiqueta + (c.tipo === 'euros' ? ' (€)' : '') + ' '));
    var campo;
    if (c.tipo === 'textoLargo') { campo = document.createElement('textarea'); campo.maxLength = 1000; campo.rows = 2; }
    else if (c.tipo === 'lista') campo = document.createElement('select');
    else {
      campo = document.createElement('input'); campo.type = 'text';
      if (c.tipo === 'euros' || c.tipo === 'porcentaje') campo.inputMode = 'decimal';
      if (c.tipo === 'porcentaje') campo.placeholder = '21';
      if (c.tipo === 'texto') campo.maxLength = 160;
    }
    if (c.ayuda) campo.title = c.ayuda;
    campo.id = 'c-' + c.clave;
    label.appendChild(campo);
    $('d-campos').appendChild(label);
  });

  function rellenarSelect(sel, opciones, valor, vacio) {
    sel.textContent = '';
    if (vacio) sel.appendChild(new Option(vacio, ''));
    opciones.forEach(function (o) { sel.appendChild(new Option(o.nombre, o.id)); });
    if (valor && !opciones.some(function (o) { return o.id === valor; })) sel.appendChild(new Option('(borrado)', valor));
    sel.value = valor || '';
  }

  function abrirDatos(d) {
    docAbierto = d;
    var c = d.campos || {};
    rellenarSelect($('d-proyecto'), org().proyectos, d.proyecto);
    $('d-proyecto').parentNode.hidden = org().proyectos.length < 2;
    $('d-tipo').value = TIPOS[d.tipo] ? d.tipo : 'otro';
    $('d-fecha').value = d.fecha || '';
    var faltan = faltanDe(d);
    CAMPOS.forEach(function (k) {
      var campo = $('c-' + k.clave), v = c[k.clave];
      if (k.tipo === 'lista') rellenarSelect(campo, opcionesDe(k.lista), v, '— Elige —');
      else if (k.tipo === 'euros') campo.value = aTexto(v);
      else if (k.tipo === 'porcentaje') campo.value = typeof v === 'number' ? String(v).replace('.', ',') : '';
      else campo.value = v || '';
      campo.classList.toggle('falta', faltan.indexOf(k.clave) >= 0);
    });
    $('d-fecha').classList.toggle('falta', faltan.indexOf('fecha') >= 0);
    $('d-nombre').value = d.nombre || '';
    $('datos-error').textContent = '';
    var aviso = '';
    if (d.ia && d.ia.estado === 'error' && !d.revisado) aviso = '⚠️ ' + d.ia.mensaje;
    else if (faltan.length) aviso = '⚠️ No se ha podido leer: ' + faltan.map(function (k) { return NOMBRES_CAMPO[k]; }).join(', ') + '. Rellénalo a mano mirando el documento (botón 👁️ Ver).';
    $('datos-ia-error').textContent = aviso;
    $('datos-ia-error').className = aviso ? 'aviso-faltan' : '';
    $('datos-leer').hidden = !(estado.ajustes && estado.ajustes.proveedor);
    pintarAdjuntos(d);
    if (!$('dialogo-datos').open) $('dialogo-datos').showModal();
  }

  // ---------- Otros documentos del mismo gasto ----------
  function pintarAdjuntos(d) {
    var ul = $('lista-adjuntos');
    ul.textContent = '';
    (d.adjuntos || []).forEach(function (a) {
      var li = document.createElement('li');
      var n = document.createElement('span'); n.textContent = '📄 ' + a.nombre + (a.origen === 'movil' ? '  📱' : '');
      var ver = document.createElement('button');
      ver.type = 'button'; ver.className = 'boton pequeno'; ver.textContent = 'Ver';
      ver.disabled = !!a.danado;
      ver.addEventListener('click', function () {
        window.open('/api/documento/' + d.id + '/adjunto/' + a.id + '?llave=' + encodeURIComponent(llave), '_blank');
      });
      var quitar = document.createElement('button');
      quitar.type = 'button'; quitar.className = 'boton pequeno suave'; quitar.textContent = 'Quitar';
      quitar.addEventListener('click', function () {
        if (!confirm('¿Quitar «' + a.nombre + '»? Se moverá a la carpeta Papelera.')) return;
        api('/api/documento/' + d.id + '/adjunto/' + a.id + '/papelera', { metodo: 'POST' }).then(refrescarDatos);
      });
      li.appendChild(n); li.appendChild(ver); li.appendChild(quitar);
      ul.appendChild(li);
    });
  }
  function refrescarDatos() {
    var id = docAbierto && docAbierto.id;
    return cargarDocumentos().then(function () {
      var d = estado.documentos.filter(function (x) { return x.id === id; })[0];
      if (d) { docAbierto = d; pintarAdjuntos(d); }
    });
  }
  function subirAdjuntos(idDoc, archivos) {
    return archivos.reduce(function (p, archivo) {
      return p.then(function () {
        var datos = { nombre: archivo.name, mime: archivo.type || 'application/octet-stream' };
        return api('/api/documento/' + idDoc + '/adjuntos', { cuerpo: archivo, cabeceras: { 'X-Caja-Datos': encodeURIComponent(JSON.stringify(datos)), 'Content-Type': 'application/octet-stream' } });
      });
    }, Promise.resolve());
  }
  $('anadir-adjunto').addEventListener('click', function () { $('selector-adjuntos').click(); });
  $('selector-adjuntos').addEventListener('change', function () {
    var archivos = Array.from(this.files);
    this.value = '';
    if (!archivos.length || !docAbierto) return;
    var boton = $('anadir-adjunto');
    boton.disabled = true; boton.textContent = 'Guardando…';
    subirAdjuntos(docAbierto.id, archivos).then(refrescarDatos)
      .catch(function (e) { $('datos-error').textContent = e.message; })
      .then(function () { boton.disabled = false; boton.textContent = '➕ Añadir otro documento'; });
  });

  $('datos-ver').addEventListener('click', function () { if (docAbierto) verDocumento(docAbierto.id); });
  $('datos-cancelar').addEventListener('click', function () { $('dialogo-datos').close(); });
  $('datos-guardar').addEventListener('click', function () {
    var boton = this;
    if (!$('d-fecha').value) { $('datos-error').textContent = 'Pon la fecha del documento.'; return; }
    boton.disabled = true;
    api('/api/documento/' + docAbierto.id + '/datos', { json: {
      tipo: $('d-tipo').value, fecha: $('d-fecha').value, nombre: $('d-nombre').value, proyecto: $('d-proyecto').value,
      campos: CAMPOS.reduce(function (o, c) { o[c.clave] = $('c-' + c.clave).value; return o; }, {})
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
    $('zona-nif').hidden = aj.opcion !== 'rapida';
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
  $('filtro-proyecto').addEventListener('change', pintarLista);

  // Comprueba cada pocos segundos si ha llegado algo del móvil.
  setInterval(function () {
    var cerrada = !$('pantalla-cerrada').hidden || !$('pantalla-rescatar').hidden;
    if ($('pantalla-principal').hidden && !cerrada) return;
    api('/api/estado').then(function (e) {
      if (e.ver) window.cajaVer(e.ver);
      if (cerrada) return;
      if (!e.abierta) return mostrar('cerrada');
      if (e.moviles.length > estado.moviles && $('dialogo-movil').open) {
        $('movil-conectado').hidden = false;
        pintarMoviles(e.moviles);
      }
      estado.moviles = e.moviles.length;
      estado.ajustes = e.ajustes;
      if (e.organizacion) estado.org = e.organizacion;
      pintarExcel(e.excel);
      if (e.ultimoCambio !== estado.ultimoCambio) cargarDocumentos();
    }).catch(function () {});
  }, 3000);

  // ---------- Excel ----------
  function pintarExcel(x) {
    if (!x) return;
    estado.excel = x;
    $('excel-copia-texto').textContent = x.copia ? '☁️ Se copia también en: ' + x.copia : '';
    $('boton-copia-excel').textContent = x.copia ? 'Cambiar' : '☁️ Guardar una copia del Excel en Proton Drive u otra nube';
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
  function elegirJuntos(si) {
    estado.juntos = si;
    document.querySelectorAll('#anadir-juntos .tipo-boton').forEach(function (b) {
      b.setAttribute('aria-pressed', String((b.dataset.juntos === 'si') === si));
    });
    $('nota-juntos').hidden = !si;
  }
  document.querySelectorAll('#anadir-juntos .tipo-boton').forEach(function (b) {
    b.addEventListener('click', function () { elegirJuntos(b.dataset.juntos === 'si'); });
  });
  function elegirTipo(t) {
    estado.tipoAnadir = t;
    document.querySelectorAll('#anadir-tipos .tipo-boton').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.tipo === t));
    });
  }

  function pintarProyectosAnadir() {
    var zona = $('anadir-proyectos');
    zona.textContent = '';
    var lista = org().proyectos;
    if (!lista.some(function (p) { return p.id === estado.proyectoAnadir; })) estado.proyectoAnadir = lista.length === 1 ? lista[0].id : null;
    lista.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'tipo-boton'; b.textContent = p.nombre;
      b.setAttribute('aria-pressed', String(p.id === estado.proyectoAnadir));
      b.addEventListener('click', function () { estado.proyectoAnadir = p.id; pintarProyectosAnadir(); });
      zona.appendChild(b);
    });
    zona.hidden = zona.previousElementSibling.hidden = lista.length < 2;
  }

  $('boton-anadir').addEventListener('click', function () {
    if (estado.vista && estado.vista !== 'todos') estado.proyectoAnadir = estado.vista;
    $('selector-archivos').click();
  });
  $('selector-archivos').addEventListener('change', function () {
    estado.archivos = Array.from(this.files);
    this.value = '';
    if (!estado.archivos.length) return;
    $('anadir-resumen').textContent = estado.archivos.length === 1 ? estado.archivos[0].name : estado.archivos.length + ' archivos';
    $('zona-juntos').hidden = estado.archivos.length < 2;
    $('primero-juntos').textContent = estado.archivos[0].name;
    elegirJuntos(false);
    $('anadir-fecha').value = hoy();
    $('anadir-fecha').dataset.tocada = '';
    estado.tipoTocado = false;
    $('anadir-error').textContent = '';
    elegirTipo(estado.tipoAnadir);
    pintarProyectosAnadir();
    $('dialogo-anadir').showModal();
  });
  $('anadir-fecha').addEventListener('change', function () { this.dataset.tocada = '1'; });
  $('anadir-cancelar').addEventListener('click', function () { $('dialogo-anadir').close(); });
  $('anadir-guardar').addEventListener('click', function () {
    if (!estado.proyectoAnadir) { $('anadir-error').textContent = 'Elige el proyecto.'; return; }
    var boton = this; boton.disabled = true; boton.textContent = 'Guardando…';
    var fecha = $('anadir-fecha').value || hoy();
    var principales = estado.juntos ? estado.archivos.slice(0, 1) : estado.archivos;
    var extra = estado.juntos ? estado.archivos.slice(1) : [];
    principales.reduce(function (p, archivo) {
      return p.then(function () {
        var auto = estado.ajustes && estado.ajustes.modo === 'ia';
        var nombre = archivo.name.replace(/\.[^.]+$/, '');
        var datos = { nombre: nombre, nombreAutomatico: nombre, tipo: estado.tipoAnadir, fecha: fecha, mime: archivo.type, proyecto: estado.proyectoAnadir,
          tipoPorIA: auto && !estado.tipoTocado, fechaPorIA: auto && !$('anadir-fecha').dataset.tocada };
        return api('/api/anadir', { cuerpo: archivo, cabeceras: { 'X-Caja-Datos': encodeURIComponent(JSON.stringify(datos)), 'Content-Type': 'application/octet-stream' } })
          .then(function (r) { return extra.length ? subirAdjuntos(r.id, extra) : null; });
      });
    }, Promise.resolve()).then(function () {
      $('dialogo-anadir').close();
      return cargarDocumentos();
    }).catch(function (e) { $('anadir-error').textContent = e.message; })
      .then(function () { boton.disabled = false; boton.textContent = 'Guardar'; });
  });

  // ---------- Proyectos, métodos de pago y categorías ----------
  var TIPOS_PAGO = CajaCampos.TIPOS_PAGO;
  Object.keys(TIPOS_PAGO).forEach(function (t) { $('nuevo-pago-tipo').appendChild(new Option(TIPOS_PAGO[t], t)); });
  $('nuevo-pago-tipo').value = 'tarjeta';

  function recargarOrg() {
    return api('/api/estado').then(function (e) {
      if (e.organizacion) estado.org = e.organizacion;
      pintarOrganizar(); pintarFiltros(); pintarLista();
    });
  }
  function guardarOrg(ruta, cuerpo) {
    $('organizar-error').textContent = '';
    return api(ruta, { json: cuerpo || {} }).then(recargarOrg).catch(function (e) { $('organizar-error').textContent = e.message; return recargarOrg(); });
  }
  function campoTexto(valor, max) {
    var i = document.createElement('input');
    i.type = 'text'; i.maxLength = max || 60; i.value = valor || '';
    return i;
  }
  function botonBorrar(alPulsar) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'boton pequeno suave'; b.textContent = '🗑️ Borrar';
    b.addEventListener('click', alPulsar);
    return b;
  }
  function soloNumeros(input) {
    input.addEventListener('input', function () { input.value = input.value.replace(/\D/g, '').slice(0, 4); });
  }

  function pintarOrganizar() {
    var o = org();
    var ul = $('org-proyectos'); ul.textContent = '';
    o.proyectos.forEach(function (p) {
      var li = document.createElement('li');
      var nombre = campoTexto(p.nombre);
      nombre.setAttribute('aria-label', 'Nombre del proyecto');
      nombre.addEventListener('change', function () { guardarOrg('/api/proyectos/' + p.id + '/renombrar', { nombre: nombre.value }); });
      li.appendChild(nombre);
      var n = estado.documentos.filter(function (d) { return d.proyecto === p.id; }).length;
      var cuenta = document.createElement('span'); cuenta.className = 'nota';
      cuenta.textContent = n === 1 ? '1 documento' : n + ' documentos';
      li.appendChild(cuenta);
      li.appendChild(botonBorrar(function () {
        if (!confirm('¿Borrar el proyecto «' + p.nombre + '»?')) return;
        guardarOrg('/api/proyectos/' + p.id + '/borrar');
      }));
      ul.appendChild(li);
    });

    ul = $('org-pagos'); ul.textContent = '';
    o.pagos.forEach(function (p) {
      var li = document.createElement('li');
      var tipo = document.createElement('select');
      tipo.setAttribute('aria-label', 'Tipo de pago');
      Object.keys(TIPOS_PAGO).forEach(function (t) { tipo.appendChild(new Option(TIPOS_PAGO[t], t)); });
      tipo.value = p.tipo;
      var nombre = campoTexto(p.nombre);
      nombre.setAttribute('aria-label', 'Nombre del método de pago');
      var cuatro = campoTexto(p.ultimos4 || '', 4);
      cuatro.className = 'ultimos4'; cuatro.inputMode = 'numeric'; cuatro.placeholder = '4 últimos nº';
      cuatro.setAttribute('aria-label', '4 últimos números de la tarjeta');
      cuatro.hidden = p.tipo !== 'tarjeta';
      soloNumeros(cuatro);
      var guardar = function () {
        if (cuatro.value && cuatro.value.length !== 4) { $('organizar-error').textContent = 'De la tarjeta, escribe solo los 4 últimos números.'; return; }
        guardarOrg('/api/pagos/' + p.id, { tipo: tipo.value, nombre: nombre.value, ultimos4: tipo.value === 'tarjeta' ? cuatro.value : '' });
      };
      tipo.addEventListener('change', guardar); nombre.addEventListener('change', guardar); cuatro.addEventListener('change', guardar);
      [tipo, nombre, cuatro].forEach(function (e) { li.appendChild(e); });
      li.appendChild(botonBorrar(function () {
        if (!confirm('¿Borrar «' + nombrePago(p) + '»?')) return;
        guardarOrg('/api/pagos/' + p.id + '/borrar');
      }));
      ul.appendChild(li);
    });

    ul = $('org-categorias'); ul.textContent = '';
    o.categorias.forEach(function (c) {
      var li = document.createElement('li');
      var nombre = campoTexto(c.nombre);
      nombre.setAttribute('aria-label', 'Nombre de la categoría');
      nombre.addEventListener('change', function () { guardarOrg('/api/categorias/' + c.id, { nombre: nombre.value }); });
      li.appendChild(nombre);
      li.appendChild(botonBorrar(function () {
        if (!confirm('¿Borrar la categoría «' + c.nombre + '»?')) return;
        guardarOrg('/api/categorias/' + c.id + '/borrar');
      }));
      ul.appendChild(li);
    });
    $('nuevo-pago-4').hidden = $('nuevo-pago-tipo').value !== 'tarjeta';
  }

  soloNumeros($('nuevo-pago-4'));
  $('nuevo-pago-tipo').addEventListener('change', function () {
    $('nuevo-pago-4').hidden = this.value !== 'tarjeta';
    if (!$('nuevo-pago-nombre').value) $('nuevo-pago-nombre').placeholder = this.value === 'tarjeta' ? 'Nombre (p. ej. Visa BBVA)' : TIPOS_PAGO[this.value];
  });
  $('anadir-proyecto').addEventListener('click', function () {
    var nombre = $('nuevo-proyecto').value.trim();
    if (!nombre) { $('organizar-error').textContent = 'Escribe el nombre del proyecto.'; return; }
    guardarOrg('/api/proyectos', { nombre: nombre }).then(function () { $('nuevo-proyecto').value = ''; });
  });
  $('anadir-pago').addEventListener('click', function () {
    var tipo = $('nuevo-pago-tipo').value;
    var nombre = $('nuevo-pago-nombre').value.trim() || (tipo === 'tarjeta' ? '' : TIPOS_PAGO[tipo]);
    var cuatro = tipo === 'tarjeta' ? $('nuevo-pago-4').value : '';
    if (!nombre) { $('organizar-error').textContent = 'Ponle un nombre a la tarjeta, por ejemplo «Visa BBVA».'; return; }
    if (cuatro && cuatro.length !== 4) { $('organizar-error').textContent = 'De la tarjeta, escribe solo los 4 últimos números.'; return; }
    guardarOrg('/api/pagos', { tipo: tipo, nombre: nombre, ultimos4: cuatro }).then(function () {
      $('nuevo-pago-nombre').value = ''; $('nuevo-pago-4').value = '';
    });
  });
  $('anadir-categoria').addEventListener('click', function () {
    var nombre = $('nueva-categoria').value.trim();
    if (!nombre) { $('organizar-error').textContent = 'Escribe el nombre de la categoría.'; return; }
    guardarOrg('/api/categorias', { nombre: nombre }).then(function () { $('nueva-categoria').value = ''; });
  });
  [['nuevo-proyecto', 'anadir-proyecto'], ['nuevo-pago-nombre', 'anadir-pago'], ['nuevo-pago-4', 'anadir-pago'], ['nueva-categoria', 'anadir-categoria']].forEach(function (par) {
    $(par[0]).addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); $(par[1]).click(); } });
  });
  $('boton-organizar').addEventListener('click', function () {
    $('organizar-error').textContent = '';
    pintarOrganizar();
    $('dialogo-organizar').showModal();
  });
  $('cerrar-organizar').addEventListener('click', function () { $('dialogo-organizar').close(); });

  // ---------- Copia del Excel en la nube ----------
  function pintarCopia() {
    var x = estado.excel || {};
    $('estado-copia').textContent = x.copia ? '✅ Ahora se copia en: ' + x.copia : 'Ahora no se guarda ninguna copia.';
    $('quitar-copia-excel').hidden = !x.copia;
    $('elegir-carpeta-excel').hidden = !x.puedeElegir;
    return api('/api/excel/nubes').then(function (r) {
      var cont = $('nubes'); cont.textContent = '';
      r.nubes.forEach(function (n) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'tipo-boton';
        b.textContent = '☁️ Usar ' + n.nombre;
        b.title = n.ruta;
        b.setAttribute('aria-pressed', String(!!x.copia && x.copia.indexOf(n.ruta) === 0));
        b.addEventListener('click', function () { guardarCopia(n.ruta, true); });
        cont.appendChild(b);
      });
      $('sin-proton').hidden = r.nubes.some(function (n) { return /^Proton/.test(n.nombre); });
    });
  }
  function guardarCopia(ruta, subcarpeta) {
    $('excel-copia-error').textContent = '';
    return api('/api/excel/copia', { json: { ruta: ruta, subcarpeta: subcarpeta } })
      .then(function () { return api('/api/estado'); })
      .then(function (e) { pintarExcel(e.excel); return pintarCopia(); })
      .catch(function (e) { $('excel-copia-error').textContent = e.message; });
  }
  $('boton-copia-excel').addEventListener('click', function () {
    $('excel-copia-error').textContent = '';
    pintarCopia();
    $('dialogo-excel').showModal();
  });
  $('buscar-nubes').addEventListener('click', pintarCopia);
  $('descargar-proton').addEventListener('click', function () { window.open('https://proton.me/drive/download', '_blank'); });
  $('elegir-carpeta-excel').addEventListener('click', function () {
    api('/api/excel/elegir', { metodo: 'POST' }).then(function (r) { if (r.ruta) return guardarCopia(r.ruta, false); })
      .catch(function (e) { $('excel-copia-error').textContent = e.message; });
  });
  $('quitar-copia-excel').addEventListener('click', function () { guardarCopia('', false); });
  $('cerrar-excel').addEventListener('click', function () { $('dialogo-excel').close(); });

  // ---------- Enlaces «📄 Ver» del Excel ----------
  // La app de escritorio llama a cajaVer(id) cuando se pulsa un enlace caja-documentos://ver/ID.
  window.cajaVer = function (id) {
    if (!/^[a-f0-9]{16,40}$/.test(String(id))) return;
    estado.verPendiente = id;
    $('aviso-ver').hidden = false;
    if (!$('pantalla-principal').hidden) cargarDocumentos();
  };
  function intentarVer() {
    var id = estado.verPendiente;
    if (!id || $('pantalla-principal').hidden) return;
    estado.verPendiente = null;
    $('aviso-ver').hidden = true;
    var d = estado.documentos.filter(function (x) { return x.id === id; })[0];
    if (!d) { $('excel-error').textContent = 'No encuentro ese documento en tu caja: puede que lo hayas quitado.'; return; }
    document.querySelectorAll('dialog[open]').forEach(function (x) { if (x.id !== 'dialogo-ajustes') x.close(); });
    entrar(d.proyecto);
    abrirDatos(d);
    if (!d.danado) verDocumento(d.id);
  }

  iniciar();
})();
