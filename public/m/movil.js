'use strict';
/*
 * Web del móvil: foto → PDF → candado (con la clave pública del ordenador)
 * → cola "Pendiente" en el móvil → envío al ordenador → "Guardado".
 * El documento se cifra ANTES de guardarse en la cola o de salir del móvil.
 */
(function () {
  var F = CajaFormato;
  // App en internet (https): funciona sin el ordenador y envía todo a Proton Drive.
  var WEB = !!document.querySelector('meta[name="docubox-web"]');
  var $ = function (id) { return document.getElementById(id); };
  var CONEXION = 'caja-conexion';
  var conexion = JSON.parse(localStorage.getItem(CONEXION) || 'null'); // { token, clave }
  // Copia de la conexión en una cookie: en iPhone, al poner el icono en la pantalla de inicio,
  // Safari le pasa las cookies (no el resto de datos), así el icono nace ya conectado.
  function guardarCookie() {
    try {
      document.cookie = 'caja-c=' + (conexion ? conexion.token + '~' + conexion.clave : '') +
        '; path=/m/; max-age=' + (conexion ? 31536000 : 0) + '; SameSite=Lax';
    } catch (e) {}
  }
  if (!conexion) {
    var mc = /(?:^|;\s*)caja-c=([^;]+)/.exec(document.cookie || '');
    if (mc && mc[1].indexOf('~') > 0) {
      conexion = { token: mc[1].split('~')[0], clave: mc[1].split('~')[1] };
      try { localStorage.setItem(CONEXION, JSON.stringify(conexion)); } catch (e) {}
    }
  }
  var modo = localStorage.getItem('caja-modo') || 'manual'; // 'manual' o 'ia' (lo decide el ordenador)
  function ponerModo(m) { if (m) { modo = m; localStorage.setItem('caja-modo', m); } }
  var actual = { paginas: [], pdf: null, tipo: null, proyecto: null };
  // Proyectos, casillas del formulario y listas del ordenador (copia para usarlos sin conexión).
  var org = JSON.parse(localStorage.getItem('caja-org') || 'null') || {};
  org = { proyectos: org.proyectos || [], listas: org.listas || [], campos: org.campos || CajaCampos.CAMPOS, camposPorOpcion: org.camposPorOpcion || {} };
  function ponerOrg(d) {
    if (!d || !Array.isArray(d.proyectos)) return;
    org = { proyectos: d.proyectos, listas: d.listas || [], campos: d.campos && d.campos.length ? d.campos : CajaCampos.CAMPOS, camposPorOpcion: d.camposPorOpcion || {} };
    localStorage.setItem('caja-org', JSON.stringify(org));
  }
  // Las casillas: las de la opción elegida si tiene formulario propio; si no, las generales
  // (o el formulario corto, si es Documentación)
  function campos() { return CajaCampos.deOpcion(org, actual && actual.ruta && actual.ruta.opcion, actual && actual.tipo); }
  var camposPintados = null;
  function listaPorId(id) { return org.listas.filter(function (l) { return l.id === id; })[0]; }

  function mostrar(nombre) {
    document.querySelectorAll('.vista').forEach(function (v) { v.hidden = v.id !== 'vista-' + nombre; });
    window.scrollTo(0, 0);
  }

  // ------------------------- Cola guardada en el móvil (IndexedDB) -------------------------
  var bd = new Promise(function (ok, mal) {
    var p = indexedDB.open('caja-documentos', 1);
    p.onupgradeneeded = function () { p.result.createObjectStore('envios', { keyPath: 'id' }); };
    p.onsuccess = function () { ok(p.result); };
    p.onerror = function () { mal(p.error); };
  });
  function tx(modo, fn) {
    return bd.then(function (db) {
      return new Promise(function (ok, mal) {
        var t = db.transaction('envios', modo), almacen = t.objectStore('envios'), r = fn(almacen);
        t.oncomplete = function () { ok(r && r.result); };
        t.onerror = function () { mal(t.error); };
      });
    });
  }
  var todos = function () { return tx('readonly', function (s) { return s.getAll(); }); };
  var guardarEnvio = function (e) { return tx('readwrite', function (s) { return s.put(e); }); };

  // ------------------------- Conectar (emparejar) -------------------------
  function nombreMovil() {
    var ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    var m = /Android[^;]*;\s*([^;)]+?)(?:\sBuild|\))/.exec(ua);
    if (m && m[1] && !/^K$/.test(m[1])) return 'Android ' + m[1].trim();
    return /Android/.test(ua) ? 'Android' : 'Móvil';
  }

  // La conexión también va en la dirección (#c=…): así el icono de la pantalla de inicio
  // la conserva (en iPhone, el icono no comparte datos con Safari).
  function guardarEnDireccion() {
    if (WEB) {
      var d = localStorage.getItem('caja-d');
      if (d) history.replaceState(null, '', location.pathname + '#d=' + d);
      return;
    }
    guardarCookie();
    if (conexion) history.replaceState(null, '', location.pathname + '#c=' + conexion.token + '~' + conexion.clave);
  }
  (function leerDeDireccion() {
    var c = new URLSearchParams(location.hash.slice(1)).get('c');
    if (!c || c.indexOf('~') < 0) return;
    var partes = c.split('~');
    conexion = { token: partes[0], clave: partes[1] };
    localStorage.setItem(CONEXION, JSON.stringify(conexion));
  })();

  // App en internet: proyectos, casillas y listas llegan en el código QR (#d=…, comprimido).
  function inflar(bytes) {
    var ds = new DecompressionStream('deflate-raw');
    return new Response(new Blob([bytes]).stream().pipeThrough(ds)).text();
  }
  function leerConfigWeb() {
    var d = new URLSearchParams(location.hash.slice(1)).get('d');
    var guardada = localStorage.getItem('caja-d');
    if (!d) {
      if (guardada) conexion = { web: true };
      return Promise.resolve(false);
    }
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('Este móvil es demasiado antiguo para DocuBox. Actualiza el sistema del móvil.'));
    return inflar(F.deBase64Url(d)).then(function (texto) {
      var cfg = JSON.parse(texto);
      ponerOrg(cfg);
      localStorage.setItem('caja-d', d);
      conexion = { web: true };
      localStorage.setItem(CONEXION, JSON.stringify(conexion));
      return d !== guardada;
    }, function () { throw new Error('El código no se ha leído bien. Vuelve a escanearlo.'); });
  }

  function emparejarSiHaceFalta() {
    if (WEB) return leerConfigWeb();
    var p = new URLSearchParams(location.hash.slice(1));
    if (!p.get('e') || !p.get('k')) return Promise.resolve(false);
    history.replaceState(null, '', location.pathname);
    return fetch('/api/emparejar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codigo: p.get('e'), nombre: nombreMovil() })
    }).then(function (r) {
      return r.json().then(function (d) {
        if (!r.ok) throw new Error(d.error || 'No se ha podido conectar');
        // La clave pública viene del QR (no del servidor): así el candado es el de TU ordenador.
        conexion = { token: d.token, clave: p.get('k') };
        ponerModo(d.modo);
        ponerOrg(d);
        localStorage.setItem(CONEXION, JSON.stringify(conexion));
        return true;
      });
    });
  }

  // ------------------------- Fotos -------------------------
  function fotoAJpeg(archivo) {
    return new Promise(function (ok, mal) {
      var url = URL.createObjectURL(archivo), img = new Image();
      img.onload = function () {
        var max = 2200, escala = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * escala);
        c.height = Math.round(img.naturalHeight * escala);
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (blob) {
          if (!blob) return mal(new Error('No se ha podido leer la foto'));
          blob.arrayBuffer().then(function (buf) {
            ok({ bytes: new Uint8Array(buf), ancho: c.width, alto: c.height, vista: URL.createObjectURL(blob) });
          });
        }, 'image/jpeg', 0.82);
      };
      img.onerror = function () { URL.revokeObjectURL(url); mal(new Error('No se ha podido leer la foto')); };
      img.src = url;
    });
  }

  function hoy() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function empezar() {
    var ultimo = localStorage.getItem('caja-ultimo-proyecto');
    actual = { paginas: [], pdf: null, tipo: null, proyecto: null, extra: [], requeridos: {} };
    pintarExtra();
    if (org.proyectos.length === 1) actual.proyecto = org.proyectos[0].id;
    else if (org.proyectos.some(function (p) { return p.id === ultimo; })) actual.proyecto = ultimo;
    $('fecha').value = hoy();
    $('fecha').dataset.tocada = '';
    $('error-revisar').textContent = '';
    $('lista-campos').textContent = ''; // documento nuevo: casillas vacías
    pintarCampos();
    $('campos').open = false;
    $('nota-campos').textContent = modo === 'ia'
      ? 'Lo que dejes vacío lo intentará leer el ordenador. Lo que no consiga leer te lo marcará en rojo.'
      : 'Si no los tienes ahora, puedes rellenarlos después en el ordenador.';
    $('nota-tipo-ia').hidden = modo !== 'ia';
    pintarTipos();
  }
  $('fecha').addEventListener('change', function () { this.dataset.tocada = '1'; });

  // Las casillas son las del ordenador: el móvil las recibe al conectar y enseña el mismo formulario.
  function pintarCampos() {
    var cont = $('lista-campos');
    // lo ya escrito se conserva al cambiar de formulario (p. ej. las notas)
    var escritos = {};
    Array.prototype.forEach.call(cont.querySelectorAll('[id^="c-"]'), function (e) { escritos[e.id] = e.value; });
    cont.textContent = '';
    camposPintados = campos();
    camposPintados.forEach(function (c) {
      var label = document.createElement('label');
      label.textContent = c.etiqueta + (c.requerida ? ' *' : '') + (c.tipo === 'euros' ? ' (€)' : '') + ' ';
      var campo;
      if (c.tipo === 'lista') {
        campo = document.createElement('select');
        rellenarLista(campo, c.lista, '');
      } else if (c.tipo === 'textoLargo') {
        campo = document.createElement('textarea'); campo.maxLength = 1000; campo.rows = 2;
      } else {
        campo = document.createElement('input');
        campo.type = c.tipo === 'fecha' ? 'date' : 'text';
        if (c.tipo === 'euros' || c.tipo === 'porcentaje' || c.tipo === 'numero') { campo.inputMode = 'decimal'; campo.placeholder = c.tipo === 'euros' ? '0,00' : c.tipo === 'porcentaje' ? '21' : ''; }
        else if (c.tipo === 'texto') { campo.maxLength = 160; if (c.ayuda) campo.placeholder = c.ayuda; }
      }
      campo.id = 'c-' + c.clave;
      if (escritos[campo.id]) campo.value = escritos[campo.id];
      label.appendChild(campo);
      if (c.tipo === 'lista') label.appendChild(botonNuevaOpcion(c, campo));
      cont.appendChild(label);
    });
  }

  function rellenarLista(select, listaId, valor) {
    select.textContent = '';
    select.appendChild(new Option('— Elige —', ''));
    var l = listaPorId(listaId);
    (l ? l.opciones : []).forEach(function (x) { select.appendChild(new Option(x.nombre, x.id)); });
    select.value = valor || '';
  }

  // «Nueva opción»: se añade en el ordenador (hace falta tenerlo conectado) y aparece en la lista.
  function botonNuevaOpcion(c, select) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'nueva-opcion'; b.textContent = 'Nueva opción';
    b.addEventListener('click', function () {
      var fila = document.createElement('span'); fila.className = 'fila-nueva';
      var i = document.createElement('input'); i.type = 'text'; i.maxLength = 60; i.placeholder = 'Nombre de la opción';
      var ok = document.createElement('button'); ok.type = 'button'; ok.textContent = 'Añadir';
      var aviso = document.createElement('small'); aviso.className = 'error';
      ok.addEventListener('click', function () {
        var nombre = i.value.trim(); if (!nombre) return;
        if (WEB) { // se guarda en el móvil; el ordenador la añade a su lista al recoger el documento
          var l = listaPorId(c.lista);
          if (!l) return;
          var existe = l.opciones.filter(function (x) { return x.nombre.toLowerCase() === nombre.toLowerCase(); })[0];
          var op = existe || { id: 'n' + idAleatorio().slice(0, 12), nombre: nombre, nueva: true };
          if (!existe) l.opciones.push(op);
          localStorage.setItem('caja-org', JSON.stringify(org));
          rellenarLista(select, c.lista, op.id);
          fila.remove(); b.hidden = false;
          return;
        }
        if (!conexion) { aviso.textContent = 'Primero conecta el móvil con el ordenador.'; return; }
        ok.disabled = true;
        fetch('/api/opcion', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Caja-Token': conexion.token },
          body: JSON.stringify({ lista: c.lista, nombre: nombre })
        }).then(function (r) {
          if (!r.ok) throw new Error('fallo');
          return r.json();
        }).then(function (op) {
          var l = listaPorId(c.lista);
          if (l && !l.opciones.some(function (x) { return x.id === op.id; })) l.opciones.push(op);
          localStorage.setItem('caja-org', JSON.stringify(org));
          rellenarLista(select, c.lista, op.id);
          fila.remove(); b.hidden = false;
        }).catch(function () {
          aviso.textContent = 'No se ha podido añadir. Para añadir opciones, el ordenador tiene que estar encendido, con DocuBox abierto y en la misma wifi.';
          ok.disabled = false;
        });
      });
      fila.appendChild(i); fila.appendChild(ok); fila.appendChild(aviso);
      b.hidden = true; b.parentNode.appendChild(fila); i.focus();
    });
    return b;
  }

  // Opciones añadidas en el móvil (sin conexión) que se han elegido en este documento.
  function opcionesNuevas(valores) {
    var salida = [];
    if (!valores) return salida;
    campos().forEach(function (k) {
      if (k.tipo !== 'lista' || !valores[k.clave]) return;
      var l = listaPorId(k.lista);
      var op = l && l.opciones.filter(function (x) { return x.id === valores[k.clave] && x.nueva; })[0];
      if (op) salida.push({ lista: k.lista, id: op.id, nombre: op.nombre });
    });
    return salida;
  }

  function leerCampos() {
    var c = {}, alguno = false;
    campos().forEach(function (k) {
      var v = $('c-' + k.clave).value.trim();
      if (v) alguno = true;
      c[k.clave] = v;
    });
    return alguno ? c : undefined;
  }

  // Casillas marcadas «Hay que rellenarla» que siguen vacías.
  function faltanRequeridas() {
    return campos().filter(function (k) { return k.requerida && !$('c-' + k.clave).value.trim(); });
  }

  function recibirArchivo(archivo) {
    if (!archivo) return;
    $('error-inicio').textContent = '';
    if (archivo.type === 'application/pdf') {
      empezar();
      return archivo.arrayBuffer().then(function (b) {
        actual.pdf = { bytes: new Uint8Array(b), nombre: archivo.name.replace(/\.pdf$/i, '') };
        pintarPaginas(); mostrar('revisar');
      });
    }
    if ($('vista-revisar').hidden) empezar();
    return fotoAJpeg(archivo).then(function (p) {
      actual.paginas.push(p); pintarPaginas(); mostrar('revisar');
    }).catch(function (e) { $('error-inicio').textContent = e.message; $('error-revisar').textContent = e.message; });
  }

  function pintarPaginas() {
    var cont = $('paginas'); cont.textContent = '';
    if (actual.pdf) {
      var d = document.createElement('div'); d.className = 'pdf'; d.textContent = '' + actual.pdf.nombre + '.pdf';
      cont.appendChild(d);
    }
    actual.paginas.forEach(function (p, i) {
      var fig = document.createElement('figure');
      var img = document.createElement('img'); img.src = p.vista; img.alt = 'Página ' + (i + 1);
      var cap = document.createElement('figcaption'); cap.textContent = 'Página ' + (i + 1) + ' ';
      var q = document.createElement('button'); q.type = 'button'; q.textContent = 'Quitar'; q.className = 'quitar';
      q.addEventListener('click', function () {
        actual.paginas.splice(i, 1);
        if (!actual.paginas.length && !actual.pdf) return mostrar('inicio');
        pintarPaginas();
      });
      cap.appendChild(q); fig.appendChild(img); fig.appendChild(cap); cont.appendChild(fig);
    });
    $('otra-pagina').hidden = !!actual.pdf;
  }

  // Otros documentos del mismo gasto (contrato, presupuesto…)
  function pintarExtra() {
    var ul = $('lista-extra'); ul.textContent = '';
    actual.extra.forEach(function (x, i) {
      var li = document.createElement('li');
      var n = document.createElement('span'); n.textContent = '' + x.nombre;
      var q = document.createElement('button'); q.type = 'button'; q.className = 'quitar'; q.textContent = 'Quitar';
      q.addEventListener('click', function () { actual.extra.splice(i, 1); pintarExtra(); });
      li.appendChild(n); li.appendChild(q); ul.appendChild(li);
    });
  }
  function recibirExtra(archivos) {
    return archivos.reduce(function (p, archivo) {
      return p.then(function () {
        if (archivo.type === 'application/pdf') {
          return archivo.arrayBuffer().then(function (b) { actual.extra.push({ nombre: archivo.name, mime: 'application/pdf', bytes: new Uint8Array(b) }); });
        }
        return fotoAJpeg(archivo).then(function (f) {
          URL.revokeObjectURL(f.vista);
          var nombre = (archivo.name && !/^image\.\w+$/i.test(archivo.name) ? archivo.name.replace(/\.[^.]+$/, '') : 'Foto ' + (actual.extra.length + 1)) + '.jpg';
          actual.extra.push({ nombre: nombre, mime: 'image/jpeg', bytes: f.bytes });
        });
      });
    }, Promise.resolve()).then(pintarExtra).catch(function (e) { $('error-revisar').textContent = e.message; });
  }

  // Donativos e Inversiones: cada gestión lleva sus documentos obligatorios
  function obligatorios() { return actual.ruta ? CAT.requeridos(actual.ruta.opcion) : []; }
  function pintarRequeridos() {
    var nombres = obligatorios(), cont = $('lista-requeridos'); cont.textContent = '';
    $('zona-requeridos').hidden = !nombres.length;
    nombres.forEach(function (nombre) {
      var x = actual.requeridos[nombre];
      var caja = document.createElement('div'); caja.className = 'requerido'; caja.dataset.nombre = nombre;
      var t = document.createElement('strong'); t.textContent = nombre; caja.appendChild(t);
      var i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*,application/pdf'; i.hidden = true;
      i.addEventListener('change', function () { var a = this.files[0]; this.value = ''; if (a) recibirRequerido(nombre, a); });
      var b = document.createElement('button'); b.type = 'button'; b.className = 'boton secundario';
      b.textContent = x ? '✓ Subido · cambiar' : '📎 Subir ' + nombre;
      b.addEventListener('click', function () { i.click(); });
      caja.appendChild(b); caja.appendChild(i); cont.appendChild(caja);
    });
    return nombres.filter(function (n) { return !actual.requeridos[n]; });
  }
  function recibirRequerido(nombre, archivo) {
    var doc = actual;
    var listo = archivo.type === 'application/pdf'
      ? archivo.arrayBuffer().then(function (b) { return { nombre: nombre + '.pdf', mime: 'application/pdf', bytes: new Uint8Array(b) }; })
      : fotoAJpeg(archivo).then(function (f) { URL.revokeObjectURL(f.vista); return { nombre: nombre + '.jpg', mime: 'image/jpeg', bytes: f.bytes }; });
    listo.then(function (x) { doc.requeridos[nombre] = x; pintarTipos(); }).catch(function (e) { $('error-revisar').textContent = e.message; });
  }

  var sinAntes = false;
  function pintarTipos() {
    var zona = $('proyectos'); zona.textContent = '';
    org.proyectos.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'tipo'; b.textContent = p.nombre;
      b.setAttribute('aria-pressed', String(actual.proyecto === p.id));
      b.addEventListener('click', function () { if (actual.proyecto !== p.id) actual.ruta = null; actual.proyecto = p.id; pintarTipos(); });
      zona.appendChild(b);
    });
    $('zona-proyecto').hidden = true; // ya no hay proyectos
    if (org.proyectos.length) actual.proyecto = org.proyectos[0].id;
    pintarRuta();
    // si la opción elegida tiene otro formulario, se cambia (lo escrito se conserva)
    if (camposPintados && campos() !== camposPintados) pintarCampos();
    // Presupuestos mensuales: se sube el archivo, con su nombre y las casillas que se hayan añadido
    var sin = !!actual.ruta && CAT.sinFormulario(actual.ruta.opcion);
    $('zona-tipo').hidden = sin;
    $('campos').querySelector('summary').hidden = sin;
    $('nota-campos').hidden = sin;
    if (sin) $('campos').open = true;
    else if (sinAntes) $('campos').open = false;
    sinAntes = sin;
    var cont = $('tipos'); cont.textContent = '';
    Object.keys(F.TIPOS).forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'tipo'; b.textContent = F.TIPOS[t];
      b.setAttribute('aria-pressed', String(actual.tipo === t));
      b.addEventListener('click', function () {
        actual.tipo = t;
        pintarTipos(); // (y el formulario, si cambia)
      });
      cont.appendChild(b);
    });
    var faltaProyecto = false, faltaDoc = false;
    var faltaApartado = actual.ruta && (!CAT.rutaValida(proyectoActual(), actual.ruta) || (actual.tipo && !CAT.admiteTipo(actual.ruta.opcion, actual.tipo)));
    var listo = !faltaProyecto && !faltaApartado && (actual.tipo || sin || modo === 'ia');
    var faltan = pintarRequeridos();
    if (listo && faltan.length) listo = false, faltaDoc = true;
    $('guardar').disabled = !listo;
    $('guardar').textContent = listo ? 'Guardar' : faltaDoc ? 'Sube los dos documentos obligatorios para guardar' : faltaProyecto ? 'Elige el proyecto para guardar' : faltaApartado ? 'Elige el apartado para guardar' : 'Elige qué es para guardar';
  }

  // ----- ¿Dónde va? Opción (Personal / Empresarial) y apartados -----
  var CAT = CajaCatalogo;
  function proyectoActual() {
    return org.proyectos[0] || null; // ya no hay proyectos: uno solo por dentro
  }
  function pintarRuta() {
    var p = proyectoActual();
    $('zona-ruta').hidden = !p;
    if (!p) return;
    // Documentación va solo en las opciones de documentación; lo demás, en las otras
    var vale = function (id) { return !actual.tipo || CAT.admiteTipo(id, actual.tipo); };
    if (actual.ruta && !vale(actual.ruta.opcion)) actual.ruta = null;
    var zona = $('ruta-areas'); zona.textContent = '';
    CAT.AREAS.forEach(function (area) {
      var caja = document.createElement('div'); caja.className = 'area area-' + area.id;
      var h = document.createElement('h3'); h.textContent = area.nombre; caja.appendChild(h);
      var chips = document.createElement('div'); chips.className = 'chips';
      var deArea = area.opciones.filter(vale);
      if (!deArea.length) return;
      // todas las opciones a la vista
      deArea.forEach(function (id) {
        var elegida = actual.ruta && actual.ruta.opcion === id;
        var b = document.createElement('button'); b.type = 'button';
        b.className = 'chip' + (elegida ? ' elegida' : '');
        b.style.setProperty('--c', CAT.OPCIONES[id].color);
        b.textContent = CAT.OPCIONES[id].nombre;
        b.addEventListener('click', function () { actual.ruta = elegida ? null : { opcion: id, partes: [] }; pintarTipos(); });
        chips.appendChild(b);
      });
      caja.appendChild(chips);
      zona.appendChild(caja);
    });
    // apartados (desplegables encadenados)
    var cont = $('ruta-apartados'); cont.textContent = '';
    if (!actual.ruta) return;
    var arbolR = function () { return CAT.arbolPara(actual.ruta.opcion, p, actual.tipo); }; // Documentación: solo sus sitios
    var nodos = arbolR(), padre = null;
    var opR = CAT.OPCIONES[actual.ruta.opcion];
    for (var nivel = 0; ; nivel++) {
      if (!nodos.length) {
        if (nivel === 0 && !opR.libre) { var v = document.createElement('p'); v.className = 'nota'; v.textContent = 'Todavía no hay nada aquí.'; cont.appendChild(v); }
        if (nivel === 0 && opR.libre) cont.appendChild(botonNuevoRuta(actual.ruta.partes.slice(0, 0), null));
        if (nivel > 0 && padre && padre.admiteHijos) cont.appendChild(botonNuevoRuta(actual.ruta.partes.slice(0, nivel), padre));
        break;
      }
      var conVacio = padre && padre.colgable;
      if (actual.ruta.partes[nivel] && !nodos.some(function (x) { return x.id === actual.ruta.partes[nivel]; })) actual.ruta.partes = actual.ruta.partes.slice(0, nivel);
      if (!actual.ruta.partes[nivel] && !conVacio) actual.ruta.partes[nivel] = nodos[0].id;
      var op = CAT.OPCIONES[actual.ruta.opcion];
      var l = document.createElement('label');
      var queNivel = nivel === 0 ? (op.libre ? op.bloque : 'apartado') : padre && padre.bloqueHijos ? padre.bloqueHijos : '';
      l.textContent = queNivel ? queNivel.charAt(0).toUpperCase() + queNivel.slice(1) : '';
      var esLados = nodos.every(function (n) { return n.fijo; }) && !conVacio && nodos.length > 1 && padre;
      var nombreDe = function (n) { return nivel === 0 && n.tipo ? n.etiqueta + ' (' + CAT.nombreTipo(actual.ruta.opcion, n.tipo) + ')' : n.etiqueta; };
      if (esLados) {
        // Ingresos / Gastos, Inversión / Beneficio: dos botones
        var botones = document.createElement('div'); botones.className = 'lados';
        nodos.forEach(function (n) {
          var b = document.createElement('button'); b.type = 'button';
          b.className = 'tipo' + (actual.ruta.partes[nivel] === n.id ? ' ' : '');
          b.setAttribute('aria-pressed', actual.ruta.partes[nivel] === n.id ? 'true' : 'false');
          b.textContent = n.nombre;
          (function (nv, id) { b.addEventListener('click', function () { actual.ruta.partes = actual.ruta.partes.slice(0, nv); actual.ruta.partes[nv] = id; pintarTipos(); }); })(nivel, n.id);
          botones.appendChild(b);
        });
        l.appendChild(botones);
      } else if (nodos.length === 1 && !conVacio) {
        // un solo sitio posible: se dice, sin un desplegable que no sirve para nada
        var t = document.createElement('span'); t.className = 'unico'; t.textContent = nombreDe(nodos[0]);
        l.appendChild(t);
      } else {
        var sel = document.createElement('select');
        if (conVacio) sel.appendChild(new Option('— Aquí mismo —', ''));
        nodos.forEach(function (n) { sel.appendChild(new Option(nombreDe(n), n.id)); });
        sel.value = actual.ruta.partes[nivel] || '';
        (function (nv, s2) {
          s2.addEventListener('change', function () {
            actual.ruta.partes = actual.ruta.partes.slice(0, nv);
            if (s2.value) actual.ruta.partes[nv] = s2.value;
            pintarTipos();
          });
        })(nivel, sel);
        l.appendChild(sel);
      }
      cont.appendChild(l);
      // + para crear al mismo nivel (empresa, apartado…), como en el ordenador
      if ((!esLados || (op.lados && nivel === 1)) && ((nivel === 0 && CAT.admiteEnRaiz(actual.ruta.opcion)) || (padre && padre.admiteHijos))) cont.appendChild(botonNuevoRuta(actual.ruta.partes.slice(0, nivel), padre));
      var elegido = nodos.filter(function (n) { return n.id === actual.ruta.partes[nivel]; })[0];
      if (!elegido) break;
      // billetera: su dirección, para copiarla o compartirla
      if (elegido.datos && elegido.datos.direccion) cont.appendChild(direccionBilletera(elegido));
      // si lo elegido no tiene nada dentro pero se puede, + para crear dentro
      if (!elegido.hijos.length && elegido.admiteHijos) { cont.appendChild(botonNuevoRuta(actual.ruta.partes.slice(0, nivel + 1), elegido)); break; }
      padre = elegido; nodos = elegido.hijos;
    }
    actual.ruta.partes = actual.ruta.partes.slice(0, CAT.camino(arbolR(), actual.ruta.partes).length);
  }

  // ----- Crear en el móvil (empresas, inversiones, apartados…). Viaja con el documento y el ordenador lo crea. -----
  function direccionBilletera(n) {
    var caja = document.createElement('div'); caja.className = 'billetera';
    var t = document.createElement('p'); t.className = 'nota';
    t.textContent = [n.datos.moneda, n.datos.red].filter(Boolean).join(' · ');
    var dir = document.createElement('code'); dir.textContent = n.datos.direccion;
    var b = document.createElement('button'); b.type = 'button'; b.className = 'boton secundario'; b.textContent = 'Compartir dirección';
    b.addEventListener('click', function () {
      var texto = n.datos.direccion;
      if (navigator.share) navigator.share({ title: n.nombre, text: texto }).catch(function () { /* cancelado */ });
      else if (navigator.clipboard) navigator.clipboard.writeText(texto).then(function () { b.textContent = '✓ Copiada'; });
    });
    if (t.textContent) caja.appendChild(t);
    caja.appendChild(dir); caja.appendChild(b);
    return caja;
  }
  function botonNuevoRuta(rutaPadre, padre) {
    var op = CAT.OPCIONES[actual.ruta.opcion];
    var esBloque = !rutaPadre.length;
    var bloque = CAT.bloqueDe(actual.ruta.opcion, proyectoActual(), rutaPadre);
    var femenino = ['cuenta', 'empresa', 'billetera', 'inversión'].indexOf(bloque) >= 0;
    var que = (femenino ? 'Nueva ' : 'Nuevo ') + bloque + (bloque === 'apartado' && padre ? ' en «' + padre.nombre + '»' : '');
    var campos = CAT.camposDeBloque(actual.ruta.opcion, proyectoActual(), rutaPadre);
    var campoNombre = campos && campos.filter(function (c) { return c.nombre; })[0];
    var zona = document.createElement('div'); zona.className = 'nuevo-ruta-zona';
    var b = document.createElement('button'); b.type = 'button'; b.className = 'nuevo-ruta'; b.textContent = '+ ' + que;
    b.addEventListener('click', function () {
      b.hidden = true;
      var f = document.createElement('div'); f.className = 'form-nuevo';
      var nombre = document.createElement('input'); nombre.type = 'text'; nombre.maxLength = 60; nombre.placeholder = campoNombre ? campoNombre.etiqueta : 'Nombre';
      f.appendChild(nombre);
      var tipo = null;
      if (esBloque && op.libre && op.tipos) {
        tipo = document.createElement('select');
        tipo.appendChild(new Option('— Tipo —', ''));
        op.tipos.forEach(function (t) { tipo.appendChild(new Option(t.nombre, t.id)); });
        f.appendChild(tipo);
      }
      var err = document.createElement('p'); err.className = 'error';
      var crear = document.createElement('button'); crear.type = 'button'; crear.className = 'boton crear'; crear.textContent = 'Crear';
      var cancelar = document.createElement('button'); cancelar.type = 'button'; cancelar.className = 'boton secundario'; cancelar.textContent = 'Cancelar';
      cancelar.addEventListener('click', function () { f.remove(); b.hidden = false; });
      crear.addEventListener('click', function () {
        var n = nombre.value.trim();
        if (!n) { err.textContent = 'Escribe el nombre.'; return; }
        if (tipo && !tipo.value) { err.textContent = 'Elige el tipo.'; return; }
        var r = crearEnMovil(rutaPadre, n, tipo ? tipo.value : undefined, campoNombre);
        if (r.error) { err.textContent = r.error; return; }
        actual.ruta.partes = r.ruta;
        pintarTipos();
      });
      var fila = document.createElement('div'); fila.className = 'fila-botones'; fila.appendChild(cancelar); fila.appendChild(crear);
      f.appendChild(err); f.appendChild(fila);
      zona.appendChild(f);
      nombre.focus();
    });
    zona.appendChild(b);
    return zona;
  }
  function crearEnMovil(rutaPadre, nombre, tipo, campoNombre) {
    var p = proyectoActual(), opcion = actual.ruta.opcion, op = CAT.OPCIONES[opcion];
    p.arboles = p.arboles || {};
    if (!Array.isArray(p.arboles[opcion])) p.arboles[opcion] = [];
    var lista = p.arboles[opcion];
    for (var i = 0; i < rutaPadre.length; i++) {
      var x = lista.filter(function (n) { return n.id === rutaPadre[i]; })[0];
      // Billeteras cripto, Proyectos…: el apartado fijo se guarda la primera vez que se crea algo dentro
      if (!x && i === 0 && !op.libre) { x = { id: rutaPadre[0], fijo: true, hijos: [] }; lista.push(x); }
      if (!x) return { error: 'No se encuentra dónde crearlo.' };
      lista = x.hijos = x.hijos || [];
    }
    if (op.ampliable && rutaPadre.length === (op.lados ? 1 : 0) && op.apartados.some(function (a) { return a.nombre.toLowerCase() === nombre.toLowerCase(); })) return { error: 'Ya hay uno con ese nombre.' };
    if (lista.some(function (n) { return !n.fijo && n.nombre.toLowerCase() === nombre.toLowerCase(); })) return { error: 'Ya hay uno con ese nombre.' };
    var nuevo = { id: 'n' + idAleatorio().slice(0, 12), nombre: nombre, hijos: [], nuevo: true };
    if (campoNombre) { nuevo.datos = {}; nuevo.datos[campoNombre.clave] = nombre; }
    if (!rutaPadre.length && tipo) nuevo.tipo = tipo;
    if (!rutaPadre.length && op.libre && op.ladosPrimerNivel) nuevo.hijos = op.ladosPrimerNivel.map(function (l) { return { id: l.id, nombre: l.nombre, fijo: true, hijos: [] }; });
    lista.push(nuevo);
    localStorage.setItem('caja-org', JSON.stringify(org));
    return { ruta: rutaPadre.concat(nuevo.id) };
  }
  // Nombres del camino, para que el ordenador cree lo que no tenga (lo creado en el móvil)
  function nombresRuta(ruta) {
    if (!ruta) return undefined;
    return CAT.camino(CAT.arbol(ruta.opcion, proyectoActual()), ruta.partes).map(function (n) {
      var o = { id: n.id, nombre: n.nombre };
      if (n.tipo) o.tipo = n.tipo;
      if (n.fijo) o.fijo = true;
      return o;
    });
  }

  function idAleatorio() {
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    return Array.from(b, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
  }

  function rutaGuardar() {
    return actual.ruta && CAT.rutaValida(proyectoActual(), actual.ruta) ? { opcion: actual.ruta.opcion, partes: actual.ruta.partes.slice() } : undefined;
  }

  function guardar() {
    var faltan = faltanRequeridas();
    if (faltan.length) {
      $('error-revisar').textContent = 'Falta rellenar: ' + faltan.map(function (k) { return k.etiqueta; }).join(', ') + '.';
      return;
    }
    var sinSubir = obligatorios().filter(function (n) { return !actual.requeridos[n]; });
    if (sinSubir.length) { $('error-revisar').textContent = 'Falta subir: ' + sinSubir.join(', ') + '.'; return; }
    // lo que va con el documento: los obligatorios y los demás
    var extras = obligatorios().map(function (n) { return actual.requeridos[n]; }).concat(actual.extra);
    $('error-revisar').textContent = '';
    var boton = $('guardar'); boton.disabled = true; boton.textContent = 'Guardando…';
    try {
      var fecha = /^\d{4}-\d{2}-\d{2}$/.test($('fecha').value) ? $('fecha').value : hoy();
      var campos = leerCampos();
      var sinForm = !!rutaGuardar() && CAT.sinFormulario(rutaGuardar().opcion);
      var tipo = sinForm ? CAT.TIPO_DOC : actual.tipo || 'otro';
      var etiqueta = (campos && (campos.titulo || campos.proveedor || campos.concepto)) || (sinForm ? 'Presupuesto ' + CAT.nombres(proyectoActual(), rutaGuardar()).pop() : actual.tipo ? F.TIPOS[actual.tipo] : 'Documento');
      etiqueta += ' ' + fecha.split('-').reverse().join('/');
      var etiquetaBase = etiqueta;
      var contenido = actual.pdf ? actual.pdf.bytes : fotosAPdf(actual.paginas);
      var nombre = actual.pdf ? actual.pdf.nombre : etiqueta;
      var datos = {
        nombre: nombre, nombreAutomatico: actual.pdf ? undefined : nombre,
        tipo: tipo, fecha: fecha, mime: 'application/pdf', proyecto: actual.proyecto || undefined, ruta: rutaGuardar(),
        paginas: actual.pdf ? undefined : actual.paginas.length, origen: 'movil',
        campos: campos,
        tipoPorIA: modo === 'ia' && !actual.tipo,
        fechaPorIA: modo === 'ia' && !$('fecha').dataset.tocada
      };
      var caja = WEB ? null : F.crearCaja(datos, contenido, F.deBase64Url(conexion.clave));
      if (actual.proyecto) localStorage.setItem('caja-ultimo-proyecto', actual.proyecto);
      var proyecto = org.proyectos.filter(function (p) { return p.id === actual.proyecto; })[0];
      if (rutaGuardar()) etiqueta = CAT.nombres(proyectoActual(), rutaGuardar()).join(' › ') + ' · ' + etiqueta;
      var clave = WEB ? null : F.deBase64Url(conexion.clave);
      var adjuntos = WEB ? [] : extras.map(function (x) {
        return { id: idAleatorio(), caja: F.crearCaja({ nombre: x.nombre, mime: x.mime, origen: 'movil', anadido: new Date().toISOString() }, x.bytes, clave) };
      });
      if (extras.length) etiqueta += ' · 📎 ' + (extras.length + 1);
      var idEnvio = idAleatorio();
      // PDF con los datos dentro, listo para «Enviar a Proton Drive» (el ordenador los lee al importarlo).
      var meta = { v: 1, id: idEnvio, fecha: fecha, proyecto: actual.proyecto || '', ruta: rutaGuardar(), rutaNombres: nombresRuta(rutaGuardar()), tipo: tipo, nombre: nombre, campos: campos || {}, extras: extras.length, nuevas: opcionesNuevas(campos) };
      var pdfProton = actual.pdf ? (ponerDatosEnPdf(actual.pdf.bytes, meta) || actual.pdf.bytes) : fotosAPdf(actual.paginas, meta);
      var proton = {
        nombre: nombreSeguro(etiquetaBase + ' ' + idEnvio.slice(0, 6)) + '.pdf',
        pdf: pdfProton,
        extras: extras.map(function (x) { return { nombre: x.nombre, mime: x.mime, bytes: x.bytes }; })
      };
      var envio = { id: idEnvio, carpeta: F.carpetaDe(fecha), proyecto: actual.proyecto || '', caja: caja, adjuntos: adjuntos, proton: proton, etiqueta: etiqueta, creado: Date.now(), estado: 'pendiente' };
    } catch (e) {
      $('error-revisar').textContent = 'No se ha podido preparar el documento: ' + e.message;
      boton.disabled = false; boton.textContent = 'Guardar';
      return;
    }
    actual.paginas.forEach(function (p) { URL.revokeObjectURL(p.vista); });
    guardarEnvio(envio).then(function () {
      mostrar('inicio');
      return pintarEnvios();
    }).then(enviarPendientes).catch(function (e) {
      $('error-revisar').textContent = 'No se ha podido guardar en el móvil: ' + e.message;
      boton.disabled = false; boton.textContent = 'Guardar';
    });
  }

  // ------------------------- Envío al ordenador -------------------------
  var enviando = false;
  function enviarPendientes() {
    if (WEB || enviando || !conexion) return Promise.resolve();
    enviando = true;
    return todos().then(function (lista) {
      var pendientes = lista.filter(function (e) { return e.estado === 'pendiente'; }).sort(function (a, b) { return a.creado - b.creado; });
      return pendientes.reduce(function (p, e) {
        return p.then(function () {
          var subirPrincipal = e.caja ? fetch('/api/subir', {
            method: 'POST',
            headers: { 'X-Caja-Token': conexion.token, 'X-Caja-Id': e.id, 'X-Caja-Carpeta': e.carpeta, 'X-Caja-Proyecto': e.proyecto || '', 'Content-Type': 'application/octet-stream' },
            body: e.caja
          }).then(function (r) {
            if (r.status === 401) { desconectado(); throw new Error('sin-conexion'); }
            if (!r.ok) throw new Error('fallo');
            e.caja = null; // ya está en el ordenador: borramos la copia del móvil
            return guardarEnvio(e);
          }) : Promise.resolve();
          // Después, los otros documentos del mismo gasto, uno a uno.
          return subirPrincipal.then(function siguiente() {
            if (!e.adjuntos || !e.adjuntos.length) {
              e.estado = 'guardado'; e.guardado = Date.now(); // el PDF para Proton Drive se conserva
              return guardarEnvio(e).then(pintarEnvios);
            }
            var a = e.adjuntos[0];
            return fetch('/api/subir-adjunto', {
              method: 'POST',
              headers: { 'X-Caja-Token': conexion.token, 'X-Caja-De': e.id, 'X-Caja-Id': a.id, 'Content-Type': 'application/octet-stream' },
              body: a.caja
            }).then(function (r) {
              if (r.status === 401) { desconectado(); throw new Error('sin-conexion'); }
              if (!r.ok) throw new Error('fallo');
              e.adjuntos.shift();
              return guardarEnvio(e).then(siguiente);
            });
          });
        });
      }, Promise.resolve());
    }).catch(function () { /* se reintentará solo */ })
      .then(function () { enviando = false; return pintarEnvios(); });
  }

  function desconectado() {
    localStorage.removeItem(CONEXION);
    history.replaceState(null, '', location.pathname);
    conexion = null;
    guardarCookie();
    $('error-conectar').textContent = 'Este móvil se ha desconectado del ordenador. Vuelve a escanear el código QR. Lo que estaba pendiente no se pierde.';
    mostrar('sin-conectar');
  }

  // ------------------------- Enviar a Proton Drive -------------------------
  // Se comparte un PDF por documento (con sus datos dentro) con la app de Proton Drive del móvil.
  // El ordenador lo recoge de su carpeta de Proton Drive cuando DocuBox está abierto.
  var envioPorId = {};
  function nombreSeguro(t) { return String(t || 'Documento').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Documento'; }

  function archivosDe(items) {
    var files = [];
    items.forEach(function (e) {
      files.push(new File([e.proton.pdf], e.proton.nombre, { type: 'application/pdf' }));
      e.proton.extras.forEach(function (x, i) {
        files.push(new File([x.bytes], 'DocuBox-adj-' + e.id + '-' + (i + 1) + '-' + nombreSeguro(x.nombre), { type: x.mime || 'application/octet-stream' }));
      });
    });
    return files;
  }

  function marcarEnviadosAProton(items) {
    return items.reduce(function (p, e) {
      return p.then(function () {
        if (e.estado === 'pendiente') { e.estado = 'proton'; e.caja = null; e.adjuntos = []; }
        e.enviadoProton = true; e.guardado = Date.now(); e.proton = null;
        return guardarEnvio(e);
      });
    }, Promise.resolve()).then(pintarEnvios);
  }

  // Importante: se llama directamente al pulsar el botón (el móvil solo abre «Compartir» si es así).
  function enviarAProton(items) {
    items = items.filter(function (e) { return e && e.proton && (e.estado === 'pendiente' || e.estado === 'guardado'); });
    if (!items.length) return;
    $('error-inicio').textContent = '';
    var datos = { files: archivosDe(items), title: 'DocuBox' };
    if (navigator.share && navigator.canShare && navigator.canShare(datos)) {
      navigator.share(datos).then(function () { return marcarEnviadosAProton(items); }, function (err) {
        if (err && err.name === 'AbortError') return; // lo ha cancelado: sigue pendiente
        $('error-inicio').textContent = 'Este móvil no ha podido abrir «Compartir». Se han descargado los archivos: guárdalos en Proton Drive desde la app Archivos.';
        descargar(datos.files);
      });
      return;
    }
    // Sin «Compartir»: se descargan, y se guardan en Proton Drive desde Archivos.
    descargar(datos.files);
    setTimeout(function () {
      if (confirm('Se han descargado los archivos. Guárdalos en la carpeta DocuBox de Proton Drive (desde la app Archivos).\n\n¿Ya los has guardado en Proton Drive?')) marcarEnviadosAProton(items);
    }, 600);
  }

  function descargar(files) {
    files.forEach(function (f, i) {
      setTimeout(function () {
        var a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
      }, i * 400);
    });
  }

  function pintarEnvios() {
    return todos().then(function (lista) {
      lista.sort(function (a, b) { return b.creado - a.creado; });
      // Guardamos el aviso de los 30 últimos ya enviados.
      lista.filter(function (e) { return e.estado === 'guardado' || e.estado === 'proton'; }).slice(30).forEach(function (e) {
        tx('readwrite', function (s) { return s.delete(e.id); });
      });
      envioPorId = {};
      lista.forEach(function (e) { envioPorId[e.id] = e; });
      var ul = $('envios'); ul.textContent = '';
      lista.slice(0, 30).forEach(function (e) {
        var li = document.createElement('li');
        li.className = e.estado === 'proton' ? 'guardado' : e.estado;
        var n = document.createElement('span'); n.className = 'etiqueta'; n.textContent = e.etiqueta;
        var s = document.createElement('span'); s.className = 'estado';
        s.textContent = e.estado === 'guardado' ? 'Guardado en tu ordenador' + (e.enviadoProton ? ' · Enviado a Proton Drive' : '') : e.estado === 'proton' ? 'Enviado a Proton Drive' : WEB ? 'Falta enviarlo a Proton Drive' : 'Pendiente';
        li.appendChild(n); li.appendChild(s);
        if (e.proton && e.estado !== 'proton') {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'enviar-proton'; b.textContent = 'Enviar a Proton Drive';
          b.addEventListener('click', function () { enviarAProton([envioPorId[e.id]]); });
          li.appendChild(b);
        }
        ul.appendChild(li);
      });
      var pendientes = lista.filter(function (e) { return e.proton && e.estado !== 'proton'; });
      $('enviar-proton-todos').hidden = pendientes.length < 2;
      $('enviar-proton-todos').textContent = 'Enviar los ' + pendientes.length + ' documentos a Proton Drive';
      $('sin-envios').hidden = lista.length > 0;
    });
  }

  // ------------------------- Botones -------------------------
  $('hacer-foto').addEventListener('click', function () { $('entrada-camara').click(); });
  $('otra-pagina').addEventListener('click', function () { $('entrada-camara').click(); });
  $('elegir-archivo').addEventListener('click', function () { $('entrada-archivo').click(); });
  $('entrada-camara').addEventListener('change', function () { var f = this.files[0]; this.value = ''; recibirArchivo(f); });
  $('entrada-archivo').addEventListener('change', function () {
    var f = this.files[0]; this.value = '';
    if (f && !$('vista-revisar').hidden && f.type !== 'application/pdf') return recibirArchivo(f);
    empezar(); recibirArchivo(f);
  });
  $('cancelar').addEventListener('click', function () { mostrar('inicio'); });
  $('anadir-extra').addEventListener('click', function () { $('entrada-extra').click(); });
  $('entrada-extra').addEventListener('change', function () { var f = Array.from(this.files); this.value = ''; recibirExtra(f); });
  $('guardar').addEventListener('click', guardar);
  $('enviar-proton-todos').addEventListener('click', function () {
    enviarAProton(Object.keys(envioPorId).map(function (k) { return envioPorId[k]; }).filter(function (e) { return e.proton && e.estado !== 'proton'; }));
  });

  setInterval(enviarPendientes, 15000);
  window.addEventListener('online', enviarPendientes);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) enviarPendientes(); });

  function preguntarModo() {
    if (WEB || !conexion) return;
    fetch('/api/hola', { headers: { 'X-Caja-Token': conexion.token } }).then(function (r) {
      if (r.status === 401) return desconectado();
      return r.json().then(function (d) { ponerModo(d.modo); ponerOrg(d); actualizarPagina(d.version); });
    }).catch(function () {});
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && $('vista-revisar').hidden) preguntarModo(); });

  // La página se guarda en el móvil para abrirla sin el ordenador. Si el ordenador tiene una
  // versión nueva, se vuelve a bajar la página (solo cuando no estás haciendo un documento).
  function actualizarPagina(version) {
    if (!version) return;
    var guardada = null;
    try { guardada = localStorage.getItem('caja-pagina'); localStorage.setItem('caja-pagina', version); } catch (e) { return; }
    if (!guardada || guardada === version || !$('vista-revisar').hidden || actual.paginas.length) return;
    var urls = [location.pathname, 'movil.js', 'pdf.js', 'estilo.css', 'manifest.webmanifest', '/shared/caja-formato.js', '/shared/campos.js', '/vendor/nacl.js'];
    Promise.all(urls.map(function (u) { return fetch(u, { cache: 'reload' }); })).then(function () { location.reload(); }).catch(function () {});
  }

  // Guía para poner el icono en la pantalla de inicio
  var esIphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var esAndroid = /Android/.test(navigator.userAgent);
  var yaEsApp = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  function mostrarGuia(forzar) {
    var ver = forzar || (!yaEsApp && !localStorage.getItem('caja-guia-ok'));
    $('guia-icono').hidden = !ver;
    $('pasos-iphone').hidden = !(esIphone || (!esIphone && !esAndroid));
    $('pasos-android').hidden = !(esAndroid || (!esIphone && !esAndroid));
    if (forzar) $('guia-icono').scrollIntoView({ behavior: 'smooth' });
  }
  $('guia-hecho').addEventListener('click', function () { localStorage.setItem('caja-guia-ok', '1'); $('guia-icono').hidden = true; });
  $('ver-guia').addEventListener('click', function () { mostrarGuia(true); });

  if (WEB) {
    $('ayuda-pendiente').innerHTML = '<strong>Falta enviarlo a Proton Drive</strong>: está guardado en este móvil. Pulsa <strong>«Enviar a Proton Drive»</strong>, elige Proton Drive y la carpeta <strong>DocuBox</strong>. Tu ordenador lo recogerá solo cuando abras DocuBox.';
    $('recien-conectado').textContent = '¡Listo! Ya tienes los apartados y las casillas de tu ordenador.';
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  emparejarSiHaceFalta().then(function (recien) {
    if (!conexion) return mostrar('sin-conectar');
    guardarEnDireccion();
    mostrarGuia(false);
    preguntarModo();
    $('recien-conectado').hidden = !recien;
    mostrar('inicio');
    pintarEnvios().then(enviarPendientes);
  }).catch(function (e) {
    $('error-conectar').textContent = e.message;
    mostrar(conexion ? 'inicio' : 'sin-conectar');
  });
})();
