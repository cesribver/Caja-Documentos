'use strict';
/* Pantallas de la app de escritorio. Habla con el servidor local (127.0.0.1). */
(function () {
  // La lectura automática (Lectura rápida / IA) está apagada de momento; el código se conserva.
  var LECTURA_AUTOMATICA = false;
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
      if (e.organizacion) estado.org = e.organizacion;
      $('carpeta').textContent = e.carpeta;
      pintarExcel(e.excel);
      if (!e.creada) return mostrar('bienvenida');
      if (!e.abierta) return mostrar('cerrada');
      mostrar('principal');
      if (LECTURA_AUTOMATICA && e.ajustes && !e.ajustes.modo && !$('dialogo-ajustes').open) abrirAjustes(true);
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

  // Redibuja el apartado elegido (lo mismo que pasa al pulsarlo). Si algo falla, se avisa en pantalla.
  function redibujarApartado() {
    try {
      pintarFiltros();
      if (estado.sel && estado.sel.opcion !== 'sin' && CAT.OPCIONES[estado.sel.opcion]) pintarBloques();
      pintarDocsProyecto();
    } catch (e) { avisoRedibujar(e); }
  }
  function avisoRedibujar(e) {
    console.error(e);
    $('excel-error').textContent = 'El documento se ha guardado, pero la lista no se ha podido actualizar (' + (e && e.message) + '). Pulsa otro apartado y vuelve.';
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
    // Lo que acabas de guardar se ve siempre: si es de otro año, la lista salta a ese año
    if (estado.anioMostrar) {
      if (sel.value && sel.value !== estado.anioMostrar && anios.indexOf(estado.anioMostrar) >= 0) sel.value = estado.anioMostrar;
      estado.anioMostrar = null;
    }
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
        if (revisar) { var f = document.createElement('span'); f.className = 'aviso-falta'; f.textContent = '' + revisar + ' por completar'; b.appendChild(f); }
      }
      b.addEventListener('click', alPulsar);
      cont.appendChild(b);
    };
    org().proyectos.forEach(function (p) {
      tarjeta('', (p.nombre || '?').charAt(0).toUpperCase(), p.nombre, estado.documentos.filter(function (d) { return d.proyecto === p.id; }), function () { entrar(p.id); });
    });
    if (org().proyectos.length > 1) tarjeta('todos', '≡', 'Todos los documentos', estado.documentos, function () { entrar('todos'); });
    tarjeta('nuevo', '+', 'Nuevo proyecto', null, function () { $('boton-organizar').click(); setTimeout(function () { $('nuevo-proyecto').focus(); }, 50); });
  }

  function entrar(vista) {
    estado.vista = vista;
    estado.sel = null;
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

  // Ya no hay proyectos: la pantalla principal es directamente Personal / Empresarial.
  // (Por dentro queda uno solo, el primero, que guarda las opciones abiertas y los apartados.)
  function principalId() { return org().proyectos.length ? org().proyectos[0].id : null; }
  function pintarLista() {
    estado.vista = principalId();
    if (!estado.vista) return;
    $('vista-proyectos').hidden = true;
    $('vista-documentos').hidden = false;
    var enProyecto = true;
    $('anadir-aqui').hidden = enProyecto;
    if (enProyecto) pintarAreas(); else { $('areas').hidden = true; $('panel-opcion').hidden = true; $('pista-proyecto').hidden = true; }
    pintarDocsProyecto();
  }

  function pintarDocsProyecto() {
    var enProyecto = estado.vista && estado.vista !== 'todos';
    var anio = $('filtro-anio').value, tipo = $('filtro-tipo').value, proyecto = $('filtro-proyecto').value;
    var docs = estado.documentos.filter(function (d) { return (!anio || d.anio === anio) && (!tipo || d.tipo === tipo); });
    if (enProyecto) {
      var s = estado.sel;
      docs = !s ? [] : docs.filter(function (d) { return s.opcion === 'sin' ? !d.ruta : CAT.dentroDe(d.ruta, s.opcion, s.partes); });
    }
    $('vista-documentos').querySelector('.barra').hidden = enProyecto && !estado.sel;
    pintarTotales(docs);
    $('vacio').querySelector('.grande').textContent = enProyecto && estado.sel && estado.sel.opcion !== 'sin' ? 'Todavía no hay documentos aquí.' : 'Todavía no hay documentos.';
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


  // ---------- Personal / Empresarial: opciones y apartados de cada proyecto ----------
  var CAT = CajaCatalogo;
  function proyectoPorId(id) { return org().proyectos.filter(function (p) { return p.id === id; })[0] || null; }

  /**
   * Desplegables encadenados para elegir dónde va un documento (opción › apartados).
   * modo 'colgar': solo deja elegir sitios donde se pueden guardar documentos.
   * modo 'ver': para mirar (el panel del proyecto).
   * conOpcion: añade el desplegable de la opción (Personal / Empresarial) delante.
   */
  function selectorRuta(cont, cfg) {
    var sel = { opcion: cfg.ruta ? cfg.ruta.opcion : '', partes: cfg.ruta ? cfg.ruta.partes.slice() : [] };
    // cfg.tipo(): si es Documentación, solo se eligen las «Documentación»; si no, todo menos ellas
    // (en Presupuestos mensuales el tipo no se pregunta: se puede ir a cualquier sitio)
    function tipo() { return cfg.tipo && !CAT.sinFormulario(sel.opcion) ? cfg.tipo() : null; }
    function arbolSel() { return CAT.arbolPara(sel.opcion, proyectoPorId(cfg.proyectoId()), tipo()); }
    function nodosDe(nivel) {
      var nodos = arbolSel();
      for (var i = 0; i < nivel; i++) {
        var n = nodos.filter(function (x) { return x.id === sel.partes[i]; })[0];
        if (!n) return null;
        nodos = n.hijos;
      }
      return nodos;
    }
    function pintar() {
      cont.textContent = '';
      if (cfg.conOpcion) {
        var so = document.createElement('select');
        so.setAttribute('aria-label', 'Opción');
        so.appendChild(new Option('Sin clasificar', ''));
        // Documentación va solo en las opciones de documentación; lo demás, en las otras
        if (sel.opcion && tipo() && !CAT.admiteTipo(sel.opcion, tipo())) { sel.opcion = ''; sel.partes = []; }
        CAT.AREAS.forEach(function (a) {
          var ids = a.opciones.filter(function (id) { return !tipo() || CAT.admiteTipo(id, tipo()); });
          if (!ids.length) return;
          var g = document.createElement('optgroup'); g.label = a.nombre;
          ids.forEach(function (id) { g.appendChild(new Option(CAT.OPCIONES[id].nombre, id)); });
          so.appendChild(g);
        });
        so.value = sel.opcion;
        so.addEventListener('change', function () {
          sel.opcion = so.value; sel.partes = [];
          // al salir de Presupuestos mensuales, un tipo que valga en el sitio nuevo
          if (sel.opcion && cfg.ponerTipo && !CAT.admiteTipo(sel.opcion, cfg.tipo())) cfg.ponerTipo(CAT.soloDocumentos(sel.opcion) ? CAT.TIPO_DOC : 'otro');
          pintar(); avisar();
        });
        cont.appendChild(so);
      }
      if (!sel.opcion) return;
      for (var nivel = 0; ; nivel++) {
        var nodos = nodosDe(nivel);
        if (!nodos) break;
        var padre = nivel > 0 ? CAT.camino(arbolSel(), sel.partes.slice(0, nivel)).pop() : null;
        if (!nodos.length) {
          if (nivel === 0) { var v = document.createElement('span'); v.className = 'sin-apartados'; v.textContent = 'Todavía no hay apartados'; cont.appendChild(v); }
          break;
        }
        var conVacio = padre && padre.colgable;
        // lo elegido ya no está entre los sitios posibles (p. ej. al cambiar a Documentación): se vuelve a elegir
        if (sel.partes[nivel] && !nodos.some(function (x) { return x.id === sel.partes[nivel]; })) sel.partes = sel.partes.slice(0, nivel);
        // si no se puede quedar en el padre, se elige el primero
        if (!sel.partes[nivel] && !conVacio) sel.partes[nivel] = nodos[0].id;
        if (nodos.length === 1 && !conVacio) {
          // un solo sitio posible: se dice, sin un desplegable que no sirve para nada
          var u = document.createElement('span'); u.className = 'unico';
          u.textContent = nodos[0].etiqueta + (nivel === 0 && nodos[0].tipo ? ' (' + CAT.nombreTipo(sel.opcion, nodos[0].tipo) + ')' : '');
          cont.appendChild(u);
          continue;
        }
        var s2 = document.createElement('select');
        s2.setAttribute('aria-label', 'Apartado, nivel ' + (nivel + 1));
        if (conVacio) s2.appendChild(new Option(cfg.modo === 'ver' ? 'Todo' : '— Aquí mismo —', ''));
        nodos.forEach(function (n) { s2.appendChild(new Option(n.etiqueta + (nivel === 0 && n.tipo ? ' (' + CAT.nombreTipo(sel.opcion, n.tipo) + ')' : ''), n.id)); });
        s2.value = sel.partes[nivel] || '';
        (function (nv, s3) {
          s3.addEventListener('change', function () { sel.partes = sel.partes.slice(0, nv); if (s3.value) sel.partes[nv] = s3.value; pintar(); avisar(); });
        })(nivel, s2);
        cont.appendChild(s2);
        if (!sel.partes[nivel]) break;
      }
      // quitar partes que ya no existen
      var c = CAT.camino(arbolSel(), sel.partes);
      sel.partes = sel.partes.slice(0, c.length);
    }
    function avisar() { if (cfg.alCambiar) cfg.alCambiar(valor()); }
    function valor() { return sel.opcion ? { opcion: sel.opcion, partes: sel.partes.filter(Boolean) } : null; }
    pintar();
    return {
      valor: valor,
      /** null = sin clasificar; si hay opción, tiene que acabar en un sitio donde se pueden guardar documentos */
      valida: function () { var v = valor(); return !v || (!!CAT.rutaValida(proyectoPorId(cfg.proyectoId()), v) && (!tipo() || CAT.admiteTipo(v.opcion, tipo()))); },
      poner: function (ruta) { sel.opcion = ruta ? ruta.opcion : ''; sel.partes = ruta ? ruta.partes.slice() : []; pintar(); },
      pintar: pintar
    };
  }

  // Panel del proyecto: áreas con sus opciones abiertas (etiquetas de color) y la opción elegida.
  var panelSelector = null;
  function pintarAreas() {
    var p = proyectoPorId(estado.vista);
    var cont = $('areas');
    cont.textContent = '';
    $('panel-opcion').hidden = true; $('pista-proyecto').hidden = true;
    if (!p) { cont.hidden = true; return; }
    cont.hidden = false;
    var sinClasificar = estado.documentos.some(function (d) { return !d.ruta; });
    // Todas las opciones están siempre a la vista; al empezar se ve la primera
    if (!estado.sel || (estado.sel.opcion !== 'sin' && !CAT.OPCIONES[estado.sel.opcion]) || (estado.sel.opcion === 'sin' && !sinClasificar)) {
      estado.sel = { opcion: CAT.AREAS[0].opciones[0], partes: [] };
    }
    CAT.AREAS.forEach(function (area) {
      var caja = document.createElement('section');
      caja.className = 'area area-' + area.id;
      var h = document.createElement('h3'); h.textContent = area.nombre; caja.appendChild(h);
      var chips = document.createElement('div'); chips.className = 'chips';
      area.opciones.forEach(function (id) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'chip' + (estado.sel && estado.sel.opcion === id ? ' elegida' : '');
        b.style.setProperty('--c', CAT.OPCIONES[id].color);
        b.textContent = CAT.OPCIONES[id].nombre;
        b.addEventListener('click', function () { estado.sel = { opcion: id, partes: [] }; pintarLista(); });
        chips.appendChild(b);
      });
      caja.appendChild(chips);
      cont.appendChild(caja);
    });
    if (sinClasificar) {
      var sc = document.createElement('button');
      sc.type = 'button'; sc.className = 'chip sin-clasificar' + (estado.sel && estado.sel.opcion === 'sin' ? ' elegida' : '');
      sc.textContent = 'Sin clasificar';
      sc.title = 'Documentos que todavía no tienen opción ni apartado. Pulsa «Datos» en cada uno para colocarlo.';
      sc.addEventListener('click', function () { estado.sel = { opcion: 'sin', partes: [] }; pintarLista(); });
      cont.appendChild(sc);
    }
    if (estado.sel.opcion === 'sin') return;
    var op = CAT.OPCIONES[estado.sel.opcion];
    var area = CAT.areaDe(estado.sel.opcion);
    var panel = $('panel-opcion');
    panel.hidden = false;
    panel.className = 'panel-opcion area-' + area.id;
    panel.style.setProperty('--c', op.color);
    $('panel-titulo').textContent = op.titulo || op.nombre; // dentro, un título más corto si lo tiene (Cuentas bancarias)
    // Todas las opciones igual: tarjetas. Las de apartados fijos no tienen + (no se añade nada).
    $('panel-fila-fija').hidden = true;
    $('panel-bloques').hidden = false;
    pintarBloques();
  }

  // ----- Bloques: empresas, inversiones, apartados de Organización financiera, proyectos personales -----
  function elegir(partes) { estado.sel = { opcion: estado.sel.opcion, partes: partes }; pintarBloques(); pintarDocsProyecto(); }
  function igualHasta(partes) { for (var i = 0; i < partes.length; i++) if (estado.sel.partes[i] !== partes[i]) return false; return true; }
  function enlacePequeno(texto, alPulsar, peligro) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'enlace-pequeno' + (peligro ? ' peligro' : '');
    b.textContent = texto; b.addEventListener('click', function (e) { e.stopPropagation(); alPulsar(); }); return b;
  }
  function masGrande(titulo, alPulsar) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'bloque-mas'; b.textContent = '+';
    b.title = titulo; b.setAttribute('aria-label', titulo); b.addEventListener('click', alPulsar); return b;
  }
  function pintarBloques() {
    var zona = $('panel-bloques'); zona.textContent = '';
    var p = proyectoPorId(estado.vista), opcion = estado.sel.opcion, op = CAT.OPCIONES[opcion];
    var todos = CAT.arbol(opcion, p);
    var nodos = todos;
    var unNuevo = function () { var b = op.bloque || 'apartado'; return (['cuenta', 'empresa', 'billetera', 'inversión'].indexOf(b) >= 0 ? 'una ' : 'un ') + b; };
    var propios = CAT.admitePropios(opcion);
    var fila = function (lista, extra) {
      var f = document.createElement('div'); f.className = 'bloques-fila';
      lista.forEach(function (n) { f.appendChild(tarjeta(n)); });
      if (extra) f.appendChild(extra);
      return f;
    };
    if (op.tipos) {
      // un apartado por cada tipo (SL, Holding…), con sus bloques y un + para añadir otro de ese tipo
      op.tipos.forEach(function (t) {
        var deTipo = nodos.filter(function (n) { return n.tipo === t.id; });
        if (!deTipo.length) return;
        var g = document.createElement('section'); g.className = 'grupo-tipo';
        var h = document.createElement('h4'); h.textContent = t.nombre; g.appendChild(h);
        g.appendChild(fila(deTipo, masGrande('Añadir otra ' + op.bloque + ' ' + t.nombre, function () { abrirApartado('nuevo', [], t.id); })));
        zona.appendChild(g);
      });
      var sinTipo = nodos.filter(function (n) { return !op.tipos.some(function (t) { return t.id === n.tipo; }); });
      if (sinTipo.length) zona.appendChild(fila(sinTipo));
      zona.appendChild(masGrande(nodos.length ? 'Añadir otro tipo' : 'Añadir la primera ' + op.bloque, function () { abrirApartado('nuevo', [], null); }));
    } else if (op.libre) {
      zona.appendChild(fila(nodos, masGrande('Añadir ' + unNuevo(), function () { abrirApartado('nuevo', [], null); })));
    } else {
      // apartados fijos (Salud › Médico, Dental…); con + si además se pueden añadir (Presupuestos mensuales)
      zona.appendChild(fila(nodos, CAT.admiteEnRaiz(opcion) ? masGrande('Añadir un apartado', function () { abrirApartado('nuevo', [], null); }) : null));
    }
    if (!nodos.length && op.libre) {
      var v = document.createElement('p'); v.className = 'pista';
      v.textContent = 'Pulsa + para añadir ' + unNuevo().replace(/^una /, 'la primera ').replace(/^un /, 'el primer ') + (op.tipos ? ' y elegir su tipo.' : '.');
      zona.insertBefore(v, zona.firstChild);
    }
  }
  function tarjeta(n) {
    var opcion = estado.sel.opcion;
    var t = document.createElement('div');
    t.className = 'bloque-tarjeta' + (n.propio ? '' : ' fija') + (n.abierto ? ' abierta' : '') + (estado.sel.partes[0] === n.id ? ' elegida' : '');
    var cab = document.createElement('div'); cab.className = 'bloque-cab';
    var nombre = document.createElement('button'); nombre.type = 'button'; nombre.className = 'bloque-nombre';
    nombre.textContent = n.etiqueta || n.nombre;
    nombre.addEventListener('click', function () { elegir([n.id]); });
    cab.appendChild(nombre);
    if (n.propio) {
      var acc = document.createElement('span'); acc.className = 'acciones-pequenas';
      acc.appendChild(enlacePequeno('cambiar', function () { abrirApartado('renombrar', [n.id], n.tipo || null); }));
      acc.appendChild(enlacePequeno('borrar', function () { abrirApartado('borrar', [n.id]); }, true));
      cab.appendChild(acc);
    } else {
      // tarjeta fija: toda ella se pulsa
      t.addEventListener('click', function (e) { if (e.target === t) elegir([n.id]); });
    }
    t.appendChild(cab);
    // datos del bloque: País · Empresa (cuentas), País · Función (empresas)
    var resumen = resumenDatos(opcion, [], n);
    if (resumen) { var dd = document.createElement('p'); dd.className = 'bloque-datos'; dd.textContent = resumen; t.appendChild(dd); }
    // tarjetas de pago de una cuenta, con un + pequeño
    if (n.tarjetas) t.appendChild(filaTarjetas(n));
    // filas de apartados dentro del bloque (chips), con un + pequeño
    var nivel = function (padre, ruta) {
      var hijos = padre.hijos;
      var lados = hijos.length > 0 && hijos.every(function (h) { return h.fijo; });
      if (!hijos.length && !padre.admiteHijos) return;
      var f = document.createElement('div'); f.className = 'chips-apartados' + (lados ? ' lados' : '');
      var chip = function (h) {
        var r = ruta.concat(h.id);
        var b = document.createElement('button'); b.type = 'button';
        b.className = 'apartado-chip' + (igualHasta(r) ? ' elegida' : '');
        b.textContent = h.etiqueta || h.nombre;
        b.addEventListener('click', function () { elegir(r); });
        f.appendChild(b);
      };
      hijos.forEach(chip);
      if (padre.admiteHijos) {
        var mas = document.createElement('button'); mas.type = 'button'; mas.className = 'apartado-mas'; mas.textContent = '+';
        mas.title = padre.bloqueHijos
          ? (padre.bloqueHijos === 'proyecto' ? 'Nuevo proyecto' : 'Nueva ' + padre.bloqueHijos) + ' en «' + padre.nombre + '»'
          : 'Nuevo apartado dentro de «' + (padre.etiqueta || padre.nombre) + '»';
        mas.addEventListener('click', function () { abrirApartado('nuevo', ruta, null); });
        f.appendChild(mas);
      }
      t.appendChild(f);
      var elegido = hijos.filter(function (h) { return estado.sel.partes[ruta.length] === h.id && igualHasta(ruta); })[0];
      if (elegido) {
        if (elegido.propio) {
          var a = document.createElement('div'); a.className = 'acciones-pequenas sub';
          a.appendChild(document.createTextNode('«' + (elegido.etiqueta || elegido.nombre) + '»: '));
          a.appendChild(enlacePequeno(padre.camposHijos ? 'cambiar' : 'cambiar nombre', function () { abrirApartado('renombrar', ruta.concat(elegido.id)); }));
          a.appendChild(enlacePequeno('borrar', function () { abrirApartado('borrar', ruta.concat(elegido.id)); }, true));
          t.appendChild(a);
        }
        // billetera: sus datos, el QR y botones para copiar la dirección o guardar el QR
        if (elegido.datos && padre.camposHijos) t.appendChild(detalleBloque(padre.camposHijos, elegido));
        nivel(elegido, ruta.concat(elegido.id));
      }
    };
    nivel(n, [n.id]); // siempre se ven sus apartados y el + para añadir; lo de dentro, al elegir
    return t;
  }
  document.addEventListener('click', function () {
    Array.prototype.forEach.call(document.querySelectorAll('.menu-opciones'), function (m) { m.hidden = true; });
  });

  // «País · Empresa»: las casillas del bloque que no son su nombre ni secretas ni imágenes
  function resumenDatos(opcion, padrePartes, n) {
    var campos = CAT.camposDeBloque(opcion, proyectoPorId(estado.vista), padrePartes);
    if (!campos || !n.datos) return '';
    return campos.filter(function (c) { return !c.nombre && !c.enTitulo && c.tipo !== 'imagen' && n.datos[c.clave]; })
      .map(function (c) { return n.datos[c.clave]; }).join(' · ');
  }
  function detalleBloque(campos, n) {
    var caja = document.createElement('div'); caja.className = 'detalle-bloque';
    var textos = document.createElement('dl');
    campos.filter(function (c) { return !c.nombre && c.tipo !== 'imagen'; }).forEach(function (c) {
      var dt = document.createElement('dt'); dt.textContent = c.etiqueta;
      var dd = document.createElement('dd'); dd.textContent = (c.secreto ? CAT.oculto(n.datos[c.clave]) : n.datos[c.clave]) || '—';
      if (c.clave === 'direccion') dd.className = 'direccion';
      textos.appendChild(dt); textos.appendChild(dd);
    });
    caja.appendChild(textos);
    var dir = n.datos.direccion;
    var img = document.createElement('img'); img.className = 'qr'; img.alt = 'QR de ' + n.nombre;
    var conQR = function (src) {
      img.src = src; caja.insertBefore(img, caja.firstChild);
      var botones = document.createElement('div'); botones.className = 'fila';
      if (dir) {
        var copiar = document.createElement('button'); copiar.type = 'button'; copiar.className = 'boton suave pequeno'; copiar.textContent = 'Copiar dirección';
        copiar.addEventListener('click', function () {
          navigator.clipboard.writeText(dir).then(function () { copiar.textContent = '✓ Copiada'; setTimeout(function () { copiar.textContent = 'Copiar dirección'; }, 1500); });
        });
        botones.appendChild(copiar);
      }
      var guardar = document.createElement('a'); guardar.className = 'boton suave pequeno'; guardar.textContent = 'Guardar QR';
      guardar.href = src; guardar.download = 'QR ' + n.nombre.replace(/[^\wÀ-ÿ .-]+/g, '') + '.png';
      botones.appendChild(guardar);
      caja.appendChild(botones);
    };
    if (n.datos.qr) conQR(n.datos.qr);
    else if (dir) api('/api/qr', { json: { texto: dir } }).then(function (r) { conQR(r.imagen); }).catch(function () { /* sin QR */ });
    return caja;
  }
  // Tarjetas de pago de una cuenta (salen también en «Método de pago» del formulario)
  function filaTarjetas(cuenta) {
    var f = document.createElement('div'); f.className = 'tarjetas-pago';
    (org().pagos || []).filter(function (x) { return x.cuenta === cuenta.id; }).forEach(function (x) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'tarjeta-pago';
      b.textContent = '💳 ' + nombrePago(x) + (x.clase ? ' · ' + (x.clase === 'debito' ? 'débito' : 'crédito') : '') + (x.caduca ? ' · ' + x.caduca : '');
      b.title = 'Cambiar o borrar esta tarjeta';
      b.addEventListener('click', function (e) { e.stopPropagation(); abrirTarjeta(cuenta, x); });
      f.appendChild(b);
    });
    var mas = document.createElement('button'); mas.type = 'button'; mas.className = 'apartado-mas'; mas.textContent = '+';
    mas.title = 'Nueva tarjeta de pago de esta cuenta';
    mas.addEventListener('click', function (e) { e.stopPropagation(); abrirTarjeta(cuenta, null); });
    var etiquetaT = document.createElement('span'); etiquetaT.className = 'tarjetas-titulo'; etiquetaT.textContent = 'Tarjetas';
    f.insertBefore(etiquetaT, f.firstChild);
    f.appendChild(mas);
    return f;
  }
  var tarjetaAbierta = null;
  function abrirTarjeta(cuenta, pago) {
    tarjetaAbierta = { cuenta: cuenta, pago: pago };
    $('tarjeta-titulo').textContent = pago ? 'Tarjeta «' + pago.nombre + '»' : 'Nueva tarjeta de ' + (cuenta.etiqueta || cuenta.nombre);
    $('tarjeta-nombre').value = pago ? pago.nombre : '';
    $('tarjeta-clase').value = pago && pago.clase === 'debito' ? 'debito' : 'credito';
    $('tarjeta-ultimos').value = pago ? pago.ultimos4 || '' : '';
    $('tarjeta-caduca').value = pago ? pago.caduca || '' : '';
    $('tarjeta-borrar').hidden = !pago;
    $('tarjeta-error').textContent = '';
    $('dialogo-tarjeta').showModal();
    $('tarjeta-nombre').focus();
  }
  $('tarjeta-cancelar').addEventListener('click', function () { $('dialogo-tarjeta').close(); });
  $('tarjeta-caduca').addEventListener('input', function () {
    var v = this.value.replace(/[^0-9]/g, '').slice(0, 4);
    this.value = v.length > 2 ? v.slice(0, 2) + '/' + v.slice(2) : v;
  });
  $('tarjeta-aceptar').addEventListener('click', function () {
    var t = tarjetaAbierta;
    var datos = { nombre: $('tarjeta-nombre').value, cuenta: t.cuenta.id, clase: $('tarjeta-clase').value, ultimos4: $('tarjeta-ultimos').value.trim(), caduca: $('tarjeta-caduca').value.trim() };
    if (!/^\d{4}$/.test(datos.ultimos4)) { $('tarjeta-error').textContent = 'Escribe los 4 últimos dígitos.'; return; }
    if (datos.caduca && !/^(0[1-9]|1[0-2])\/\d{2}$/.test(datos.caduca)) { $('tarjeta-error').textContent = 'La caducidad va así: 08/29.'; return; }
    api(t.pago ? '/api/pagos/' + t.pago.id : '/api/pagos', { json: datos })
      .then(function () { $('dialogo-tarjeta').close(); return recargarOrg(); })
      .catch(function (e) { $('tarjeta-error').textContent = e.message; });
  });
  $('tarjeta-borrar').addEventListener('click', function () {
    var t = tarjetaAbierta;
    if (!t.pago || !confirm('¿Borrar la tarjeta «' + t.pago.nombre + '»?')) return;
    api('/api/pagos/' + t.pago.id + '/borrar', { metodo: 'POST' })
      .then(function () { $('dialogo-tarjeta').close(); return recargarOrg(); })
      .catch(function (e) { $('tarjeta-error').textContent = e.message; });
  });

  function nodoElegido() {
    var p = proyectoPorId(estado.vista);
    if (!p || !estado.sel || estado.sel.opcion === 'sin') return null;
    return CAT.camino(CAT.arbol(estado.sel.opcion, p), estado.sel.partes).pop() || null;
  }
  // ----- Crear, cambiar o borrar un bloque o apartado propio -----
  // accion: 'nuevo' (dentro de ruta; [] = bloque nuevo), 'renombrar' o 'borrar' (la ruta del apartado)
  var dlg = null;
  function abrirApartado(accion, ruta, tipo) {
    var p = proyectoPorId(estado.vista), opcion = estado.sel.opcion, op = CAT.OPCIONES[opcion];
    var n = accion === 'nuevo' ? null : CAT.camino(CAT.arbol(opcion, p), ruta).pop();
    var esBloque = accion === 'nuevo' ? !ruta.length : ruta.length === 1;
    // el tipo se elige al crear un bloque sin tipo (el + del final) o al cambiar un bloque
    var pedirTipo = !!op.tipos && esBloque && (accion === 'renombrar' || (accion === 'nuevo' && !tipo));
    var padrePartes = accion === 'nuevo' ? ruta : ruta.slice(0, -1);
    var campos = accion === 'borrar' ? null : CAT.camposDeBloque(opcion, p, padrePartes);
    dlg = { accion: accion, ruta: ruta, opcion: opcion, tipo: tipo, campos: campos, imagen: undefined };
    pintarCamposBloque(campos, n);
    $('apartado-error').textContent = '';
    $('apartado-clave').value = '';
    $('apartado-clave-zona').hidden = true;
    $('apartado-nombre-zona').hidden = accion === 'borrar' || !!campos;
    $('apartado-tipo-zona').hidden = !pedirTipo;
    if (pedirTipo) {
      var sel = $('apartado-tipo'); sel.textContent = '';
      if (accion === 'nuevo') sel.appendChild(new Option('— Elige el tipo —', ''));
      op.tipos.forEach(function (t) { sel.appendChild(new Option(t.nombre, t.id)); });
      sel.value = tipo || (n && n.tipo) || '';
    }
    var queEs = CAT.bloqueDe(opcion, p, padrePartes);
    var femenino = ['cuenta', 'empresa', 'billetera', 'inversión'].indexOf(queEs) >= 0;
    var padre = accion === 'nuevo' && ruta.length ? CAT.camino(CAT.arbol(opcion, p), ruta).pop() : null;
    $('apartado-nombre').value = accion === 'renombrar' && n ? n.nombre : '';
    $('apartado-nombre').placeholder = esBloque && op.tipos ? (opcion === 'inversiones' ? 'Por ejemplo: Piso calle Mayor' : 'Por ejemplo: Casa Lola') : 'Nombre';
    var nuevoQue = (femenino ? 'Nueva ' : 'Nuevo ') + queEs;
    $('apartado-titulo').textContent = accion === 'nuevo'
      ? (padre && queEs === 'apartado' ? 'Nuevo apartado en «' + (padre.etiqueta || padre.nombre) + '»' : tipo ? nuevoQue + ' ' + CAT.nombreTipo(opcion, tipo) : padre ? nuevoQue + ' en «' + padre.nombre + '»' : nuevoQue)
      : accion === 'renombrar' ? 'Cambiar «' + (n.etiqueta || n.nombre) + '»' : 'Borrar «' + (n.etiqueta || n.nombre) + '»';
    $('apartado-aceptar').textContent = accion === 'nuevo' ? 'Crear' : accion === 'renombrar' ? 'Guardar' : 'Borrar';
    if (accion === 'borrar') {
      var cuantos = estado.documentos.filter(function (d) { return CAT.dentroDe(d.ruta, opcion, ruta); }).length;
      $('apartado-clave-zona').hidden = !cuantos;
      $('apartado-clave-texto').textContent = cuantos ? 'Tiene ' + (cuantos === 1 ? '1 documento' : cuantos + ' documentos') + '. Irán a la Papelera de DocuBox. Para confirmarlo, escribe tu contraseña.' : '';
      if (!cuantos) $('apartado-error').textContent = 'Está vacío. ¿Seguro que quieres borrarlo?';
    }
    $('dialogo-apartado').showModal();
    var primero = campos ? $('apartado-campos').querySelector('input') : $('apartado-nombre');
    (accion === 'borrar' ? ($('apartado-clave-zona').hidden ? $('apartado-aceptar') : $('apartado-clave')) : primero).focus();
  }
  // Casillas de un bloque en el diálogo: texto, nº de cuenta (solo se enseñan los 4 últimos) e imagen (QR)
  function pintarCamposBloque(campos, n) {
    var cont = $('apartado-campos'); cont.textContent = '';
    if (!campos) return;
    var d = (n && n.datos) || {};
    campos.forEach(function (c) {
      var l = document.createElement('label'); l.className = 'bloque';
      l.appendChild(document.createTextNode(c.etiqueta));
      if (c.tipo === 'imagen') {
        var vista = document.createElement('img'); vista.className = 'qr pequeno'; vista.hidden = !d[c.clave]; if (d[c.clave]) vista.src = d[c.clave];
        var f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.id = 'bloque-' + c.clave;
        f.addEventListener('change', function () {
          var archivo = f.files[0]; if (!archivo) return;
          reducirImagen(archivo, 420).then(function (url) { dlg.imagen = url; vista.src = url; vista.hidden = false; })
            .catch(function () { $('apartado-error').textContent = 'No se ha podido leer esa imagen.'; });
        });
        var nota = document.createElement('span'); nota.className = 'pista'; nota.textContent = 'Si no pones imagen, DocuBox crea el QR con la dirección.';
        l.appendChild(f); l.appendChild(vista); l.appendChild(nota);
      } else {
        var i = document.createElement('input'); i.type = 'text'; i.id = 'bloque-' + c.clave; i.maxLength = c.secreto ? 40 : 120;
        if (c.secreto) { i.value = ''; i.placeholder = d[c.clave] ? CAT.oculto(d[c.clave]) + ' (escribe para cambiarlo)' : ''; i.autocomplete = 'off'; }
        else i.value = d[c.clave] || '';
        if (c.clave === 'nombre') i.placeholder = 'Por ejemplo: Casa Lola';
        i.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('apartado-aceptar').click(); } });
        l.appendChild(i);
      }
      cont.appendChild(l);
    });
  }
  function leerCamposBloque(d) {
    var datos = {};
    d.campos.forEach(function (c) {
      if (c.tipo === 'imagen') { if (d.imagen !== undefined) datos[c.clave] = d.imagen; return; }
      datos[c.clave] = $('bloque-' + c.clave).value;
    });
    return datos;
  }
  // Imagen pequeña (el QR no necesita más) para guardarla dentro de la caja
  function reducirImagen(archivo, lado) {
    return new Promise(function (ok, mal) {
      var lector = new FileReader();
      lector.onerror = mal;
      lector.onload = function () {
        var img = new Image();
        img.onerror = mal;
        img.onload = function () {
          var k = Math.min(1, lado / Math.max(img.width, img.height));
          var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
          g.imageSmoothingEnabled = k < 1; g.drawImage(img, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/png'));
        };
        img.src = lector.result;
      };
      lector.readAsDataURL(archivo);
    });
  }
  $('apartado-cancelar').addEventListener('click', function () { $('dialogo-apartado').close(); });
  $('apartado-nombre').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('apartado-aceptar').click(); } });
  $('apartado-clave').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('apartado-aceptar').click(); } });
  $('apartado-aceptar').addEventListener('click', function () {
    var p = proyectoPorId(estado.vista), base = '/api/proyectos/' + p.id + '/apartados';
    var d = dlg, peticion;
    var tipoElegido = !$('apartado-tipo-zona').hidden ? $('apartado-tipo').value : d.tipo;
    if (!$('apartado-tipo-zona').hidden && !tipoElegido) { $('apartado-error').textContent = 'Elige el tipo.'; return; }
    var datos = d.campos ? leerCamposBloque(d) : undefined;
    if (d.campos) {
      var obligatoria = d.campos.filter(function (c) { return c.nombre; })[0];
      if (obligatoria && !String(datos[obligatoria.clave] || '').trim()) { $('apartado-error').textContent = 'Escribe ' + obligatoria.etiqueta.toLowerCase() + '.'; return; }
    }
    if (d.accion === 'nuevo') {
      peticion = api(base, { json: { opcion: d.opcion, ruta: d.ruta, nombre: $('apartado-nombre').value, datos: datos, tipo: tipoElegido || undefined } })
        .then(function (r) { estado.sel = { opcion: d.opcion, partes: r.ruta }; });
    } else if (d.accion === 'renombrar') {
      peticion = api(base + '/renombrar', { json: { opcion: d.opcion, ruta: d.ruta, nombre: $('apartado-nombre').value, datos: datos, tipo: $('apartado-tipo-zona').hidden ? undefined : tipoElegido } });
    } else {
      peticion = api(base + '/borrar', { json: { opcion: d.opcion, ruta: d.ruta, contrasena: $('apartado-clave').value || undefined } })
        .then(function () { estado.sel = { opcion: d.opcion, partes: d.ruta.slice(0, -1) }; });
    }
    peticion.then(function () { $('dialogo-apartado').close(); return recargarOrg().then(cargarDocumentos); })
      .catch(function (e) { $('apartado-error').textContent = e.message || 'Escribe tu contraseña para confirmarlo.'; });
  });
  $('panel-anadir').addEventListener('click', function () {
    var n = nodoElegido();
    if (n && n.abierto) { alert('Elige ' + (n.bloqueHijos === 'proyecto' ? 'un proyecto' : 'una ' + n.bloqueHijos) + ' o crea uno nuevo con +.'.replace('una billetera o crea uno', 'una billetera o crea una')); return; }
    if (!n || !n.colgable) {
      var lados = n && n.hijos.length && n.hijos.every(function (h) { return h.fijo; });
      alert(lados ? 'Elige primero ' + n.hijos.map(function (h) { return h.nombre; }).join(' o ') + '.' : CAT.admitePropios(estado.sel.opcion) ? 'Elige primero dónde va el documento (pulsa un bloque o un apartado).' : 'Elige primero el apartado donde va el documento.');
      return;
    }
    estado.proyectoAnadir = estado.vista;
    estado.rutaAnadir = { opcion: estado.sel.opcion, partes: estado.sel.partes.slice() };
    // En las opciones de documentación lo que añades es Documentación (y en las demás, no)
    if (CAT.soloDocumentos(estado.sel.opcion)) estado.tipoAnadir = CAT.TIPO_DOC;
    else if (estado.tipoAnadir === CAT.TIPO_DOC) estado.tipoAnadir = 'factura-recibida';
    $('selector-archivos').click();
  });

  // Totales del apartado elegido; en Inversiones y Organización financiera, también el resultado.
  function importeDe(d) {
    var c = d.campos || {};
    return typeof c.importe === 'number' ? c.importe : typeof c.base === 'number' ? c.base : 0;
  }
  function pintarTotales(docs) {
    var p = $('panel-totales');
    var s = estado.sel;
    if (!s || s.opcion === 'sin' || !CAT.OPCIONES[s.opcion]) { p.textContent = ''; return; }
    var op = CAT.OPCIONES[s.opcion];
    var nDoc = docs.filter(function (d) { return d.tipo === CAT.TIPO_DOC; }).length;
    docs = docs.filter(function (d) { return d.tipo !== CAT.TIPO_DOC; }); // la Documentación no es un gasto
    if (CAT.soloDocumentos(s.opcion)) { p.textContent = nDoc === 1 ? '1 documento' : nDoc + ' documentos'; return; }
    var total = docs.reduce(function (t, d) { return t + importeDe(d); }, 0);
    var texto = docs.length + (docs.length === 1 ? ' documento' : ' documentos') + ' · ' + euros(total);
    var lados = op.ladosPrimerNivel || op.lados;
    if (lados && docs.length) {
      var suma = lados.map(function (l) {
        return docs.filter(function (d) { return d.ruta && d.ruta.partes.indexOf(l.id) >= 0; }).reduce(function (t, d) { return t + importeDe(d); }, 0);
      });
      texto += '   |   ' + lados.map(function (l, i) { return l.nombre + ': ' + euros(suma[i]); }).join(' · ');
      if (s.opcion === 'org-financiera') texto += ' · Resultado: ' + (suma[0] - suma[1] >= 0 ? '+' : '') + euros(suma[0] - suma[1]);
      if (s.opcion === 'inversiones') {
        var neto = suma[1] - suma[0];
        texto += ' · Rentabilidad: ' + (neto >= 0 ? '+' : '') + euros(neto) + (suma[0] ? ' (' + (neto >= 0 ? '+' : '') + (neto / suma[0] * 100).toFixed(1).replace('.', ',') + ' %)' : '');
      }
    }
    if (nDoc) texto += '   |   Documentación: ' + nDoc;
    p.textContent = texto;
  }

  function euros(n) {
    return typeof n === 'number' ? n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' }) : '';
  }

  function org() { return estado.org || { proyectos: [], pagos: [], categorias: [], listas: [], campos: CajaCampos.CAMPOS }; }
  // Las casillas del formulario son las de la caja (las mismas que ve el móvil).
  function campos() { return org().campos || CajaCampos.CAMPOS; }
  function nombreCampo(clave) {
    if (clave === 'fecha') return 'fecha';
    var c = campos().filter(function (x) { return x.clave === clave; })[0];
    return c ? c.etiqueta.toLowerCase() : clave;
  }
  function nombrePago(p) { return p.nombre + (p.ultimos4 ? ' ····' + p.ultimos4 : ''); }
  // Todas las listas de opciones: «pagos» y las que crea el usuario.
  // (Categorías ya no se usa: solo sale si alguna casilla todavía la usa.)
  function todasListas() {
    var o = org();
    var cat = (o.campos || []).some(function (c) { return c.lista === 'categorias'; })
      ? [{ id: 'categorias', nombre: 'Categorías', opciones: o.categorias || [] }] : [];
    return [{ id: 'pagos', nombre: 'Métodos de pago', opciones: o.pagos || [] }].concat(cat, o.listas || []);
  }
  function opcionesDe(lista) {
    var l = todasListas().filter(function (x) { return x.id === lista; })[0];
    return l ? l.opciones.map(function (x) { return { id: x.id, nombre: lista === 'pagos' ? nombrePago(x) : x.nombre }; }) : [];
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
    if (d.leyendo) return { texto: 'Leyendo…' };
    if (d.ia && d.ia.estado === 'error' && !d.revisado) return { texto: 'No se pudo leer: pulsa Datos y rellénalo', alerta: true };
    var faltan = faltanDe(d);
    if (faltan.length) return { texto: 'Falta: ' + faltan.map(nombreCampo).join(', ') + ' — pulsa Datos', alerta: true };
    var partes = [];
    if (c.concepto && c.proveedor) partes.push(c.concepto);
    if (c.pago) partes.push(nombreEnLista('pagos', c.pago));
    if (!d.campos) return { texto: 'Sin datos todavía', alerta: true };
    if (d.ia && d.ia.estado === 'leido' && !d.revisado) partes.push(d.ia.quien === 'rapida' ? 'leído solo: revísalo' : 'leído con IA: revísalo');
    return { texto: partes.join(' · ') };
  }

  // Documentación: dónde está y si caduca
  function detalleDoc(d) {
    var c = d.campos || {}, partes = [];
    if (d.ruta) partes.push(CAT.nombres(proyectoPorId(principalId()), d.ruta).slice(1).join(' › '));
    if (c.caduca) {
      var caducado = c.caduca < hoy();
      partes.push((caducado ? 'Caducó el ' : 'Caduca el ') + c.caduca.split('-').reverse().join('/'));
      return { texto: partes.join(' · '), alerta: caducado };
    }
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
    var esDoc = d.tipo === CAT.TIPO_DOC;
    nombre.appendChild(document.createTextNode(esDoc ? (c.titulo || d.nombre) : (c.proveedor || c.concepto || d.nombre)));
    if (d.adjuntos && d.adjuntos.length) {
      var clip = document.createElement('span'); clip.className = 'clip';
      clip.textContent = '📎 ' + (d.adjuntos.length + 1);
      clip.title = (d.adjuntos.length + 1) + ' documentos en este gasto';
      nombre.appendChild(clip);
    }
    var det = esDoc ? detalleDoc(d) : detalleDe(d);
    var detalle = document.createElement('span');
    detalle.className = 'detalle' + (det.alerta ? ' alerta' : '');
    detalle.textContent = det.texto;
    info.appendChild(nombre); info.appendChild(detalle);
    var importe = document.createElement('span');
    importe.className = 'importe' + (typeof c.importe === 'number' && !esDoc ? '' : ' sin-importe');
    importe.textContent = esDoc ? '' : typeof c.importe === 'number' ? euros(c.importe) : '—';
    if (esDoc) f.classList.add('es-doc');
    var tipo;
    if (d.ruta && CAT.soloDocumentos(d.ruta.opcion)) {
      // en las opciones de documentación solo hay un tipo: se dice, sin desplegable
      tipo = document.createElement('span'); tipo.className = 'tipo tipo-' + d.tipo + ' unico'; tipo.textContent = TIPOS[d.tipo];
    } else {
      tipo = document.createElement('select');
      tipo.className = 'tipo tipo-' + d.tipo;
      tipo.setAttribute('aria-label', 'Tipo de documento');
      Object.keys(TIPOS).forEach(function (t) { if (!d.ruta || t !== CAT.TIPO_DOC) tipo.appendChild(new Option(TIPOS[t], t)); });
      tipo.value = d.tipo;
      tipo.addEventListener('change', function () {
        api('/api/documento/' + d.id + '/tipo', { json: { tipo: tipo.value } }).then(cargarDocumentos);
      });
    }
    var datos = document.createElement('button');
    datos.className = 'boton pequeno';
    datos.type = 'button';
    datos.textContent = 'Datos';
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

  // Las casillas salen de la caja ("Casillas y listas"): se vuelven a construir cada vez que se abre la ventana.
  // Casillas del formulario. Se usan en «Datos» (prefijo c-) y al añadir un archivo (prefijo ac-).
  // El formulario de un documento: el de su opción si tiene uno propio; si no, el general (o el corto)
  function camposDe(tipo, opcion) { return CajaCampos.deOpcion(org(), opcion, tipo); }
  function construirCampos(contId, prefijo, errorId, lista) {
    prefijo = prefijo || 'c-';
    var cont = $(contId || 'd-campos'); cont.textContent = '';
    (lista || campos()).forEach(function (c) {
      var label = document.createElement('label');
      if (c.tipo === 'textoLargo') label.className = 'doble';
      label.appendChild(document.createTextNode(c.etiqueta + (c.requerida ? ' *' : '') + (c.tipo === 'euros' ? ' (€)' : '') + ' '));
      var campo;
      if (c.tipo === 'textoLargo') { campo = document.createElement('textarea'); campo.maxLength = 1000; campo.rows = 2; }
      else if (c.tipo === 'lista') campo = document.createElement('select');
      else {
        campo = document.createElement('input');
        campo.type = c.tipo === 'fecha' ? 'date' : 'text';
        if (c.tipo === 'euros' || c.tipo === 'porcentaje' || c.tipo === 'numero') campo.inputMode = 'decimal';
        if (c.tipo === 'porcentaje') campo.placeholder = '21';
        if (c.tipo === 'texto') campo.maxLength = 160;
      }
      if (c.ayuda) campo.title = c.ayuda;
      campo.id = prefijo + c.clave;
      label.appendChild(campo);
      if (c.tipo === 'lista') label.appendChild(botonNuevaOpcion(c, campo, errorId));
      cont.appendChild(label);
    });
  }

  // «» junto a una lista: añade una opción nueva sin salir del formulario.
  function botonNuevaOpcion(c, select, errorId) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'boton pequeno suave'; b.textContent = 'Nueva opción';
    b.addEventListener('click', function () {
      var fila = document.createElement('div'); fila.className = 'fila nuevo';
      var i = document.createElement('input'); i.type = 'text'; i.maxLength = 60; i.placeholder = 'Nombre de la opción nueva';
      var ok = document.createElement('button'); ok.type = 'button'; ok.className = 'boton pequeno'; ok.textContent = 'Añadir';
      var hacer = function () {
        var nombre = i.value.trim(); if (!nombre) return;
        api('/api/listas/' + c.lista + '/opciones', { json: { nombre: nombre } }).then(function (op) {
          return api('/api/estado').then(function (e) {
            if (e.organizacion) estado.org = e.organizacion;
            rellenarSelect(select, opcionesDe(c.lista), op.id, '— Elige —');
            fila.remove(); b.hidden = false;
          });
        }).catch(function (e) { $(errorId || 'datos-error').textContent = e.message; });
      };
      ok.addEventListener('click', hacer);
      i.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); hacer(); } });
      fila.appendChild(i); fila.appendChild(ok);
      b.hidden = true; b.parentNode.appendChild(fila); i.focus();
    });
    return b;
  }

  function rellenarSelect(sel, opciones, valor, vacio) {
    sel.textContent = '';
    if (vacio) sel.appendChild(new Option(vacio, ''));
    opciones.forEach(function (o) { sel.appendChild(new Option(o.nombre, o.id)); });
    if (valor && !opciones.some(function (o) { return o.id === valor; })) sel.appendChild(new Option('(borrado)', valor));
    sel.value = valor || '';
  }

  // Pone los valores en las casillas (prefijo c- o ac-)
  function ponerValores(lista, prefijo, c, faltan) {
    lista.forEach(function (k) {
      var campo = $(prefijo + k.clave), v = c[k.clave];
      if (k.tipo === 'lista') rellenarSelect(campo, opcionesDe(k.lista), v, '— Elige —');
      else if (k.tipo === 'euros') campo.value = typeof v === 'number' ? aTexto(v) : (v || '');
      else if (k.tipo === 'porcentaje' || k.tipo === 'numero') campo.value = typeof v === 'number' ? String(v).replace('.', ',') : (v || '');
      else campo.value = v || '';
      campo.classList.toggle('falta', (faltan || []).indexOf(k.clave) >= 0);
    });
  }
  function leerValores(lista, prefijo) { return lista.reduce(function (o, c) { o[c.clave] = $(prefijo + c.clave).value; return o; }, {}); }

  var datosRuta = null;
  $('d-proyecto').addEventListener('change', function () { if (datosRuta) datosRuta.poner(null); });
  function abrirDatos(d) {
    docAbierto = d;
    var c = d.campos || {};
    rellenarSelect($('d-proyecto'), org().proyectos, d.proyecto);
    $('d-proyecto').value = principalId();
    $('d-proyecto').parentNode.hidden = true;
    $('d-tipo').value = TIPOS[d.tipo] ? d.tipo : 'otro';
    datosRuta = selectorRuta($('d-ruta'), { proyectoId: function () { return $('d-proyecto').value; }, tipo: function () { return $('d-tipo').value; }, ruta: d.ruta || null, modo: 'colgar', conOpcion: true, alCambiar: function () { datosCambiaRuta(); },
      ponerTipo: function (t) { $('d-tipo').value = t; datosTipoAntes = t; } });
    $('d-fecha').value = d.fecha || '';
    var faltan = faltanDe(d);
    datosValores = Object.assign({}, c);
    datosTipoAntes = $('d-tipo').value;
    pintarCamposDatos(faltan);
    $('d-fecha').classList.toggle('falta', faltan.indexOf('fecha') >= 0);
    $('d-nombre').value = d.nombre || '';
    $('datos-error').textContent = '';
    var aviso = '';
    if (d.ia && d.ia.estado === 'error' && !d.revisado) aviso = '' + d.ia.mensaje;
    else if (faltan.length) aviso = 'No se ha podido leer: ' + faltan.map(nombreCampo).join(', ') + '. Rellénalo a mano mirando el documento (botón Ver).';
    $('datos-ia-error').textContent = aviso;
    $('datos-ia-error').className = aviso ? 'aviso-faltan' : '';
    $('datos-leer').hidden = !(LECTURA_AUTOMATICA && estado.ajustes && estado.ajustes.proveedor);
    pintarAdjuntos(d);
    if (!$('dialogo-datos').open) $('dialogo-datos').showModal();
  }

  // Casillas de «Datos» según el tipo: al cambiarlo, se cambia el formulario sin perder lo escrito
  var datosValores = {}, datosLista = [];
  function pintarCamposDatos(faltan) {
    var r = datosRuta && datosRuta.valor();
    var lista = datosLista = camposDe($('d-tipo').value, r && r.opcion);
    construirCampos('d-campos', 'c-', 'datos-error', lista);
    ponerValores(lista, 'c-', datosValores, faltan);
    var esDoc = $('d-tipo').value === CAT.TIPO_DOC, sin = CAT.sinFormulario(r && r.opcion);
    $('d-tipo').parentNode.hidden = sin;
    var conTitulo = sin && !!$('c-titulo');
    $('d-nombre').parentNode.hidden = conTitulo; // ya está en su casilla «Nombre»
    if (conTitulo && !$('c-titulo').value) $('c-titulo').value = $('d-nombre').value || (docAbierto && docAbierto.nombre) || '';
    $('dialogo-datos').querySelector('.adjuntos h3').textContent = esDoc ? '📎 Más archivos de este documento' : '📎 Otros documentos de este gasto';
  }
  $('d-tipo').addEventListener('change', function () {
    Object.assign(datosValores, leerValores(datosLista, 'c-'));
    datosTipoAntes = this.value;
    if (datosRuta) datosRuta.pintar();
    pintarCamposDatos([]);
  });
  // al cambiar de opción, su formulario (sin perder lo escrito)
  function datosCambiaRuta() {
    var r = datosRuta && datosRuta.valor();
    pintarRequeridosDatos();
    if (camposDe($('d-tipo').value, r && r.opcion) === datosLista) return;
    Object.assign(datosValores, leerValores(datosLista, 'c-'));
    pintarCamposDatos([]);
  }
  var datosTipoAntes = null;
  $('d-tipo').addEventListener('focus', function () { datosTipoAntes = this.value; });

  // ---------- Otros documentos del mismo gasto ----------
  function pintarAdjuntos(d) {
    var ul = $('lista-adjuntos');
    ul.textContent = '';
    pintarRequeridosDatos();
    (d.adjuntos || []).forEach(function (a) {
      var li = document.createElement('li');
      var n = document.createElement('span'); n.textContent = a.nombre;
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
  function opcionEnDatos() { var r = datosRuta && datosRuta.valor(); return r && r.opcion; }
  function faltanEnDatos() {
    var tiene = ((docAbierto && docAbierto.adjuntos) || []).map(function (a) { return a.nombre.replace(/\.[^.]+$/, ''); });
    return CAT.requeridos(opcionEnDatos()).filter(function (n) { return tiene.indexOf(n) < 0; });
  }
  function pintarRequeridosDatos() {
    var cont = $('datos-requeridos'), nombres = CAT.requeridos(opcionEnDatos()), faltan = faltanEnDatos();
    cajaRequeridos(cont, nombres);
    nombres.forEach(function (nombre) {
      var f = filaRequerido(cont, nombre);
      if (faltan.indexOf(nombre) < 0) { var ok = document.createElement('span'); ok.textContent = '✓ Subido'; f.appendChild(ok); return; }
      var i = document.createElement('input'); i.type = 'file'; i.accept = 'application/pdf,image/*'; i.hidden = true;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'boton pequeno'; b.textContent = 'Subir ' + nombre;
      b.addEventListener('click', function () { i.click(); });
      i.addEventListener('change', function () {
        var a = this.files[0];
        if (!a || !docAbierto) return;
        var ext = (/\.[^.]+$/.exec(a.name) || [''])[0];
        b.disabled = true; b.textContent = 'Guardando…'; $('datos-error').textContent = '';
        subirAdjuntos(docAbierto.id, [new File([a], nombre + ext, { type: a.type })]).then(refrescarDatos)
          .catch(function (e) { $('datos-error').textContent = e.message; b.disabled = false; b.textContent = 'Subir ' + nombre; });
      });
      f.appendChild(b); f.appendChild(i);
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
      .then(function () { boton.disabled = false; boton.textContent = 'Añadir otro documento'; });
  });

  $('datos-ver').addEventListener('click', function () { if (docAbierto) verDocumento(docAbierto.id); });
  $('datos-cancelar').addEventListener('click', function () { $('dialogo-datos').close(); });
  $('datos-guardar').addEventListener('click', function () {
    var boton = this;
    if (!$('d-fecha').value) { $('datos-error').textContent = 'Pon la fecha del documento.'; return; }
    var listaDatos = datosLista;
    var sinRellenar = listaDatos.filter(function (c) { return c.requerida && !$('c-' + c.clave).value.trim(); });
    if (sinRellenar.length) { $('datos-error').textContent = 'Falta rellenar: ' + sinRellenar.map(function (c) { return c.etiqueta; }).join(', ') + '.'; return; }
    if (!datosRuta.valida()) { $('datos-error').textContent = 'Elige el apartado donde va el documento.'; return; }
    var sinSubir = faltanEnDatos();
    if (sinSubir.length) { $('datos-error').textContent = 'Falta subir: ' + sinSubir.join(', ') + '.'; return; }
    boton.disabled = true;
    api('/api/documento/' + docAbierto.id + '/datos', { json: {
      tipo: $('d-tipo').value, fecha: $('d-fecha').value, nombre: $('d-nombre').value, proyecto: $('d-proyecto').value, ruta: datosRuta.valor(),
      campos: leerValores(listaDatos, 'c-')
    } }).then(function () {
      estado.anioMostrar = $('d-fecha').value.slice(0, 4);
      $('dialogo-datos').close();
      return cargarDocumentos();
    }).catch(function (e) { $('datos-error').textContent = e.message; })
      .then(function () { boton.disabled = false; });
  });
  $('datos-leer').addEventListener('click', function () {
    var boton = this, id = docAbierto.id;
    boton.disabled = true; boton.textContent = 'Leyendo…';
    $('datos-error').textContent = '';
    api('/api/documento/' + id + '/leer', { metodo: 'POST' }).then(cargarDocumentos).then(function () {
      var d = estado.documentos.filter(function (x) { return x.id === id; })[0];
      if (d) abrirDatos(d);
    }).catch(function (e) { $('datos-error').textContent = e.message; })
      .then(function () { boton.disabled = false; boton.textContent = 'Leer automáticamente'; });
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
  $('boton-ajustes').hidden = !LECTURA_AUTOMATICA;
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
    boton.disabled = true; boton.textContent = 'Probando…';
    $('ajustes-error').textContent = ''; $('probar-ok').hidden = true;
    api('/api/ia/probar', { json: { proveedor: proveedorElegido(), clave: $('clave-ia').value, modelo: $('modelo-ia').value } })
      .then(function () { aj.probado = true; $('probar-ok').hidden = false; })
      .catch(function (e) { aj.probado = false; $('ajustes-error').textContent = e.message; })
      .then(function () { boton.disabled = false; boton.textContent = 'Probar'; pintarAjustes(); });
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
      else if (l.modeloListo) $('local-estado').textContent = 'La IA está lista en este ordenador. Pulsa «Probar».';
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
      pintarProton(e.proton);
      if (e.ultimoCambio !== estado.ultimoCambio) cargarDocumentos();
    }).catch(function () {});
  }, 3000);

  // ---------- Proton Drive (lo que llega del móvil) ----------
  function haceCuanto(t) {
    var s = Math.round((Date.now() - t) / 1000);
    return s < 60 ? 'hace ' + Math.max(s, 1) + ' s' : s < 3600 ? 'hace ' + Math.round(s / 60) + ' min' : new Date(t).toLocaleTimeString('es-ES');
  }
  // Las carpetas de dentro de «DocuBox» también se miran: en la pantalla basta con decirlo, sin la lista entera
  function carpetasVistas(lista) {
    var esDentro = function (c) { return lista.some(function (o) { return /[\\/]DocuBox$/.test(o) && c !== o && (c.indexOf(o + '/') === 0 || c.indexOf(o + '\\') === 0); }); };
    return lista.filter(function (c) { return !esDentro(c); }).map(function (c) { return c + (lista.some(function (x) { return x !== c && esDentro(x) && x.indexOf(c) === 0 && /[\\/]DocuBox$/.test(c); }) ? ' (y las carpetas de dentro)' : ''); });
  }
  function pintarProton(p) {
    if (!p) return;
    var t = 'Proton Drive: ';
    if (!p.revisado) t += 'todavía no se ha revisado.';
    else if (!p.carpetas.length) t += 'no se encuentra en este ordenador.';
    else t += 'revisado ' + haceCuanto(p.revisado) + ' en ' + carpetasVistas(p.carpetas).join(' y ') + '.';
    if (p.importados) t += ' Recogidos desde que abriste DocuBox: ' + p.importados + ' (el último ' + haceCuanto(p.ultimoImportado) + ').';
    $('proton-estado').textContent = t + (p.elegida ? ' (carpeta elegida por ti)' : '');
    $('proton-automatico').hidden = !p.elegida;
    $('proton-error').textContent = p.error ? '' + p.error : '';
  }
  $('proton-buscar').addEventListener('click', function () {
    var b = this; b.disabled = true; b.textContent = 'Buscando…';
    api('/api/importar-proton', { metodo: 'POST' }).then(function (r) {
      b.textContent = r.importados ? 'Recogidos: ' + r.importados : 'No hay nada nuevo';
      cargarDocumentos();
      return api('/api/estado').then(function (e) { pintarProton(e.proton); });
    }).catch(function (e) { $('proton-error').textContent = e.message; })
      .then(function () { setTimeout(function () { b.disabled = false; b.textContent = 'Buscar ahora en Proton Drive'; }, 3000); });
  });

  $('proton-carpeta').addEventListener('click', function () {
    api('/api/excel/elegir', { json: { para: 'movil' } }).then(function (r) {
      if (!r.ruta) return;
      return api('/api/proton/carpeta', { json: { ruta: r.ruta } });
    }).then(function () { return api('/api/estado'); }).then(function (e) { if (e) pintarProton(e.proton); })
      .catch(function (e) { $('proton-error').textContent = e.message; });
  });
  $('proton-automatico').addEventListener('click', function () {
    api('/api/proton/carpeta', { json: { ruta: '' } }).then(function () { return api('/api/estado'); })
      .then(function (e) { pintarProton(e.proton); });
  });

  // ---------- Excel ----------
  function pintarExcel(x) {
    if (!x) return;
    estado.excel = x;
    $('excel-copia-texto').textContent = x.copia ? 'Se copia también en: ' + x.copia : '';
    $('boton-copia-excel').textContent = x.copia ? 'Cambiar' : 'Guardar una copia del Excel en Proton Drive u otra nube';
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
    $('qr-aviso').textContent = '';
    $('qr').removeAttribute('src');
    $('dialogo-movil').showModal();
    api('/api/emparejar', { metodo: 'POST' }).then(function (r) {
      $('qr').src = r.qr;
      $('qr').dataset.direccion = r.direccion; // conexión por la wifi de casa (se sigue usando en las pruebas)
      $('qr').dataset.web = r.web || '';
      $('qr-aviso').textContent = r.aviso || '';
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
    var antes = estado.tipoAnadir;
    estado.tipoAnadir = t;
    document.querySelectorAll('#anadir-tipos .tipo-boton').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.tipo === t));
    });
    // Documentación lleva su formulario (corto) y solo se guarda en una «Documentación»
    if ($('dialogo-anadir').open || estado.camposAnadir) {
      var valores = estado.camposAnadir ? leerValores(estado.listaAnadir, 'ac-') : {};
      if (anadirRuta) anadirRuta.pintar();
      pintarCamposAnadir(valores);
    }
  }
  function pintarCamposAnadir(valores) {
    var r = anadirRuta ? anadirRuta.valor() : estado.rutaAnadir;
    var lista = estado.listaAnadir = camposDe(estado.tipoAnadir, r && r.opcion);
    construirCampos('anadir-campos', 'ac-', 'anadir-error', lista);
    ponerValores(lista, 'ac-', valores || {});
    // Presupuestos mensuales: el archivo, con su nombre ya puesto (y las casillas que haya añadido el usuario)
    var sin = CAT.sinFormulario(r && r.opcion);
    $('anadir-zona-tipos').hidden = sin;
    $('anadir-campos').previousElementSibling.hidden = sin;
    if (sin && $('ac-titulo') && !$('ac-titulo').value && estado.archivos.length === 1) $('ac-titulo').value = estado.archivos[0].name.replace(/\.[^.]+$/, '');
    estado.camposAnadir = true;
    pintarRequeridosAnadir(r && r.opcion);
  }
  // Donativos e Inversiones: la gestión no se guarda sin sus documentos obligatorios
  function cajaRequeridos(cont, nombres) {
    cont.textContent = ''; cont.hidden = !nombres.length;
    if (!nombres.length) return;
    var h = document.createElement('h3'); h.textContent = 'Documentos obligatorios'; cont.appendChild(h);
  }
  function filaRequerido(cont, nombre) {
    var f = document.createElement('div'); f.className = 'requerido'; f.dataset.nombre = nombre;
    var t = document.createElement('strong'); t.textContent = nombre; f.appendChild(t);
    cont.appendChild(f); return f;
  }
  function pintarRequeridosAnadir(opcion) {
    var cont = $('anadir-requeridos'), nombres = CAT.requeridos(opcion);
    cajaRequeridos(cont, nombres);
    nombres.forEach(function (nombre) {
      var f = filaRequerido(cont, nombre);
      var i = document.createElement('input'); i.type = 'file'; i.accept = 'application/pdf,image/*'; i.hidden = true;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'boton pequeno';
      var poner = function () { var a = estado.requeridos[nombre]; b.textContent = a ? '✓ ' + a.name + ' · cambiar' : 'Subir ' + nombre; };
      i.addEventListener('change', function () { if (this.files[0]) estado.requeridos[nombre] = this.files[0]; $('anadir-error').textContent = ''; poner(); });
      b.addEventListener('click', function () { i.click(); });
      poner(); f.appendChild(b); f.appendChild(i);
    });
  }

  function pintarProyectosAnadir() {
    estado.proyectoAnadir = principalId();
    var zona = $('anadir-proyectos');
    zona.textContent = '';
    var lista = org().proyectos;
    if (!lista.some(function (p) { return p.id === estado.proyectoAnadir; })) estado.proyectoAnadir = lista.length === 1 ? lista[0].id : null;
    lista.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'tipo-boton'; b.textContent = p.nombre;
      b.setAttribute('aria-pressed', String(p.id === estado.proyectoAnadir));
      b.addEventListener('click', function () { if (estado.proyectoAnadir !== p.id) estado.rutaAnadir = null; estado.proyectoAnadir = p.id; pintarProyectosAnadir(); });
      zona.appendChild(b);
    });
    zona.hidden = zona.previousElementSibling.hidden = true;
    anadirRuta = selectorRuta($('anadir-ruta'), { proyectoId: function () { return estado.proyectoAnadir; }, tipo: function () { return estado.tipoAnadir; }, ruta: estado.rutaAnadir || null, modo: 'colgar', conOpcion: true,
      ponerTipo: function (t) {
        estado.tipoAnadir = t;
        document.querySelectorAll('#anadir-tipos .tipo-boton').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tipo === t)); });
      },
      alCambiar: function (r) {
        estado.rutaAnadir = r;
        // cada opción puede tener su formulario: se cambia sin perder lo escrito
        if (estado.camposAnadir && camposDe(estado.tipoAnadir, r && r.opcion) !== estado.listaAnadir) pintarCamposAnadir(leerValores(estado.listaAnadir, 'ac-'));
      } });
  }
  var anadirRuta = null;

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
    estado.camposAnadir = false;
    estado.requeridos = {};
    elegirTipo(estado.tipoAnadir);
    pintarProyectosAnadir();
    pintarCamposAnadir({});
    $('dialogo-anadir').showModal();
  });
  $('anadir-fecha').addEventListener('change', function () { this.dataset.tocada = '1'; });
  $('anadir-cancelar').addEventListener('click', function () { $('dialogo-anadir').close(); });
  $('anadir-guardar').addEventListener('click', function () {
    if (!estado.proyectoAnadir) { $('anadir-error').textContent = 'Elige el proyecto.'; return; }
    if (anadirRuta && !anadirRuta.valida()) { $('anadir-error').textContent = estado.tipoAnadir === CAT.TIPO_DOC ? 'Elige en qué Documentación va.' : 'Elige el apartado donde va.'; return; }
    var listaAnadir = estado.listaAnadir;
    var sinRellenar = listaAnadir.filter(function (c) { return c.requerida && !$('ac-' + c.clave).value.trim(); });
    if (sinRellenar.length) { $('anadir-error').textContent = 'Falta rellenar: ' + sinRellenar.map(function (c) { return c.etiqueta; }).join(', ') + '.'; return; }
    var valores = leerValores(listaAnadir, 'ac-');
    var rutaElegida = anadirRuta ? anadirRuta.valor() : null;
    var obligatorios = CAT.requeridos(rutaElegida && rutaElegida.opcion);
    if (obligatorios.length) {
      if (estado.archivos.length > 1 && !estado.juntos) { $('anadir-error').textContent = 'Sube las gestiones de una en una: cada una lleva sus documentos obligatorios.'; return; }
      var sinSubir = obligatorios.filter(function (n) { return !estado.requeridos[n]; });
      if (sinSubir.length) { $('anadir-error').textContent = 'Falta subir: ' + sinSubir.join(', ') + '.'; return; }
    }
    var boton = this; boton.disabled = true; boton.textContent = 'Guardando…';
    var fecha = $('anadir-fecha').value || hoy();
    var principales = estado.juntos ? estado.archivos.slice(0, 1) : estado.archivos;
    var extra = obligatorios.map(function (n) {
      var a = estado.requeridos[n], ext = (/\.[^.]+$/.exec(a.name) || [''])[0];
      return new File([a], n + ext, { type: a.type });
    }).concat(estado.juntos ? estado.archivos.slice(1) : []);
    principales.reduce(function (p, archivo) {
      return p.then(function () {
        var auto = estado.ajustes && estado.ajustes.modo === 'ia';
        var nombre = archivo.name.replace(/\.[^.]+$/, '');
        var datos = { nombre: nombre, nombreAutomatico: nombre, tipo: estado.tipoAnadir, fecha: fecha, mime: archivo.type, proyecto: estado.proyectoAnadir, ruta: rutaElegida, campos: valores,
          tipoPorIA: auto && !estado.tipoTocado, fechaPorIA: auto && !$('anadir-fecha').dataset.tocada };
        return api('/api/anadir', { cuerpo: archivo, cabeceras: { 'X-Caja-Datos': encodeURIComponent(JSON.stringify(datos)), 'Content-Type': 'application/octet-stream' } })
          .then(function (r) {
            // se enseña ya, sin esperar a recargar la lista
            if (r.documento) estado.documentos = estado.documentos.filter(function (d) { return d.id !== r.id; }).concat(r.documento);
            if (!extra.length) return null;
            return subirAdjuntos(r.id, extra).catch(function (e) {
              if (!obligatorios.length) throw e;
              // sin sus documentos obligatorios no queda guardada
              return api('/api/documento/' + r.id + '/papelera', { metodo: 'POST' }).then(cargarDocumentos).then(function () { throw e; });
            });
          });
      });
    }, Promise.resolve()).then(function () {
      $('dialogo-anadir').close();
      estado.rutaAnadir = null;
      estado.anioMostrar = fecha.slice(0, 4);
      // Igual que al pulsar un apartado: se redibujan sus tarjetas y su lista al momento…
      redibujarApartado();
      // …y luego se recarga todo por si ha cambiado algo más
      return cargarDocumentos().then(redibujarApartado, avisoRedibujar);
    }).catch(function (e) {
      if ($('dialogo-anadir').open) $('anadir-error').textContent = e.message; else avisoRedibujar(e);
    })
      .then(function () { boton.disabled = false; boton.textContent = 'Guardar'; });
  });

  // ---------- Proyectos, casillas del formulario y listas de opciones ----------
  var TIPOS_CAMPO = CajaCampos.TIPOS_CAMPO;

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
    b.type = 'button'; b.className = 'boton pequeno suave'; b.textContent = 'Borrar';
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

    pintarListas();
    pintarCampos();
  }

  function pintarListas() {
    var cont = $('org-listas'); cont.textContent = '';
    todasListas().forEach(function (l) {
      var propia = l.id !== 'pagos' && l.id !== 'categorias';
      var det = document.createElement('details');
      det.open = !!estado.listaAbierta && estado.listaAbierta === l.id;
      det.addEventListener('toggle', function () { if (det.open) estado.listaAbierta = l.id; });
      var sum = document.createElement('summary');
      var sn = document.createElement('strong'); sn.textContent = l.nombre;
      var sc = document.createElement('span'); sc.className = 'cuantas'; sc.textContent = l.opciones.length === 1 ? '1 opción' : l.opciones.length + ' opciones';
      var sv = document.createElement('span'); sv.className = 'boton pequeno ver';
      sum.appendChild(sn); sum.appendChild(sc); sum.appendChild(sv);
      det.appendChild(sum);
      if (propia) {
        var filaNombre = document.createElement('div'); filaNombre.className = 'fila';
        var n = campoTexto(l.nombre); n.setAttribute('aria-label', 'Nombre de la lista');
        n.addEventListener('change', function () { guardarOrg('/api/listas/' + l.id + '/renombrar', { nombre: n.value }); });
        filaNombre.appendChild(n);
        filaNombre.appendChild(botonBorrar(function () {
          if (!confirm('¿Borrar la lista «' + l.nombre + '» y todas sus opciones?')) return;
          guardarOrg('/api/listas/' + l.id + '/borrar');
        }));
        det.appendChild(filaNombre);
      }
      var ul = document.createElement('ul'); ul.className = 'lista-editable';
      l.opciones.forEach(function (op) {
        var li = document.createElement('li');
        var nombre = campoTexto(op.nombre); nombre.setAttribute('aria-label', 'Nombre de la opción');
        nombre.addEventListener('change', function () { guardarOrg('/api/listas/' + l.id + '/opciones/' + op.id, { nombre: nombre.value }); });
        li.appendChild(nombre);
        li.appendChild(botonBorrar(function () {
          if (!confirm('¿Borrar «' + op.nombre + '»?')) return;
          guardarOrg('/api/listas/' + l.id + '/opciones/' + op.id + '/borrar');
        }));
        ul.appendChild(li);
      });
      det.appendChild(ul);
      var nueva = document.createElement('div'); nueva.className = 'fila nuevo';
      var i = campoTexto('', 60); i.placeholder = 'Opción nueva';
      var b = document.createElement('button'); b.type = 'button'; b.className = 'boton'; b.textContent = 'Añadir opción';
      var anadir = function () {
        if (!i.value.trim()) { $('organizar-error').textContent = 'Escribe el nombre de la opción.'; return; }
        estado.listaAbierta = l.id;
        guardarOrg('/api/listas/' + l.id + '/opciones', { nombre: i.value.trim() });
      };
      b.addEventListener('click', anadir);
      i.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); anadir(); } });
      nueva.appendChild(i); nueva.appendChild(b);
      det.appendChild(nueva);
      cont.appendChild(det);
    });
  }

  // Tipos con un ejemplo, para que se entienda qué es cada uno.
  var TIPOS_CON_EJEMPLO = {
    texto: 'Texto corto (un nombre, una referencia)',
    textoLargo: 'Texto largo (una nota)',
    numero: 'Número (unidades, kilómetros…)',
    euros: 'Importe en euros',
    porcentaje: 'Porcentaje (como el IVA)',
    fecha: 'Fecha',
    lista: 'Elegir de una lista (tarjetas, proveedores…)'
  };
  Object.keys(TIPOS_CON_EJEMPLO).forEach(function (t) { $('campo-tipo').appendChild(new Option(TIPOS_CON_EJEMPLO[t], t)); });

  function descripcionCampo(c) {
    var d = c.tipo === 'euros' ? 'Importe en euros' : TIPOS_CAMPO[c.tipo] || c.tipo;
    if (c.tipo === 'lista') {
      var l = todasListas().filter(function (x) { return x.id === c.lista; })[0];
      d = l ? 'Se elige de la lista «' + l.nombre + '»' : 'Lista borrada: pulsa «Cambiar» y elige otra';
    }
    return d + (c.requerida ? ' · obligatoria' : '');
  }

  // El apartado cuyas casillas se están viendo en «Casillas y listas»
  estado.formularioDe = CAT.AREAS[0].opciones[0];
  function formularioEditado() {
    var o = estado.formularioDe;
    return camposDe(CAT.soloDocumentos(o) ? CAT.TIPO_DOC : null, o);
  }
  function pintarSelectorFormulario() {
    var cont = $('campos-areas'), op = CAT.OPCIONES[estado.formularioDe];
    cont.textContent = '';
    CAT.AREAS.forEach(function (a) {
      var caja = document.createElement('div'); caja.className = 'campos-area area-' + a.id;
      var h = document.createElement('h3'); h.textContent = a.nombre; caja.appendChild(h);
      var chips = document.createElement('div'); chips.className = 'chips';
      a.opciones.forEach(function (id) {
        var b = document.createElement('button'), elegida = id === estado.formularioDe;
        b.type = 'button'; b.className = 'chip' + (elegida ? ' elegida' : ''); b.dataset.opcion = id;
        b.setAttribute('aria-pressed', String(elegida));
        b.style.setProperty('--c', CAT.OPCIONES[id].color);
        b.textContent = CAT.OPCIONES[id].nombre;
        b.addEventListener('click', function () {
          estado.formularioDe = id; pintarCampos();
          var nuevo = $('campos-areas').querySelector('[data-opcion="' + id + '"]'); if (nuevo) nuevo.focus({ preventScroll: true });
        });
        chips.appendChild(b);
      });
      caja.appendChild(chips); cont.appendChild(caja);
    });
    $('paso-casillas').style.setProperty('--paso', op.color);
    $('campos-titulo').textContent = 'Casillas de: ' + op.nombre;
    $('campos-nombre').textContent = op.nombre;
  }
  function borrarCampo(c) {
    if (!confirm('¿Borrar la casilla «' + c.etiqueta + '» de «' + CAT.OPCIONES[estado.formularioDe].nombre + '»? Lo que ya escribiste en ella no se pierde, pero dejará de verse.')) return;
    guardarOrg('/api/campos/' + c.clave + '/borrar', { opcion: estado.formularioDe });
  }

  // ----- Copiar las casillas de un apartado a otros -----
  $('campos-copiar').addEventListener('click', function () {
    var cont = $('copiar-lista'); cont.textContent = '';
    $('copiar-titulo').textContent = 'Copiar las casillas de «' + CAT.OPCIONES[estado.formularioDe].nombre + '»';
    CAT.AREAS.forEach(function (a) {
      var h = document.createElement('h3'); h.textContent = a.nombre; cont.appendChild(h);
      var grupo = document.createElement('div'); grupo.className = 'copiar-grupo'; cont.appendChild(grupo);
      a.opciones.forEach(function (id) {
        if (id === estado.formularioDe) return;
        var l = document.createElement('label'); l.className = 'marca';
        var i = document.createElement('input'); i.type = 'checkbox'; i.value = id;
        l.appendChild(i); l.appendChild(document.createTextNode(' ' + CAT.OPCIONES[id].nombre));
        grupo.appendChild(l);
      });
    });
    $('copiar-error').textContent = '';
    $('dialogo-copiar').showModal();
  });
  $('copiar-cancelar').addEventListener('click', function () { $('dialogo-copiar').close(); });
  $('copiar-aceptar').addEventListener('click', function () {
    var a = Array.prototype.map.call($('copiar-lista').querySelectorAll('input:checked'), function (i) { return i.value; });
    if (!a.length) { $('copiar-error').textContent = 'Marca al menos un apartado.'; return; }
    api('/api/campos/copiar', { json: { opcion: estado.formularioDe, a: a } })
      .then(recargarOrg).then(function () { $('dialogo-copiar').close(); })
      .catch(function (e) { $('copiar-error').textContent = e.message; });
  });

  function pintarCampos() {
    pintarSelectorFormulario();
    var ul = $('org-campos'); ul.textContent = '';
    var arrastrando = null;
    formularioEditado().forEach(function (c) {
      var li = document.createElement('li');
      li.draggable = true; li.dataset.clave = c.clave;
      var asa = document.createElement('span'); asa.className = 'asa'; asa.textContent = '⠿'; asa.title = 'Arrastra para cambiar el orden';
      var nombre = document.createElement('span'); nombre.className = 'nombre'; nombre.textContent = c.etiqueta;
      var tipo = document.createElement('span'); tipo.className = 'tipo-campo'; tipo.textContent = descripcionCampo(c);
      var b = document.createElement('button'); b.type = 'button'; b.className = 'boton pequeno'; b.textContent = 'Cambiar';
      b.addEventListener('click', function () { abrirCampo(c); });
      var x = document.createElement('button'); x.type = 'button'; x.className = 'boton pequeno peligro'; x.textContent = 'Borrar';
      x.addEventListener('click', function () { borrarCampo(c); });
      li.appendChild(asa); li.appendChild(nombre); li.appendChild(tipo); li.appendChild(b); li.appendChild(x);
      li.addEventListener('dragstart', function (ev) { arrastrando = li; li.classList.add('arrastrando'); ev.dataTransfer.effectAllowed = 'move'; try { ev.dataTransfer.setData('text/plain', c.clave); } catch (e) {} });
      li.addEventListener('dragend', function () { li.classList.remove('arrastrando'); });
      li.addEventListener('dragover', function (ev) {
        ev.preventDefault();
        if (!arrastrando || arrastrando === li) return;
        var r = li.getBoundingClientRect();
        ul.insertBefore(arrastrando, ev.clientY < r.top + r.height / 2 ? li : li.nextSibling);
      });
      li.addEventListener('drop', function (ev) {
        ev.preventDefault();
        var claves = Array.prototype.map.call(ul.children, function (x) { return x.dataset.clave; });
        guardarOrg('/api/campos/orden', { claves: claves, opcion: estado.formularioDe });
      });
      ul.appendChild(li);
    });
  }

  // ----- Exportar sin cifrar -----
  var NOMBRES_TRIMESTRE = { T1: '1.º trimestre (ene-mar)', T2: '2.º trimestre (abr-jun)', T3: '3.º trimestre (jul-sep)', T4: '4.º trimestre (oct-dic)' };
  $('boton-exportar').addEventListener('click', function () {
    var cont = $('exportar-proyectos'); cont.textContent = '';
    CAT.AREAS.map(function (a) { return { id: a.id, nombre: a.nombre }; }).concat([{ id: 'sin', nombre: 'Sin clasificar' }]).forEach(function (a) {
      var l = document.createElement('label'); l.className = 'marca';
      var c = document.createElement('input'); c.type = 'checkbox'; c.value = a.id; c.checked = true;
      l.appendChild(c); l.appendChild(document.createTextNode(' ' + a.nombre));
      cont.appendChild(l);
    });
    var sel = $('exportar-periodo'); sel.textContent = '';
    sel.appendChild(new Option('Todo', ''));
    var periodos = {};
    estado.documentos.forEach(function (d) { if (d.anio) { periodos[d.anio] = periodos[d.anio] || {}; if (d.trimestre) periodos[d.anio][d.trimestre] = true; } });
    Object.keys(periodos).sort().reverse().forEach(function (a) {
      sel.appendChild(new Option('Año ' + a + ' completo', a));
      Object.keys(periodos[a]).sort().forEach(function (t) { sel.appendChild(new Option(a + ' · ' + (NOMBRES_TRIMESTRE[t] || t), a + '-' + t)); });
    });
    $('exportar-error').textContent = '';
    $('exportar-hacer').disabled = false; $('exportar-hacer').textContent = 'Elegir dónde guardarla…';
    $('dialogo-exportar').showModal();
  });
  $('exportar-cancelar').addEventListener('click', function () { $('dialogo-exportar').close(); });
  $('exportar-hacer').addEventListener('click', function () {
    var areas = Array.prototype.filter.call(document.querySelectorAll('#exportar-proyectos input'), function (c) { return c.checked; }).map(function (c) { return c.value; });
    if (!areas.length) { $('exportar-error').textContent = 'Marca al menos uno.'; return; }
    var boton = this; boton.disabled = true; boton.textContent = 'Exportando…';
    api('/api/exportar', { json: { areas: areas, periodo: $('exportar-periodo').value } }).then(function (r) {
      boton.disabled = false; boton.textContent = 'Elegir dónde guardarla…';
      if (r.cancelado) return;
      $('dialogo-exportar').close();
      alert('Listo: ' + r.documentos + ' documento' + (r.documentos === 1 ? '' : 's') + ' en la carpeta\n' + r.carpeta);
    }).catch(function (e) {
      boton.disabled = false; boton.textContent = 'Elegir dónde guardarla…';
      $('exportar-error').textContent = e.message;
    });
  });

  // ----- Ventana para crear o cambiar una casilla -----
  var campoEnEdicion = null; // null = casilla nueva
  function rellenarListasCampo(valor) {
    var sel = $('campo-lista'); sel.textContent = '';
    sel.appendChild(new Option('— Elige la lista —', ''));
    todasListas().forEach(function (l) { sel.appendChild(new Option(l.nombre, l.id)); });
    sel.value = valor || '';
  }
  function abrirCampo(c) {
    campoEnEdicion = c || null;
    $('campo-titulo').textContent = c ? 'Cambiar la casilla «' + c.etiqueta + '»' : 'Añadir una casilla en «' + CAT.OPCIONES[estado.formularioDe].nombre + '»';
    $('campo-nombre').value = c ? c.etiqueta : '';
    $('campo-tipo').value = c ? c.tipo : 'texto';
    rellenarListasCampo(c && c.lista);
    $('campo-lista-nueva').value = '';
    $('campo-lista-zona').hidden = $('campo-tipo').value !== 'lista';
    $('campo-requerida').checked = !!(c && c.requerida);
    $('campo-error').textContent = '';
    $('dialogo-campo').showModal();
    $('campo-nombre').focus();
  }
  $('anadir-campo').addEventListener('click', function () { abrirCampo(null); });
  $('campo-tipo').addEventListener('change', function () { $('campo-lista-zona').hidden = this.value !== 'lista'; });
  $('campo-cancelar').addEventListener('click', function () { $('dialogo-campo').close(); });
  $('campo-lista-crear').addEventListener('click', function () {
    var nombre = $('campo-lista-nueva').value.trim();
    if (!nombre) { $('campo-error').textContent = 'Escribe el nombre de la lista nueva.'; return; }
    api('/api/listas', { json: { nombre: nombre } }).then(function (l) {
      return api('/api/estado').then(function (e) {
        if (e.organizacion) estado.org = e.organizacion;
        rellenarListasCampo(l.id); $('campo-lista-nueva').value = ''; $('campo-error').textContent = '';
        pintarListas();
      });
    }).catch(function (e) { $('campo-error').textContent = e.message; });
  });
  $('campo-guardar').addEventListener('click', function () {
    var etiqueta = $('campo-nombre').value.trim(), tipo = $('campo-tipo').value, lista = $('campo-lista').value;
    if (!etiqueta) { $('campo-error').textContent = 'Escribe el nombre de la casilla.'; return; }
    if (tipo === 'lista' && !lista) { $('campo-error').textContent = 'Elige de qué lista se elige, o crea una nueva.'; return; }
    var cuerpo = { etiqueta: etiqueta, tipo: tipo, lista: lista, requerida: $('campo-requerida').checked, opcion: estado.formularioDe };
    api(campoEnEdicion ? '/api/campos/' + campoEnEdicion.clave : '/api/campos', { json: cuerpo })
      .then(recargarOrg).then(function () { $('dialogo-campo').close(); })
      .catch(function (e) { $('campo-error').textContent = e.message; });
  });
  $('anadir-lista').addEventListener('click', function () {
    var nombre = $('nueva-lista').value.trim();
    if (!nombre) { $('organizar-error').textContent = 'Escribe el nombre de la lista.'; return; }
    guardarOrg('/api/listas', { nombre: nombre }).then(function () { $('nueva-lista').value = ''; });
  });

  $('anadir-proyecto').addEventListener('click', function () {
    var nombre = $('nuevo-proyecto').value.trim();
    if (!nombre) { $('organizar-error').textContent = 'Escribe el nombre del proyecto.'; return; }
    guardarOrg('/api/proyectos', { nombre: nombre }).then(function () { $('nuevo-proyecto').value = ''; });
  });
  [['nuevo-proyecto', 'anadir-proyecto'], ['nueva-lista', 'anadir-lista']].forEach(function (par) {
    $(par[0]).addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); $(par[1]).click(); } });
  });
  $('boton-organizar').addEventListener('click', function () {
    $('organizar-error').textContent = '';
    // se abre en el apartado que se está viendo
    if (estado.sel && CAT.OPCIONES[estado.sel.opcion]) estado.formularioDe = estado.sel.opcion;
    pintarOrganizar();
    $('dialogo-organizar').showModal();
    $('dialogo-organizar').scrollTop = 0;
  });
  $('cerrar-organizar').addEventListener('click', function () { $('dialogo-organizar').close(); });

  // ---------- Copia del Excel en la nube ----------
  function pintarCopia() {
    var x = estado.excel || {};
    $('estado-copia').textContent = x.copia ? 'Ahora se copia en: ' + x.copia : 'Ahora no se guarda ninguna copia.';
    $('quitar-copia-excel').hidden = !x.copia;
    $('elegir-carpeta-excel').hidden = !x.puedeElegir;
    return api('/api/excel/nubes').then(function (r) {
      var cont = $('nubes'); cont.textContent = '';
      r.nubes.forEach(function (n) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'tipo-boton';
        b.textContent = 'Usar ' + n.nombre;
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
    api('/api/excel/elegir', { json: { para: 'excel' } }).then(function (r) { if (r.ruta) return guardarCopia(r.ruta, false); })
      .catch(function (e) { $('excel-copia-error').textContent = e.message; });
  });
  $('quitar-copia-excel').addEventListener('click', function () { guardarCopia('', false); });
  $('cerrar-excel').addEventListener('click', function () { $('dialogo-excel').close(); });

  // ---------- Enlaces «Ver» del Excel ----------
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
