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
      $('carpeta').textContent = e.carpeta;
      pintarExcel(e.excel);
      if (!e.creada) return mostrar('bienvenida');
      if (!e.abierta) return mostrar('cerrada');
      mostrar('principal');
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

  function fila(d) {
    var f = document.createElement('div');
    f.className = 'doc';
    var fecha = document.createElement('span');
    fecha.className = 'fecha';
    fecha.textContent = d.fecha ? d.fecha.split('-').reverse().join('/') : '';
    var nombre = document.createElement('span');
    nombre.className = 'nombre';
    nombre.textContent = d.nombre + (d.origen === 'movil' ? '  📱' : '');
    var tipo = document.createElement('select');
    tipo.className = 'tipo tipo-' + d.tipo;
    tipo.setAttribute('aria-label', 'Tipo de documento');
    Object.keys(TIPOS).forEach(function (t) { tipo.appendChild(new Option(TIPOS[t], t)); });
    tipo.value = d.tipo;
    tipo.addEventListener('change', function () {
      api('/api/documento/' + d.id + '/tipo', { json: { tipo: tipo.value } }).then(cargarDocumentos);
    });
    var ver = document.createElement('button');
    ver.className = 'boton pequeno';
    ver.type = 'button';
    ver.textContent = 'Ver';
    ver.addEventListener('click', function () {
      window.open('/api/documento/' + d.id + '?llave=' + encodeURIComponent(llave), '_blank');
    });
    var quitar = document.createElement('button');
    quitar.className = 'boton pequeno suave';
    quitar.type = 'button';
    quitar.textContent = 'Quitar';
    quitar.addEventListener('click', function () {
      if (!confirm('¿Quitar «' + d.nombre + '»? Se moverá a la carpeta Papelera.')) return;
      api('/api/documento/' + d.id + '/papelera', { metodo: 'POST' }).then(cargarDocumentos);
    });
    if (d.danado) { tipo.disabled = true; ver.disabled = true; }
    [fecha, nombre, tipo, ver, quitar].forEach(function (e) { f.appendChild(e); });
    return f;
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
    b.addEventListener('click', function () { elegirTipo(t); });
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
    $('anadir-error').textContent = '';
    elegirTipo(estado.tipoAnadir);
    $('dialogo-anadir').showModal();
  });
  $('anadir-cancelar').addEventListener('click', function () { $('dialogo-anadir').close(); });
  $('anadir-guardar').addEventListener('click', function () {
    var boton = this; boton.disabled = true; boton.textContent = 'Guardando…';
    var fecha = $('anadir-fecha').value || hoy();
    estado.archivos.reduce(function (p, archivo) {
      return p.then(function () {
        var datos = { nombre: archivo.name.replace(/\.[^.]+$/, ''), tipo: estado.tipoAnadir, fecha: fecha, mime: archivo.type };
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
