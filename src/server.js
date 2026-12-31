'use strict';
/*
 * Dos pequeños servidores dentro de la app de escritorio:
 *
 * 1) "Panel" (solo este ordenador, 127.0.0.1): la ventana de la app.
 *    Necesita una llave aleatoria que se crea en cada arranque.
 * 2) "Buzón del móvil" (la wifi de casa): solo deja emparejar un móvil con
 *    un código de un solo uso y recibir documentos YA CIFRADOS en el móvil.
 *    Nunca entrega documentos ni datos.
 */
const http = require('http');
const fs = require('fs');
const fsp = fs.promises; // Proton Drive (y otras nubes): siempre sin bloquear, macOS a veces tarda en contestar
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');
const zlib = require('zlib');
const { Vault } = require('./vault');
const { crearExcel, ordenRuta, NOMBRE: NOMBRE_EXCEL } = require('./excel');
const IA = require('./ia');
const Formato = require('../public/shared/caja-formato.js');
const Campos = require('../public/shared/campos.js');
const Catalogo = require('../public/shared/catalogo.js');

const PUBLICO = path.join(__dirname, '..', 'public');
const NACL = require.resolve('tweetnacl/nacl-fast.min.js');
// La página del móvil se guarda en el móvil (un año), para que abra aunque el ordenador esté apagado o lejos.
// (Si la app se actualiza, el móvil lo nota la próxima vez que conecte y recarga la página.)
const CACHE_MOVIL = 'public, max-age=31536000';
function versionPaginaMovil() {
  const h = require('crypto').createHash('sha256');
  const archivos = (d) => fs.readdirSync(d).sort().map((f) => path.join(d, f)).filter((f) => fs.statSync(f).isFile());
  for (const f of [...archivos(path.join(PUBLICO, 'm')), ...archivos(path.join(PUBLICO, 'shared')), NACL]) h.update(fs.readFileSync(f));
  return h.digest('hex').slice(0, 12);
}
const MAX_SUBIDA = 60 * 1024 * 1024;
// App del móvil en internet (https): se abre en cualquier sitio, también sin conexión.
// Solo tiene el programa: los documentos van del móvil a Proton Drive y nunca pasan por ahí.
const WEB_MOVIL = process.env.DOCUBOX_WEB || 'https://cesribver.github.io/Caja-Documentos/';
const TIPOS_MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png'
};
/**
 * Carpetas de nubes que ya sincronizan en este ordenador (Proton Drive primero).
 * Asíncrona: si macOS tarda en contestar sobre una nube (p. ej. mientras Proton sincroniza),
 * DocuBox sigue funcionando en vez de quedarse esperando.
 */
async function carpetasNube(casa = os.homedir()) {
  const salida = [];
  const esDir = async (d) => { try { return (await fsp.stat(d)).isDirectory(); } catch { return false; } };
  const dirs = async (d) => { try { return (await fsp.readdir(d, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name)); } catch { return []; } };
  // Dentro de la carpeta de la nube, la que se sincroniza ("My files", "Mi unidad"…), si la hay.
  const buena = (d) => /^(my files|mis archivos|my drive|mi unidad)$/i.test(path.basename(d));
  const dentro = async (ruta) => {
    const primeros = await dirs(ruta);
    const directa = primeros.find(buena);
    if (directa) return directa;
    for (const d of primeros) { const b = (await dirs(d)).find(buena); if (b) return b; }
    return ruta;
  };
  const mirar = async (nombre, ruta) => { if (await esDir(ruta)) salida.push({ nombre, ruta: await dentro(ruta) }); };
  const nombres = [[/^ProtonDrive/i, 'Proton Drive'], [/^Proton Drive/i, 'Proton Drive'], [/^GoogleDrive/i, 'Google Drive'], [/^OneDrive/i, 'OneDrive'], [/^Dropbox/i, 'Dropbox'], [/^iCloudDrive$/i, 'iCloud Drive']];
  const buscarEn = async (dir) => {
    let lista; try { lista = await fsp.readdir(dir); } catch { return; }
    for (const f of lista) {
      const n = nombres.find(([re]) => re.test(f));
      if (!n) continue;
      const m = /-(.+?)(?:-folder)?$/.exec(f);
      await mirar(n[1] + (m && m[1].trim() ? ' (' + m[1].trim() + ')' : ''), path.join(dir, f));
    }
  };
  await buscarEn(path.join(casa, 'Library', 'CloudStorage')); // Mac
  await buscarEn(casa); // Windows (y Dropbox en Mac)
  await mirar('iCloud Drive', path.join(casa, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
  const vistos = new Set();
  return salida.filter((c) => !vistos.has(c.ruta) && vistos.add(c.ruta))
    .sort((a, b) => (b.nombre.startsWith('Proton') ? 1 : 0) - (a.nombre.startsWith('Proton') ? 1 : 0));
}

const MIME_PERMITIDOS = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];

function ipDeCasa() {
  const candidatas = [];
  for (const [nombre, lista] of Object.entries(os.networkInterfaces())) {
    for (const i of lista || []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      let puntos = 0;
      if (/^192\.168\./.test(i.address)) puntos += 3;
      else if (/^10\./.test(i.address)) puntos += 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(i.address)) puntos += 1;
      if (/^(wl|wi-?fi|en|eth)/i.test(nombre)) puntos += 1;
      if (/(vbox|vmnet|docker|veth|virtual|hyper-v|vethernet)/i.test(nombre)) puntos -= 5;
      candidatas.push({ ip: i.address, puntos });
    }
  }
  candidatas.sort((a, b) => b.puntos - a.puntos);
  return candidatas.length ? candidatas[0].ip : '127.0.0.1';
}

function responder(res, estado, cuerpo, cabeceras = {}) {
  const esBuffer = Buffer.isBuffer(cuerpo) || cuerpo instanceof Uint8Array;
  const datos = esBuffer ? Buffer.from(cuerpo) : Buffer.from(JSON.stringify(cuerpo ?? {}));
  res.writeHead(estado, {
    'Content-Type': esBuffer ? 'application/octet-stream' : 'application/json; charset=utf-8',
    'Content-Length': datos.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...cabeceras
  });
  res.end(datos);
}

function leerCuerpo(req, max = MAX_SUBIDA) {
  return new Promise((ok, mal) => {
    const trozos = [];
    let total = 0;
    req.on('data', (t) => {
      total += t.length;
      if (total > max) { mal(Object.assign(new Error('Demasiado grande'), { estado: 413 })); req.destroy(); return; }
      trozos.push(t);
    });
    req.on('end', () => ok(Buffer.concat(trozos)));
    req.on('error', mal);
  });
}

async function leerJSON(req, max = 64 * 1024) {
  try { return JSON.parse((await leerCuerpo(req, max)).toString('utf8') || '{}'); }
  catch { throw Object.assign(new Error('Petición no válida'), { estado: 400 }); }
}

function servirEstatico(res, raiz, relativo, cache = 'no-cache') {
  const destino = path.normalize(path.join(raiz, relativo));
  if (!destino.startsWith(raiz + path.sep) && destino !== raiz) return responder(res, 404, { error: 'No existe' });
  let archivo = destino;
  if (fs.existsSync(archivo) && fs.statSync(archivo).isDirectory()) archivo = path.join(archivo, 'index.html');
  if (!fs.existsSync(archivo)) return responder(res, 404, { error: 'No existe' });
  const contenido = fs.readFileSync(archivo);
  res.writeHead(200, {
    'Content-Type': TIPOS_MIME[path.extname(archivo)] || 'application/octet-stream',
    'Content-Length': contenido.length,
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; object-src 'none'; frame-ancestors 'none'"
  });
  res.end(contenido);
}

function fechaHoy() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function limpiarDatos(d, origen, org) {
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(d.fecha) ? d.fecha : fechaHoy();
  // Tipo y sitio de acuerdo: lo de «Documentación» es Documentación (y al revés)
  // (al llegar un documento manda el sitio: si va en una «Documentación», es Documentación)
  const rutaLimpia = limpiarRuta(d.ruta);
  const sitio = Catalogo.encajar(null, rutaLimpia, Formato.TIPOS[d.tipo] ? d.tipo : 'otro');
  return {
    nombre: String(d.nombre || 'Documento').slice(0, 120),
    tipo: sitio.tipo,
    fecha,
    mime: MIME_PERMITIDOS.includes(d.mime) ? d.mime : 'application/octet-stream',
    paginas: Number.isInteger(d.paginas) ? d.paginas : undefined,
    proyecto: typeof d.proyecto === 'string' ? d.proyecto.slice(0, 40) : undefined,
    ruta: sitio.ruta,
    campos: d.campos ? Campos.limpiar(d.campos, Campos.deOpcion(org, sitio.ruta && sitio.ruta.opcion, sitio.tipo)) : undefined,
    tipoPorIA: d.tipoPorIA === true || undefined,
    fechaPorIA: d.fechaPorIA === true || undefined,
    nombreAutomatico: typeof d.nombreAutomatico === 'string' ? d.nombreAutomatico.slice(0, 120) : undefined,
    origen,
    anadido: new Date().toISOString()
  };
}

// Dónde va el documento (opción › apartados). Aquí solo la forma; si existe se mira con el proyecto.
function limpiarRuta(r) {
  if (!r || typeof r !== 'object' || !Catalogo.OPCIONES[r.opcion] || !Array.isArray(r.partes)) return undefined;
  const partes = r.partes.slice(0, 8).map((x) => String(x).slice(0, 40)).filter(Boolean);
  return partes.length ? { opcion: r.opcion, partes } : undefined;
}

function nombreCarpeta(nombre) {
  return String(nombre || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').slice(0, 60) || 'Proyecto';
}

const PAGOS_INICIALES = [
  { id: 'efectivo', nombre: 'Efectivo', tipo: 'efectivo' },
  { id: 'tarjeta', nombre: 'Tarjeta', tipo: 'tarjeta' },
  { id: 'transferencia', nombre: 'Transferencia', tipo: 'transferencia' },
  { id: 'bizum', nombre: 'Bizum', tipo: 'bizum' },
  { id: 'domiciliacion', nombre: 'Domiciliación', tipo: 'domiciliacion' }
];

async function crearServidores(opciones) {
  const carpeta = opciones.carpetaDocumentos;
  fs.mkdirSync(carpeta, { recursive: true });
  const vault = new Vault(carpeta);
  const llavePanel = crypto.randomBytes(32).toString('base64url');
  let codigoEmparejar = null; // { codigo, caduca }
  const cacheDatos = new Map(); // ruta -> { mtime, datos }
  let ultimoCambio = Date.now();
  let temporizadorExcel = null;
  let excel = { actualizado: null, error: null };
  let puertoEnlaces = null; // enlaces «📄 Ver» del Excel: http://127.0.0.1:PUERTO/ver/ID
  let verPedido = null;
  const enlaceVer = () => (puertoEnlaces ? `http://127.0.0.1:${puertoEnlaces}/ver/` : 'caja-documentos://ver/');

  function marcarCambio() {
    ultimoCambio = Date.now();
    programarExcel(800);
    setImmediate(() => { try { programarIA(); } catch (e) { console.error(e); } });
  }

  // El Excel se rehace poco después de cada cambio (solo con la caja abierta).
  function programarExcel(espera) {
    clearTimeout(temporizadorExcel);
    temporizadorExcel = setTimeout(() => {
      if (!vault.abierta) return;
      crearExcel(documentos(), carpeta, orgExcel(), enlaceVer()).then((ruta) => {
        excel = { actualizado: new Date().toISOString(), error: null };
        copiarExcel(ruta);
      }).catch((e) => {
        excel = { actualizado: excel.actualizado, error: 'No se ha podido actualizar el Excel. Si lo tienes abierto, ciérralo.' };
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) console.error(e);
        programarExcel(30000);
      });
    }, espera);
    if (temporizadorExcel.unref) temporizadorExcel.unref();
  }

  // Copia del Excel en otra carpeta (p. ej. la de Proton Drive, que lo sube a la nube).
  function copiaExcel() { return (vault.datos && vault.datos.copiaExcel) || ''; }
  function copiarExcel(ruta) {
    const destino = copiaExcel();
    if (!destino) return;
    fsp.mkdir(destino, { recursive: true })
      .then(() => fsp.copyFile(ruta, path.join(destino, NOMBRE_EXCEL)))
      .catch(() => { excel.error = 'No se ha podido copiar el Excel a ' + destino + '. ¿Está conectada esa carpeta?'; });
  }


  // ----- Documentos que llegan por Proton Drive (los manda el móvil con «Enviar a Proton Drive») -----
  // El móvil comparte un PDF con los datos dentro («Asunto»: DocuBox:<datos>). Aquí se leen, se guardan
  // cifrados en su proyecto y se borra el PDF de la carpeta de Proton Drive (ya está en DocuBox).
  const MAX_ENTRADA = 60 * 1024 * 1024;
  // Dónde se buscan los PDF que llegan del móvil. Si eliges una carpeta, solo esa.
  // Si no, la raíz de cada Proton Drive de este ordenador y su carpeta «DocuBox» (se crea si no existe),
  // con las carpetas que haya dentro de ella. Solo se recogen los PDF hechos con la app del móvil.
  // (Es independiente de dónde se guarda la copia del Excel.)
  function carpetaEntrada() { return (vault.datos && vault.datos.carpetaEntrada) || ''; }
  async function conSubcarpetas(dir, nivel = 0) {
    if (nivel >= 3) return [dir];
    let dentro = [];
    try { dentro = (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith('.')); } catch { /* sin permiso: se avisa al leerla */ }
    const salida = [dir];
    for (const e of dentro) salida.push(...await conSubcarpetas(path.join(dir, e.name), nivel + 1));
    return salida;
  }
  async function carpetasDeEntrada(nubes) {
    const lista = [];
    if (carpetaEntrada()) lista.push(...(path.basename(carpetaEntrada()) === 'DocuBox' ? await conSubcarpetas(carpetaEntrada()) : [carpetaEntrada()]));
    else {
      for (const n of nubes || await carpetasNube(opciones.casa)) {
        if (!n.nombre.startsWith('Proton')) continue;
        const docubox = path.join(n.ruta, 'DocuBox');
        try { await fsp.mkdir(docubox, { recursive: true }); } catch { /* sin permiso: solo la raíz */ }
        lista.push(n.ruta, ...await conSubcarpetas(docubox));
      }
    }
    const vistas = new Set(), salida = [];
    for (const d of lista) {
      if (vistas.has(d)) continue;
      vistas.add(d);
      try { if ((await fsp.stat(d)).isDirectory()) salida.push(d); } catch { /* no está */ }
    }
    return salida;
  }
  function rutaDesdeMovil(ruta, nombres) {
    const op = Catalogo.OPCIONES[ruta && ruta.opcion];
    if (!op || !Catalogo.admitePropios(ruta.opcion)) return null;
    const p = principal();
    if (!Array.isArray(p.arboles[ruta.opcion])) p.arboles[ruta.opcion] = [];
    let lista = p.arboles[ruta.opcion], cambio = false;
    const partes = [];
    let segs = nombres.slice(0, 8);
    if (!op.libre) {
      const entrar = (id) => {
        let g = lista.find((x) => x.id === id);
        if (!g) { g = { id, fijo: true, hijos: [] }; lista.push(g); cambio = true; }
        partes.push(id);
        lista = g.hijos = g.hijos || [];
        segs = segs.slice(1);
      };
      if (op.lados) { // Donativos: primero ofrecidos o recibidos
        const lado = op.lados.find((l) => segs[0] && l.id === segs[0].id);
        if (!lado) return null;
        entrar(lado.id);
      }
      // si es uno de los fijos (o se llama igual), ese; si no, uno creado por el usuario
      const s0 = segs[0] || {}, fijo = op.apartados.find((a) => a.id === s0.id || a.nombre.toLowerCase() === String(s0.nombre || '').trim().toLowerCase());
      if (fijo && !fijo.abierto) return { opcion: ruta.opcion, partes: [...partes, fijo.id] };
      // Billeteras cripto, Proyectos…: lo creado en el móvil va dentro de su apartado fijo
      if (fijo) entrar(fijo.id);
      else if (!op.ampliable) return null;
    }
    for (const [i, seg] of segs.entries()) {
      const nombre = String((seg && seg.nombre) || '').trim().slice(0, 60);
      if (!nombre) return null;
      let n = lista.find((x) => x.id === seg.id) || lista.find((x) => x.nombre.toLowerCase() === nombre.toLowerCase());
      if (!n) {
        if (seg.fijo || i >= 6) return null; // Ingresos/Gastos… existen siempre
        n = { id: nuevoId(), nombre, hijos: [] };
        const campos = Catalogo.camposDeBloque(ruta.opcion, p, partes);
        if (campos) { const c = campos.find((x) => x.nombre); n.datos = c ? { [c.clave]: nombre } : {}; }
        if (i === 0 && op.libre && op.tipos) n.tipo = op.tipos.some((t) => t.id === seg.tipo) ? seg.tipo : op.tipos[0].id;
        if (i === 0 && op.libre && op.ladosPrimerNivel) n.hijos = op.ladosPrimerNivel.map((l) => ({ id: l.id, nombre: l.nombre, fijo: true, hijos: [] }));
        lista.push(n); cambio = true;
      }
      partes.push(n.id);
      lista = n.hijos = n.hijos || [];
    }
    if (cambio) vault.guardar();
    return { opcion: ruta.opcion, partes };
  }

  function datosDelPdf(bytes) {
    const m = /\/Subject\s*\(DocuBox:([A-Za-z0-9_-]+)\)/g;
    const texto = Buffer.from(bytes).toString('latin1');
    let ultimo = null, x;
    while ((x = m.exec(texto))) ultimo = x[1];
    if (!ultimo) return null;
    try { return JSON.parse(Buffer.from(ultimo, 'base64url').toString('utf8')); } catch { return null; }
  }
  // Una sola búsqueda a la vez: si ya hay una en marcha, se espera a que acabe y se busca otra vez
  // (así «Buscar ahora» nunca devuelve 0 solo porque coincidió con la búsqueda automática).
  let enMarcha = null;
  async function importarDeProton() {
    while (enMarcha) { try { await enMarcha; } catch { /* sigue */ } }
    enMarcha = importarAhora();
    try { return await enMarcha; } finally { enMarcha = null; }
  }
  // Lo que se enseña en la pantalla: dónde mira, cuándo miró, qué trajo y si algo falla.
  const estadoProton = { carpetas: [], revisado: 0, importados: 0, ultimoImportado: 0, error: '' };
  const PERMISO_PROTON = 'macOS no deja a DocuBox ver Proton Drive. Abre System Settings → Privacy & Security → Files and Folders (o Full Disk Access), busca DocuBox y activa el permiso. Después cierra y abre DocuBox.';
  async function importarAhora() {
    if (!vault.datos) return 0;
    let importados = 0;
    const errores = [];
    try {
      const ficheros = [];
      const nubes = carpetaEntrada() ? [] : await carpetasNube(opciones.casa);
      const carpetas = await carpetasDeEntrada(nubes);
      estadoProton.carpetas = carpetas;
      if (carpetaEntrada() && !carpetas.length) errores.push('La carpeta elegida para lo que llega del móvil no existe: ' + carpetaEntrada());
      else if (!carpetaEntrada() && !nubes.some((n) => n.nombre.startsWith('Proton'))) errores.push('No encuentro Proton Drive en este ordenador. ¿Tienes instalada y abierta la app Proton Drive?');
      for (const dir of carpetas) {
        let nombres;
        try { nombres = await fsp.readdir(dir); }
        catch (e) { errores.push(e.code === 'EPERM' || e.code === 'EACCES' ? PERMISO_PROTON : 'No se puede leer ' + dir + ' (' + e.code + ')'); continue; }
        for (const f of nombres) {
          const r = path.join(dir, f);
          let st; try { st = await fsp.stat(r); } catch { continue; }
          if (st.isFile() && st.size <= MAX_ENTRADA && (/\.pdf$/i.test(f) || f.startsWith('DocuBox-adj-'))) ficheros.push(r);
        }
      }
      // Primero los documentos principales; luego sus otros documentos.
      for (const r of ficheros.filter((x) => /\.pdf$/i.test(x) && !path.basename(x).startsWith('DocuBox-adj-'))) {
        let bytes;
        try { bytes = await fsp.readFile(r); }
        catch (e) { errores.push(e.code === 'EPERM' || e.code === 'EACCES' ? PERMISO_PROTON : 'No se puede leer «' + path.basename(r) + '» (' + e.code + '). Puede que Proton Drive aún lo esté descargando.'); continue; }
        if (!Formato.esPdf(bytes)) continue;
        const meta = datosDelPdf(bytes);
        if (!meta || meta.v !== 1 || !/^[a-f0-9]{24,40}$/.test(String(meta.id))) continue; // no es de DocuBox
        if (!rutaDe(meta.id)) {
          // Empresas, inversiones o apartados creados en el móvil: se crean aquí (o se usan los que ya
          // hay con el mismo nombre) y el documento va dentro.
          if (meta.ruta && Array.isArray(meta.rutaNombres)) meta.ruta = rutaDesdeMovil(meta.ruta, meta.rutaNombres) || meta.ruta;
          // Opciones de lista que se añadieron en el móvil sin conexión («➕ Nueva opción»)
          if (Array.isArray(meta.nuevas) && meta.campos) {
            let cambio = false;
            for (const n of meta.nuevas.slice(0, 50)) {
              const l = n && listaPorId(String(n.lista || ''));
              const nombre = String((n && n.nombre) || '').trim().slice(0, 60);
              if (!l || !nombre) continue;
              let op = l.opciones.find((o) => o.nombre.toLowerCase() === nombre.toLowerCase());
              if (!op) { op = { id: nuevoId(), nombre }; l.opciones.push(op); cambio = true; }
              for (const k of Object.keys(meta.campos)) if (meta.campos[k] === n.id) meta.campos[k] = op.id;
            }
            if (cambio) vault.guardar();
          }
          const datos = limpiarDatos({ ...meta, mime: 'application/pdf', nombreAutomatico: undefined }, 'movil', organizacion());
          datos.proyecto = proyectoDe(datos.proyecto).id;
          guardarCaja(Formato.crearCaja(datos, new Uint8Array(bytes), vault.clavePublica), datos.proyecto, Formato.carpetaDe(datos.fecha), meta.id);
          importados++;
        }
        try { await fsp.unlink(r); } catch { /* si no se puede borrar, la próxima vez ya estará y solo se borra */ }
      }
      for (const r of ficheros.filter((x) => path.basename(x).startsWith('DocuBox-adj-'))) {
        const m = /^DocuBox-adj-([a-f0-9]{24,40})-\d+-(.+)$/.exec(path.basename(r));
        const ruta = m && rutaDe(m[1]);
        if (!ruta) continue; // el principal todavía no ha llegado: se reintenta
        let bytes;
        try { bytes = await fsp.readFile(r); } catch { continue; }
        const mime = /\.pdf$/i.test(m[2]) ? 'application/pdf' : /\.png$/i.test(m[2]) ? 'image/png' : /\.(jpe?g)$/i.test(m[2]) ? 'image/jpeg' : 'application/octet-stream';
        guardarAdjunto(ruta, crypto.randomBytes(12).toString('hex'), Formato.crearCaja({ nombre: m[2].slice(0, 120), mime: MIME_PERMITIDOS.includes(mime) ? mime : 'application/octet-stream', origen: 'movil', anadido: new Date().toISOString() }, new Uint8Array(bytes), vault.clavePublica));
        try { await fsp.unlink(r); } catch { /* ya se ha guardado */ }
        importados++;
      }
    } catch (e) {
      console.error('Importar de Proton Drive:', e.message);
      errores.push('Error al importar: ' + e.message);
    } finally { /* fin de la búsqueda */ }
    estadoProton.revisado = Date.now();
    estadoProton.error = [...new Set(errores)].join(' ');
    if (importados) { estadoProton.importados += importados; estadoProton.ultimoImportado = Date.now(); }
    return importados;
  }
  // Mientras DocuBox está abierto y desbloqueado, mira Proton Drive cada 10 segundos.
  const recoger = () => importarDeProton().then((n) => { if (n) marcarCambio(); }).catch(() => { /* sigue */ });
  const vigilante = setInterval(recoger, 10000);
  if (vigilante.unref) vigilante.unref();

  const rutaDe = (id) => {
    if (!/^[a-f0-9]{16,40}$/.test(id)) return null;
    for (const r of listarArchivos()) if (path.basename(r, '.caja') === id) return r;
    return null;
  };

  function listarArchivos() {
    return listarConProyecto().map((a) => a.ruta);
  }

  function listarConProyecto() {
    const salida = [];
    if (!vault.creada) return salida;
    for (const p of organizacion().proyectos) {
      const dirProyecto = path.join(carpeta, p.carpeta);
      if (!fs.existsSync(dirProyecto)) continue;
      for (const anio of fs.readdirSync(dirProyecto)) {
        if (!/^\d{4}$/.test(anio)) continue;
        for (const tri of fs.readdirSync(path.join(dirProyecto, anio))) {
          if (!/^T[1-4]$/.test(tri)) continue;
          for (const f of fs.readdirSync(path.join(dirProyecto, anio, tri))) {
            if (f.endsWith('.caja')) salida.push({ ruta: path.join(dirProyecto, anio, tri, f), proyecto: p.id, anio, trimestre: tri });
          }
        }
      }
    }
    return salida;
  }

  /** No se borra nada: el documento (y sus otros documentos) van a la carpeta "Papelera". */
  function aPapelera(r) {
    const papelera = path.join(carpeta, 'Papelera');
    fs.mkdirSync(papelera, { recursive: true });
    fs.renameSync(r, path.join(papelera, path.basename(r)));
    moverAdjuntos(r, path.join(papelera, path.basename(r)));
    cacheDatos.delete(r);
    marcarCambio();
  }

  function guardarCaja(bytes, proyectoId, carpetaRel, id) {
    const dir = path.join(carpeta, proyectoDe(proyectoId).carpeta, ...carpetaRel.split('/'));
    fs.mkdirSync(dir, { recursive: true });
    const destino = path.join(dir, id + '.caja');
    if (fs.existsSync(destino)) return destino; // ya estaba (el móvil reintentó)
    const tmp = destino + '.tmp';
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, destino);
    marcarCambio();
    return destino;
  }

  // Otros documentos de un mismo gasto (contrato, datos del proveedor…): van en la
  // carpeta "<id>.adjuntos", junto al documento principal, cada uno con su candado.
  const dirAdjuntos = (ruta) => ruta.replace(/\.caja$/, '.adjuntos');
  function adjuntosDe(ruta) {
    const dir = dirAdjuntos(ruta);
    if (!fs.existsSync(dir)) return [];
    const salida = [];
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.caja')) continue;
      const r = path.join(dir, f), st = fs.statSync(r);
      let entrada = cacheDatos.get(r);
      if (!entrada || entrada.mtime !== st.mtimeMs) {
        let datos;
        try { datos = Formato.leerDatos(new Uint8Array(fs.readFileSync(r)), vault.claveSecreta); }
        catch { datos = { nombre: 'Documento dañado', danado: true }; }
        entrada = { mtime: st.mtimeMs, datos };
        cacheDatos.set(r, entrada);
      }
      const d = entrada.datos;
      salida.push({ id: path.basename(f, '.caja'), nombre: d.nombre, mime: d.mime, anadido: d.anadido, origen: d.origen, danado: d.danado });
    }
    return salida.sort((a, b) => (a.anadido || '').localeCompare(b.anadido || ''));
  }
  function moverAdjuntos(desde, hasta) {
    if (desde === hasta || !fs.existsSync(dirAdjuntos(desde))) return;
    fs.renameSync(dirAdjuntos(desde), dirAdjuntos(hasta));
  }
  function guardarAdjunto(rutaDoc, id, bytes) {
    const dir = dirAdjuntos(rutaDoc);
    fs.mkdirSync(dir, { recursive: true });
    const destino = path.join(dir, id + '.caja');
    if (fs.existsSync(destino)) return; // ya estaba (el móvil reintentó)
    fs.writeFileSync(destino + '.tmp', bytes);
    fs.renameSync(destino + '.tmp', destino);
    marcarCambio();
  }

  /** Contenido sin cifrar de un documento (o de uno de sus otros documentos). */
  function leerDocumento(ruta) {
    const caja = new Uint8Array(fs.readFileSync(ruta));
    return { datos: Formato.leerDatos(caja, vault.claveSecreta), contenido: Formato.leerContenido(caja, vault.claveSecreta) };
  }
  const EXTENSIONES = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic' };
  const sinBarras = (t) => String(t || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();

  /**
   * Copia sin cifrar, pensada para que la entienda un gestor o un auditor: PERSONAL y EMPRESARIAL, dentro
   * una carpeta por opción y, en ella, los documentos juntos. Cada gestión tiene un número, que es el mismo
   * en el Excel («0 ÍNDICE») y al principio del nombre de todos sus documentos.
   */
  async function exportarSinCifrar(destino, { areas, periodo } = {}) {
    const enPeriodo = (d) => !periodo || periodo === d.anio || periodo === d.anio + '-' + d.trimestre;
    const p = principal();
    const todos = documentos().filter(enPeriodo);
    // en el mismo orden que la app y, dentro de cada apartado, por fecha
    const elegidos = todos.filter((d) => !d.danado)
      .filter((d) => !Array.isArray(areas) || !areas.length || (d.ruta ? areas.includes(Catalogo.areaDe(d.ruta.opcion).id) : areas.includes('sin')))
      .map((d) => ({ d, k: ordenRuta(d, p) }))
      .sort((a, b) => a.k.localeCompare(b.k) || (a.d.fecha || '').localeCompare(b.d.fecha || '') || (a.d.anadido || '').localeCompare(b.d.anadido || ''))
      .map((x) => x.d);
    const ahora = new Date(), hoy = [ahora.getFullYear(), String(ahora.getMonth() + 1).padStart(2, '0'), String(ahora.getDate()).padStart(2, '0')].join('-');
    let salida = path.join(destino, 'DocuBox exportado ' + hoy), n = 2;
    while (fs.existsSync(salida)) salida = path.join(destino, 'DocuBox exportado ' + hoy + ' (' + n++ + ')');
    fs.mkdirSync(salida, { recursive: true });
    const usados = new Set();
    const libre = (rel) => { // sin repetir nombres
      const ext = path.extname(rel), base = rel.slice(0, rel.length - ext.length);
      let r = rel, i = 2;
      while (usados.has(r.toLowerCase())) r = base + ' (' + i++ + ')' + ext;
      usados.add(r.toLowerCase());
      return r;
    };
    const trozo = (t, max) => sinBarras(t).slice(0, max).replace(/[. ]+$/, ''); // Windows no admite un punto al final
    const sinExt = (t) => String(t || '').replace(/\.(pdf|jpe?g|png|webp|heic)$/i, '');
    const extension = (x) => EXTENSIONES[x.mime] || path.extname(x.nombre || '') || '';
    const cifras = Math.max(3, String(elegidos.length).length);
    const aUrl = (rel) => rel.split(path.sep).map(encodeURIComponent).join('/');
    const info = new Map(); // id -> { num, archivo, otros: [{ nombre, archivo }] }
    const pendientes = [];
    let archivos = 0;
    elegidos.forEach((d, i) => {
      const num = String(i + 1).padStart(cifras, '0');
      const r = rutaDe(d.id);
      const nombres = Catalogo.nombres(p, d.ruta);
      const donde = d.ruta ? [Catalogo.areaDe(d.ruta.opcion).nombre, ...nombres].join(' › ') : 'Sin clasificar';
      const carpetaRel = d.ruta ? path.join(Catalogo.areaDe(d.ruta.opcion).nombre.toUpperCase(), trozo(nombres[0], 60)) : 'Sin clasificar';
      const c = d.campos || {};
      const queEs = trozo(sinExt(c.titulo || c.proveedor || c.concepto || d.nombre).replace(/\s*\d{1,2}\/\d{1,2}\/\d{4}$/, ''), 60) || Formato.TIPOS[d.tipo] || 'Documento';
      const base = [num, ...nombres.slice(1).map((x) => trozo(x, 40)), d.fecha, queEs].filter(Boolean).join(' - ');
      const uno = { num, archivo: '', otros: [] };
      info.set(d.id, uno);
      const falta = (que) => pendientes.push({ num, donde, documento: queEs, que });
      const escribir = (rutaCaja, nombre) => {
        const x = leerDocumento(rutaCaja);
        const rel = libre(path.join(carpetaRel, nombre + extension(x.datos)));
        fs.mkdirSync(path.join(salida, carpetaRel), { recursive: true });
        fs.writeFileSync(path.join(salida, rel), x.contenido);
        archivos += 1;
        return rel;
      };
      let contenido = true;
      try { if (!r) throw new Error('no está'); leerDocumento(r); } catch { contenido = false; }
      if (contenido) uno.archivo = escribir(r, base); else falta('El documento no se ha podido abrir y no está en esta copia.');
      for (const a of d.adjuntos || []) {
        const nombre = trozo(sinExt(a.nombre), 60) || 'Otro documento';
        const caja = r && path.join(dirAdjuntos(r), a.id + '.caja');
        let bien = !a.danado;
        try { if (bien) leerDocumento(caja); } catch { bien = false; }
        if (bien) uno.otros.push({ nombre, archivo: escribir(caja, num + ' - ' + nombre) });
        else falta('«' + nombre + '» no se ha podido abrir y no está en esta copia.');
      }
      for (const obligatorio of Catalogo.requeridos(d.ruta && d.ruta.opcion)) {
        if (!(d.adjuntos || []).some((a) => !a.danado && sinExt(a.nombre) === obligatorio)) falta('Falta ' + obligatorio + '.');
      }
    });
    // de estos no se sabe ni dónde iban: se avisa siempre
    for (const d of todos.filter((x) => x.danado)) pendientes.push({ num: '', donde: 'No se sabe', documento: d.archivo, que: 'Archivo dañado: no se ha podido abrir y no está en esta copia.' });
    const partes = Catalogo.AREAS.map((a) => [a.id, a.nombre]).concat([['sin', 'Sin clasificar']]).filter(([id]) => !Array.isArray(areas) || !areas.length || areas.includes(id)).map((x) => x[1]);
    await crearExcel(elegidos, salida, orgExcel(), (d) => aUrl(info.get(d.id).archivo), { exportado: { info, pendientes, archivos, aUrl, partes, periodo: periodo || '' } });
    return { carpeta: salida, documentos: elegidos.length, archivos, pendientes: pendientes.length };
  }

  function documentos() {
    const lista = [];
    for (const { ruta, proyecto, anio, trimestre } of listarConProyecto()) {
      const st = fs.statSync(ruta);
      let entrada = cacheDatos.get(ruta);
      if (!entrada || entrada.mtime !== st.mtimeMs) {
        let datos;
        try { datos = Formato.leerDatos(new Uint8Array(fs.readFileSync(ruta)), vault.claveSecreta); }
        catch { datos = { nombre: 'Documento dañado', tipo: 'otro', fecha: '', danado: true }; }
        if (datos.campos) datos.campos = Campos.limpiar(datos.campos, Campos.deOpcion(organizacion(), datos.ruta && datos.ruta.opcion, datos.tipo)); // lo que llega del móvil, siempre limpio
        entrada = { mtime: st.mtimeMs, datos };
        cacheDatos.set(ruta, entrada);
      }
      lista.push({ ...entrada.datos, id: path.basename(ruta, '.caja'), anio, trimestre, proyecto: principal().id, archivo: path.relative(carpeta, ruta).split(path.sep).join('/'), tamano: st.size, adjuntos: adjuntosDe(ruta) });
    }
    lista.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || (b.anadido || '').localeCompare(a.anadido || ''));
    for (const d of lista) if (leyendo.has(d.id)) d.leyendo = true;
    // Si un documento llega a una opción que el proyecto aún no tenía abierta, se abre.
    // Si su apartado ya no existe, sale en «Sin clasificar».
    let abiertaNueva = false;
    for (const d of lista) {
      const p = principal();
      if (!d.ruta || !p) continue;
      if (!Catalogo.rutaValida(p, d.ruta)) { d.ruta = undefined; continue; }
      d.tipo = Catalogo.encajar(p, d.ruta, d.tipo).tipo; // en las opciones de documentación, todo es Documentación
      if (!p.abiertas.includes(d.ruta.opcion)) { p.abiertas.push(d.ruta.opcion); abiertaNueva = true; }
    }
    if (abiertaNueva) vault.guardar();
    return lista;
  }

  /** Cambia los datos de un documento; si cambia de trimestre, lo mueve de carpeta. */
  function guardarDatos(ruta, cambios) {
    const caja = new Uint8Array(fs.readFileSync(ruta));
    const antes = Formato.leerDatos(caja, vault.claveSecreta);
    // Lo escrito en casillas que no están en este formulario (p. ej. Categoría, o los importes
    // si pasa a ser Documentación) no se borra: vuelve a verse si vuelve la casilla.
    if (cambios.campos && antes.campos) {
      for (const [k, v] of Object.entries(antes.campos)) if (!(k in cambios.campos)) cambios.campos[k] = v;
    }
    const datos = { ...antes, ...cambios };
    const nueva = Formato.cambiarDatos(caja, datos, vault.clavePublica);
    const proyectoActual = listarConProyecto().find((a) => a.ruta === ruta);
    if (!cambios.proyecto && proyectoActual) datos.proyecto = proyectoActual.proyecto;
    datos.proyecto = proyectoDe(datos.proyecto).id;
    const destinoDir = dirDe(datos.proyecto, datos.fecha);
    fs.mkdirSync(destinoDir, { recursive: true });
    const destino = path.join(destinoDir, path.basename(ruta));
    fs.writeFileSync(destino + '.tmp', nueva);
    fs.renameSync(destino + '.tmp', destino);
    if (destino !== ruta) { fs.unlinkSync(ruta); moverAdjuntos(ruta, destino); }
    cacheDatos.delete(ruta); cacheDatos.delete(destino);
    marcarCambio();
    return datos;
  }

  // ------------------------------ Ajustes e IA ------------------------------
  function ajustes() {
    return (vault.datos && vault.datos.ajustes) || { modo: null, ia: null, nifPropio: '' };
  }

  function guardarAjustes(nuevos) {
    vault.datos.ajustes = nuevos;
    vault.guardar();
  }

  // ------------------------- Proyectos y métodos de pago -------------------------
  function organizacion() {
    if (!vault.datos) return { proyectos: [], pagos: [], categorias: [], listas: [], campos: Campos.camposIniciales() };
    let cambio = false;
    if (!vault.datos.organizacion) {
      vault.datos.organizacion = { proyectos: [{ id: 'general', nombre: 'General', carpeta: 'General' }], pagos: PAGOS_INICIALES.map((p) => ({ ...p })) };
      cambio = true;
    }
    const o = vault.datos.organizacion;
    if (!o.categorias) { o.categorias = Campos.CATEGORIAS_INICIALES.map((nombre) => ({ id: nombreCarpeta(nombre).toLowerCase(), nombre })); cambio = true; }
    // Listas propias del usuario (además de «pagos» y «categorias», que ya existían).
    if (!o.listas) { o.listas = []; cambio = true; }
    // Casillas del formulario (las mismas en el ordenador y en el móvil).
    if (!o.campos) { o.campos = Campos.camposIniciales(); cambio = true; }
    if (!o.camposPorOpcion || typeof o.camposPorOpcion !== 'object') { o.camposPorOpcion = {}; cambio = true; } // formularios propios de cada opción
    // Presupuestos mensuales ya no usa el formulario de los gastos: si se había personalizado entonces, se quita (una vez)
    if (!o.presupuestosSinGastos) { if ((o.camposPorOpcion.presupuestos || []).every((c) => c.clave !== 'titulo')) delete o.camposPorOpcion.presupuestos; o.presupuestosSinGastos = true; cambio = true; }
    // Opciones abiertas y apartados propios de cada proyecto (Personal / Empresarial).
    for (const p of o.proyectos) {
      if (!Array.isArray(p.abiertas)) { p.abiertas = []; cambio = true; }
      if (!p.arboles || typeof p.arboles !== 'object') { p.arboles = {}; cambio = true; }
    }
    // Bloques (empresas, inversiones…): los apartados de prueba anteriores se borran una vez.
    // Los documentos que estuvieran en ellos pasan a «Sin clasificar».
    if (!o.estructuraBloques) {
      for (const p of o.proyectos) p.arboles = {};
      o.estructuraBloques = true; cambio = true;
    }
    // Formulario más sencillo: fuera Categoría y Descripción (lo escrito se queda en los documentos).
    if (!o.camposSimplificados) {
      o.campos = o.campos.filter((c) => !Campos.QUITADAS.includes(c.clave));
      o.camposSimplificados = true; cambio = true;
    }
    // Sin proyectos: lo abierto y los apartados de los demás pasan al primero.
    if (!o.sinProyectos) {
      const [uno, ...resto] = o.proyectos;
      for (const p of resto) {
        for (const a of p.abiertas) if (!uno.abiertas.includes(a)) uno.abiertas.push(a);
        for (const k of Object.keys(p.arboles)) if (Array.isArray(p.arboles[k])) uno.arboles[k] = (uno.arboles[k] || []).concat(p.arboles[k]);
      }
      o.sinProyectos = true; cambio = true;
    }
    if (cambio) vault.guardar();
    return o;
  }
  const camposDe = () => organizacion().campos;

  // Todas las listas de opciones: las dos de siempre y las que cree el usuario.
  function todasLasListas() {
    const o = organizacion();
    return [
      { id: 'pagos', nombre: 'Métodos de pago', opciones: o.pagos }, // (la lista de verdad: aquí se añaden opciones)
      { id: 'categorias', nombre: 'Categorías', opciones: o.categorias },
      ...o.listas
    ];
  }
  const listaPorId = (id) => todasLasListas().find((l) => l.id === id);
  // para el móvil y el Excel: las tarjetas se enseñan con sus 4 últimos dígitos, «Visa BBVA ····1234» (como en la app)
  const listasParaEnviar = () => todasLasListas().map((l) => ({ id: l.id, nombre: l.nombre, opciones: l.opciones.map(({ id, nombre, ultimos4 }) => ({ id, nombre: l.id === 'pagos' && ultimos4 ? nombre + ' ····' + ultimos4 : nombre })) }));
  const nuevoId = () => crypto.randomBytes(5).toString('hex');
  // Ya no hay proyectos: todo cuelga de Personal / Empresarial. Por dentro queda uno solo
  // (el primero), que guarda las opciones abiertas y los apartados propios.
  function principal() { return organizacion().proyectos[0]; }
  // Para el Excel: una sola hoja, «Documentos».
  function orgExcel() { const o = organizacion(); return { ...o, proyectos: [{ ...principal(), nombre: 'Documentos' }] }; }
  function proyectoDe() { return principal(); }
  function carpetaLibre(nombre, excepto) {
    const base = nombreCarpeta(nombre);
    const usadas = new Set(organizacion().proyectos.filter((p) => p !== excepto).map((p) => p.carpeta.toLowerCase()));
    usadas.add('papelera');
    let c = base, n = 2;
    while (usadas.has(c.toLowerCase())) c = `${base} (${n++})`;
    return c;
  }
  function dirDe(proyectoId, fecha) {
    return path.join(carpeta, proyectoDe(proyectoId).carpeta, ...Formato.carpetaDe(fecha).split('/'));
  }

  // Versión anterior: los documentos estaban en AÑO/TRIMESTRE. Se pasan al primer proyecto.
  function migrar() {
    if (!vault.creada) return;
    const primero = organizacion().proyectos[0];
    for (const anio of fs.readdirSync(carpeta)) {
      if (!/^\d{4}$/.test(anio) || !fs.statSync(path.join(carpeta, anio)).isDirectory()) continue;
      for (const tri of fs.readdirSync(path.join(carpeta, anio))) {
        const origen = path.join(carpeta, anio, tri);
        const destino = path.join(carpeta, primero.carpeta, anio, tri);
        fs.mkdirSync(destino, { recursive: true });
        for (const f of fs.readdirSync(origen)) fs.renameSync(path.join(origen, f), path.join(destino, f));
        fs.rmdirSync(origen);
      }
      fs.rmdirSync(path.join(carpeta, anio));
    }
  }
  migrar();

  function configIA() {
    const a = ajustes();
    if (!a.ia || !a.ia.proveedor) return null;
    let clave = '';
    if (a.ia.claveSellada) {
      clave = Buffer.from(Formato.leerContenido(new Uint8Array(Buffer.from(a.ia.claveSellada, 'base64')), vault.claveSecreta)).toString('utf8');
    }
    return { proveedor: a.ia.proveedor, modelo: a.ia.modelo, clave, nifPropio: a.nifPropio, categorias: organizacion().categorias.map((c) => c.nombre) };
  }

  const leyendo = new Set();
  let colaIA = Promise.resolve();
  let iaLocal = { progreso: null, error: null };

  async function leerConIA(ruta) {
    const id = path.basename(ruta, '.caja');
    const config = configIA();
    if (!config) throw Object.assign(new Error('No hay ninguna IA elegida. Ve a Ajustes.'), { paraUsuario: true });
    leyendo.add(id); ultimoCambio = Date.now();
    try {
      const caja = new Uint8Array(fs.readFileSync(ruta));
      const datos = Formato.leerDatos(caja, vault.claveSecreta);
      let leido, error = null;
      try {
        leido = await IA.leerDocumento(config, { bytes: Formato.leerContenido(caja, vault.claveSecreta), mime: datos.mime });
      } catch (e) {
        if (!e.paraUsuario) console.error(e);
        error = e.paraUsuario ? e.message : 'No se ha podido leer el documento';
      }
      const rutaActual = rutaDe(id);
      if (!rutaActual || !vault.abierta) return null;
      const ia = { estado: error ? 'error' : 'leido', mensaje: error || undefined, quien: config.proveedor, cuando: new Date().toISOString() };
      if (error) return guardarDatos(rutaActual, { ia, revisado: false });
      // Se rellena solo lo que está vacío (lo que el usuario escribió en el móvil se respeta).
      const anteriores = Campos.limpiar(datos.campos, camposDe());
      const leidos = Campos.limpiar({ ...leido, pago: elegirPago(leido.pagoTipo, leido.ultimos4), categoria: elegirCategoria(leido.categoria) }, camposDe());
      const campos = {};
      for (const c of camposDe()) campos[c.clave] = Campos.vacio(c, anteriores[c.clave]) ? leidos[c.clave] : anteriores[c.clave];
      Campos.completar(campos);
      // Lo que sigue vacío: la app lo marcará en rojo para rellenarlo a mano.
      ia.faltan = camposDe().filter((c) => c.obligatoria && Campos.vacio(c, campos[c.clave])).map((c) => c.clave);
      if (datos.fechaPorIA && !leido.fecha) ia.faltan.unshift('fecha');
      const cambios = { ia, revisado: false, campos };
      if (datos.tipoPorIA && leido.tipo) { cambios.tipo = leido.tipo; cambios.tipoPorIA = false; }
      if (datos.fechaPorIA && leido.fecha) { cambios.fecha = leido.fecha; cambios.fechaPorIA = false; }
      if ((campos.proveedor || campos.concepto) && datos.nombre === datos.nombreAutomatico) cambios.nombre = campos.proveedor || campos.concepto;
      return guardarDatos(rutaActual, cambios);
    } finally {
      leyendo.delete(id); ultimoCambio = Date.now();
    }
  }

  /** Del tipo de pago leído (tarjeta, efectivo…) a uno de los métodos del usuario. */
  function elegirPago(tipo, ultimos4) {
    const pagos = organizacion().pagos;
    if (ultimos4) {
      const tarjeta = pagos.find((p) => p.tipo === 'tarjeta' && p.ultimos4 && p.ultimos4 === String(ultimos4));
      if (tarjeta) return tarjeta.id;
    }
    const delTipo = pagos.filter((p) => p.tipo === tipo);
    return delTipo.length === 1 ? delTipo[0].id : ''; // si hay varias tarjetas y no se sabe cuál, que elija el usuario
  }

  function elegirCategoria(nombre) {
    const n = String(nombre || '').trim().toLowerCase();
    const c = n && organizacion().categorias.find((x) => x.nombre.toLowerCase() === n);
    return c ? c.id : '';
  }

  // Con lectura automática, lee solo los documentos nuevos (uno detrás de otro).
  function programarIA() {
    if (!vault.abierta || ajustes().modo !== 'ia' || !configIA()) return;
    for (const d of documentos()) {
      const completo = d.campos && camposDe().every((c) => !c.obligatoria || !Campos.vacio(c, d.campos[c.clave]));
      if (d.danado || completo || d.ia || d.revisado || d.tipo === Catalogo.TIPO_DOC || leyendo.has(d.id)) continue;
      leyendo.add(d.id);
      colaIA = colaIA.then(() => {
        leyendo.delete(d.id);
        const r = rutaDe(d.id);
        return r && vault.abierta ? leerConIA(r) : null;
      }).catch((e) => console.error(e));
    }
  }

  // -------------------------- Panel (solo este ordenador) --------------------------
  async function panel(req, res) {
    const url = new URL(req.url, 'http://x');
    const ruta = url.pathname;
    if (req.method === 'GET' && (ruta === '/' || ruta === '/app')) return responder(res, 302, {}, { Location: '/app/' });
    if (req.method === 'GET' && ruta.startsWith('/app/')) return servirEstatico(res, path.join(PUBLICO, 'app'), ruta.slice(5));
    if (req.method === 'GET' && ruta.startsWith('/shared/')) return servirEstatico(res, path.join(PUBLICO, 'shared'), ruta.slice(8));
    if (!ruta.startsWith('/api/')) return responder(res, 404, { error: 'No existe' });

    // Ver un documento: se permite la llave en la dirección para abrirlo en una ventana.
    const llave = req.headers['x-caja-llave'] || (req.method === 'GET' ? url.searchParams.get('llave') : null);
    if (!llave || llave.length !== llavePanel.length ||
        !crypto.timingSafeEqual(Buffer.from(llave), Buffer.from(llavePanel))) {
      return responder(res, 403, { error: 'Sin permiso' });
    }

    if (req.method === 'GET' && ruta === '/api/estado') {
      return responder(res, 200, {
        creada: vault.creada, abierta: vault.abierta, carpeta,
        moviles: vault.creada ? vault.datos.moviles.map(({ id, nombre, desde }) => ({ id, nombre, desde })) : [],
        ultimoCambio,
        ver: (() => { const v = verPedido; verPedido = null; return v || undefined; })(),
        excel: { ...excel, puedeAbrir: !!opciones.abrirArchivo, copia: vault.creada ? copiaExcel() : '', puedeElegir: !!opciones.elegirCarpeta },
        ajustes: vault.creada ? {
          modo: ajustes().modo,
          nifPropio: ajustes().nifPropio || '',
          proveedor: ajustes().ia ? ajustes().ia.proveedor : null,
          modelo: ajustes().ia ? ajustes().ia.modelo : null,
          tieneClave: !!(ajustes().ia && ajustes().ia.claveSellada)
        } : null,
        iaLocal,
        proveedores: IA.PROVEEDORES,
        organizacion: vault.abierta ? organizacion() : null,
        proton: { ...estadoProton, elegida: vault.datos ? carpetaEntrada() : '' }
      });
    }
    if (req.method === 'POST' && ruta === '/api/crear') {
      const { contrasena } = await leerJSON(req);
      const rescate = vault.crear(contrasena);
      organizacion();
      programarExcel(0);
      return responder(res, 200, { rescate });
    }
    if (req.method === 'POST' && ruta === '/api/abrir') {
      const { contrasena } = await leerJSON(req);
      const ok = vault.abrir(contrasena);
      if (ok) { programarExcel(0); setImmediate(programarIA); setTimeout(recoger, 500); }
      return ok ? responder(res, 200, { ok: true })
        : responder(res, 401, { error: 'La contraseña no es correcta' });
    }
    if (req.method === 'POST' && ruta === '/api/rescatar') {
      const { codigo, contrasena } = await leerJSON(req);
      cacheDatos.clear();
      const ok = vault.rescatar(codigo, contrasena);
      if (ok) programarExcel(0);
      return ok ? responder(res, 200, { ok: true })
        : responder(res, 401, { error: 'El código de rescate no es correcto' });
    }

    if (!vault.abierta) return responder(res, 423, { error: 'La caja está cerrada' });

    if (req.method === 'POST' && ruta === '/api/bloquear') {
      vault.bloquear(); cacheDatos.clear(); codigoEmparejar = null;
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'GET' && ruta === '/api/documentos') {
      return responder(res, 200, { documentos: documentos(), ultimoCambio });
    }
    let m;
    if (req.method === 'GET' && (m = /^\/api\/documento\/([a-f0-9]+)$/.exec(ruta))) {
      const r = rutaDe(m[1]);
      if (!r) return responder(res, 404, { error: 'No existe' });
      const caja = new Uint8Array(fs.readFileSync(r));
      const datos = Formato.leerDatos(caja, vault.claveSecreta);
      const contenido = Formato.leerContenido(caja, vault.claveSecreta);
      const nombre = encodeURIComponent(datos.nombre || 'documento');
      return responder(res, 200, contenido, {
        'Content-Type': MIME_PERMITIDOS.includes(datos.mime) ? datos.mime : 'application/octet-stream',
        'Content-Disposition': `inline; filename*=UTF-8''${nombre}`
      });
    }
    if (req.method === 'GET' && (m = /^\/api\/documento\/([a-f0-9]+)\/adjunto\/([a-f0-9]+)$/.exec(ruta))) {
      const r = rutaDe(m[1]);
      const ra = r && path.join(dirAdjuntos(r), m[2] + '.caja');
      if (!ra || !fs.existsSync(ra)) return responder(res, 404, { error: 'No existe' });
      const caja = new Uint8Array(fs.readFileSync(ra));
      const datos = Formato.leerDatos(caja, vault.claveSecreta);
      const verAqui = MIME_PERMITIDOS.includes(datos.mime);
      return responder(res, 200, Formato.leerContenido(caja, vault.claveSecreta), {
        'Content-Type': verAqui ? datos.mime : 'application/octet-stream',
        'Content-Disposition': `${verAqui ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(datos.nombre || 'documento')}`
      });
    }
    if (req.method === 'POST' && (m = /^\/api\/documento\/([a-f0-9]+)\/adjuntos$/.exec(ruta))) {
      const r = rutaDe(m[1]);
      if (!r) return responder(res, 404, { error: 'No existe' });
      const contenido = await leerCuerpo(req);
      let d;
      try { d = JSON.parse(decodeURIComponent(req.headers['x-caja-datos'] || '{}')); }
      catch { return responder(res, 400, { error: 'Datos no válidos' }); }
      const datos = { nombre: String(d.nombre || 'Documento').slice(0, 160), mime: /^[\w.+-]+\/[\w.+-]+$/.test(d.mime || '') ? d.mime : 'application/octet-stream', origen: 'ordenador', anadido: new Date().toISOString() };
      const id = crypto.randomBytes(12).toString('hex');
      guardarAdjunto(r, id, Formato.crearCaja(datos, new Uint8Array(contenido), vault.clavePublica));
      return responder(res, 200, { id });
    }
    if (req.method === 'POST' && (m = /^\/api\/documento\/([a-f0-9]+)\/adjunto\/([a-f0-9]+)\/papelera$/.exec(ruta))) {
      const r = rutaDe(m[1]);
      const ra = r && path.join(dirAdjuntos(r), m[2] + '.caja');
      if (!ra || !fs.existsSync(ra)) return responder(res, 404, { error: 'No existe' });
      const papelera = path.join(carpeta, 'Papelera');
      fs.mkdirSync(papelera, { recursive: true });
      fs.renameSync(ra, path.join(papelera, m[1] + '-' + m[2] + '.caja'));
      marcarCambio();
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (m = /^\/api\/documento\/([a-f0-9]+)\/tipo$/.exec(ruta))) {
      const r = rutaDe(m[1]);
      if (!r) return responder(res, 404, { error: 'No existe' });
      const { tipo } = await leerJSON(req);
      if (!Formato.TIPOS[tipo]) return responder(res, 400, { error: 'Tipo no válido' });
      const doc = documentos().find((x) => x.id === m[1]);
      const sitio = Catalogo.encajar(principal(), doc && doc.ruta, tipo);
      guardarDatos(r, { tipo: sitio.tipo, ruta: sitio.ruta, tipoPorIA: false });
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (m = /^\/api\/documento\/([a-f0-9]+)\/papelera$/.exec(ruta))) {
      // No se borra nada: se mueve a la carpeta "Papelera".
      const r = rutaDe(m[1]);
      if (!r) return responder(res, 404, { error: 'No existe' });
      aPapelera(r);
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && ruta === '/api/anadir') {
      const contenido = await leerCuerpo(req);
      let datos;
      try { datos = JSON.parse(decodeURIComponent(req.headers['x-caja-datos'] || '{}')); }
      catch { return responder(res, 400, { error: 'Datos no válidos' }); }
      datos = limpiarDatos(datos, 'ordenador', organizacion());
      const id = crypto.randomBytes(12).toString('hex');
      datos.proyecto = proyectoDe(datos.proyecto).id;
      guardarCaja(Formato.crearCaja(datos, new Uint8Array(contenido), vault.clavePublica), datos.proyecto, Formato.carpetaDe(datos.fecha), id);
      // Devuelve el documento ya listo, para que la app lo enseñe al momento
      return responder(res, 200, { id, documento: documentos().find((d) => d.id === id) || null });
    }
    if (req.method === 'POST' && ruta === '/api/ajustes') {
      const b = await leerJSON(req);
      const anterior = ajustes();
      const modo = b.modo === 'ia' ? 'ia' : 'manual';
      let ia = null;
      if (modo === 'ia') {
        if (!IA.PROVEEDORES[b.proveedor]) return responder(res, 400, { error: 'Elige una IA' });
        let claveSellada = anterior.ia && anterior.ia.proveedor === b.proveedor ? anterior.ia.claveSellada : undefined;
        if (typeof b.clave === 'string' && b.clave.trim()) {
          claveSellada = Buffer.from(Formato.crearCaja({ que: 'clave' }, new TextEncoder().encode(b.clave.trim()), vault.clavePublica)).toString('base64');
        }
        if (!['local', 'rapida'].includes(b.proveedor) && !claveSellada) return responder(res, 400, { error: 'Falta la clave de acceso' });
        ia = { proveedor: b.proveedor, modelo: String(b.modelo || '').trim().slice(0, 80) || IA.PROVEEDORES[b.proveedor].modelo, claveSellada };
      }
      guardarAjustes({ modo, ia, nifPropio: String(b.nifPropio || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20) });
      ultimoCambio = Date.now();
      setImmediate(programarIA);
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && ruta === '/api/ia/probar') {
      const b = await leerJSON(req);
      if (!IA.PROVEEDORES[b.proveedor]) return responder(res, 400, { error: 'Elige una IA' });
      const guardada = configIA();
      const clave = (typeof b.clave === 'string' && b.clave.trim()) || (guardada && guardada.proveedor === b.proveedor ? guardada.clave : '');
      if (!['local', 'rapida'].includes(b.proveedor) && !clave) return responder(res, 400, { error: 'Pega primero la clave de acceso' });
      await IA.probar({ proveedor: b.proveedor, modelo: String(b.modelo || '').trim() || IA.PROVEEDORES[b.proveedor].modelo, clave });
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'GET' && ruta === '/api/ia/local') {
      return responder(res, 200, { ...(await IA.estadoLocal(url.searchParams.get('modelo') || undefined)), ...iaLocal });
    }
    if (req.method === 'POST' && ruta === '/api/ia/local/preparar') {
      const { modelo } = await leerJSON(req);
      if (iaLocal.progreso !== null && iaLocal.progreso < 100 && !iaLocal.error) return responder(res, 200, { ok: true });
      iaLocal = { progreso: 0, error: null };
      IA.prepararLocal(modelo || undefined, (p) => { iaLocal.progreso = p; })
        .then(() => { iaLocal.progreso = 100; })
        .catch((e) => { iaLocal.error = e.paraUsuario ? e.message : 'No se ha podido descargar la IA. ¿Está abierto Ollama?'; });
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (m = /^\/api\/documento\/([a-f0-9]+)\/datos$/.exec(ruta))) {
      const r = rutaDe(m[1]);
      if (!r) return responder(res, 404, { error: 'No existe' });
      const b = await leerJSON(req);
      const cambios = { tipoPorIA: false, fechaPorIA: false };
      cambios.proyecto = principal().id;
      if ('ruta' in b) {
        const proyecto = principal();
        cambios.ruta = b.ruta ? Catalogo.rutaValida(proyecto, b.ruta) || undefined : undefined;
        if (b.ruta && !cambios.ruta) return responder(res, 400, { error: 'Elige el apartado donde va el documento.' });
        if (cambios.ruta && !proyecto.abiertas.includes(cambios.ruta.opcion)) { proyecto.abiertas.push(cambios.ruta.opcion); vault.guardar(); }
      }
      if (Formato.TIPOS[b.tipo]) cambios.tipo = b.tipo;
      const antes = documentos().find((x) => x.id === m[1]) || {};
      const sitio = Catalogo.encajar(principal(), 'ruta' in cambios ? cambios.ruta : antes.ruta, cambios.tipo || antes.tipo);
      cambios.tipo = sitio.tipo; cambios.ruta = sitio.ruta;
      cambios.campos = Campos.limpiar(b.campos, Campos.deOpcion(organizacion(), sitio.ruta && sitio.ruta.opcion, sitio.tipo));
      if (/^\d{4}-\d{2}-\d{2}$/.test(b.fecha || '')) cambios.fecha = b.fecha;
      if (typeof b.nombre === 'string' && b.nombre.trim()) cambios.nombre = b.nombre.trim().slice(0, 120);
      cambios.revisado = true;
      guardarDatos(r, cambios);
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (m = /^\/api\/documento\/([a-f0-9]+)\/leer$/.exec(ruta))) {
      const r = rutaDe(m[1]);
      if (!r) return responder(res, 404, { error: 'No existe' });
      const datos = await leerConIA(r);
      if (datos && datos.ia && datos.ia.estado === 'error') return responder(res, 502, { error: datos.ia.mensaje });
      return responder(res, 200, { ok: true });
    }
    // ---- Opciones y apartados de un proyecto ----
    if (req.method === 'POST' && (m = /^\/api\/proyectos\/([a-z0-9]+)\/(abrir|apartados|apartados\/renombrar|apartados\/borrar)$/.exec(ruta))) {
      const p = organizacion().proyectos.find((x) => x.id === m[1]);
      if (!p) return responder(res, 404, { error: 'No existe ese proyecto' });
      const b = await leerJSON(req, 1024 * 1024); // puede llevar la imagen del QR de una billetera
      const op = Catalogo.OPCIONES[b.opcion];
      if (!op) return responder(res, 400, { error: 'Opción no válida' });
      if (m[2] === 'abrir') {
        const tieneApartados = op.libre || (op.apartados && op.apartados.length);
        if (!tieneApartados) return responder(res, 400, { error: 'Esta opción todavía no está disponible' });
        if (!p.abiertas.includes(b.opcion)) p.abiertas.push(b.opcion);
        vault.guardar(); marcarCambio();
        return responder(res, 200, { abiertas: p.abiertas });
      }
      if (!Catalogo.admitePropios(b.opcion)) return responder(res, 400, { error: 'En esta opción los apartados son fijos' });
      const partes = Array.isArray(b.ruta) ? b.ruta.map(String) : [];
      const vista = Catalogo.camino(Catalogo.arbol(b.opcion, p), partes);
      if (vista.length !== partes.length) return responder(res, 404, { error: 'Ese apartado ya no existe' });
      if (!Catalogo.admiteEnRaiz(b.opcion) && !partes.length) return responder(res, 400, { error: 'En esta opción los apartados son fijos' });
      const raiz = (p.arboles[b.opcion] = Array.isArray(p.arboles[b.opcion]) ? p.arboles[b.opcion] : []);
      // tipo del bloque (SL, Holding…; Inmobiliaria, Capital…)
      const tipoValido = (t) => op.tipos && op.tipos.some((x) => x.id === t);
      // los mismos nodos, pero los guardados (para poder cambiarlos); un apartado fijo con bloques
      // propios (Billeteras cripto, Proyectos…) se guarda la primera vez que se crea algo dentro
      const guardados = []; let nivel = raiz;
      for (const [i, id] of partes.entries()) {
        let n = nivel.find((x) => x.id === id);
        if (!n && i === 0 && !op.libre && (vista[0].abierto || op.lados)) { n = { id, fijo: true, hijos: [] }; nivel.push(n); }
        if (!n) return responder(res, 400, { error: 'Este apartado no se puede cambiar' });
        guardados.push(n); nivel = n.hijos = n.hijos || [];
      }
      // Casillas del bloque (cuenta, empresa, billetera): el nombre sale de la casilla «nombre»
      const padrePartes = m[2] === 'apartados' ? partes : partes.slice(0, -1);
      const campos = Catalogo.camposDeBloque(b.opcion, p, padrePartes);
      const datosNuevos = (antes) => {
        if (!campos) return undefined;
        const d = { ...(antes || {}) }, entrada = b.datos && typeof b.datos === 'object' ? b.datos : {};
        for (const c of campos) {
          if (!(c.clave in entrada)) continue;
          let v = entrada[c.clave];
          if (c.tipo === 'imagen') {
            v = String(v || '');
            if (v && !/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v)) continue;
            if (v.length > 700000) continue; // imagen de QR: pequeña
          } else v = String(v || '').trim().slice(0, c.secreto ? 40 : 120);
          d[c.clave] = v;
        }
        return d;
      };
      const nombreDe = (d) => {
        const c = campos && campos.find((x) => x.nombre);
        return String(c && d ? d[c.clave] || '' : b.nombre || '').trim().slice(0, 60);
      };
      // tampoco puede llamarse como uno de los fijos que tiene al lado
      const junto = op.lados ? padrePartes.length === 1 : !padrePartes.length;
      const fijosAqui = op.ampliable && junto ? op.apartados : [];
      const repetido = (lista, candidato, excepto) => (fijosAqui.some((x) => x.nombre.toLowerCase() === candidato.nombre.toLowerCase())) || lista.some((x) => x !== excepto && !x.fijo && Catalogo.etiqueta(x).toLowerCase() === Catalogo.etiqueta(candidato).toLowerCase());
      if (m[2] === 'apartados') { // crear dentro de «ruta» (vacía = primer nivel)
        const padre = vista[vista.length - 1];
        if (padre && !padre.admiteHijos) return responder(res, 400, { error: 'No se pueden crear más niveles aquí' });
        const datos = datosNuevos();
        const nombre = nombreDe(datos);
        if (!nombre) return responder(res, 400, { error: campos ? 'Escribe ' + campos.find((x) => x.nombre).etiqueta.toLowerCase() : 'Escribe un nombre' });
        const nuevo = { id: nuevoId(), nombre, hijos: [] };
        if (datos) nuevo.datos = datos;
        if (repetido(nivel, nuevo)) return responder(res, 400, { error: 'Ya hay uno con ese nombre' });
        if (!partes.length && op.tipos) {
          if (!tipoValido(b.tipo)) return responder(res, 400, { error: 'Elige el tipo' });
          nuevo.tipo = b.tipo;
        }
        if (!partes.length && op.ladosPrimerNivel) nuevo.hijos = op.ladosPrimerNivel.map((l) => ({ id: l.id, nombre: l.nombre, fijo: true, hijos: [] }));
        nivel.push(nuevo);
        vault.guardar(); marcarCambio();
        return responder(res, 200, { id: nuevo.id, ruta: [...partes, nuevo.id] });
      }
      const nodo = guardados[guardados.length - 1];
      if (!nodo || nodo.fijo) return responder(res, 400, { error: 'Este apartado no se puede cambiar' });
      const hermanos = guardados.length > 1 ? guardados[guardados.length - 2].hijos : raiz;
      if (m[2] === 'apartados/renombrar') {
        if (b.tipo !== undefined && guardados.length === 1 && op.libre && op.tipos) {
          if (!tipoValido(b.tipo)) return responder(res, 400, { error: 'Elige el tipo' });
          nodo.tipo = b.tipo;
          if (!b.nombre && !b.datos) { vault.guardar(); marcarCambio(); return responder(res, 200, { ok: true }); }
        }
        const datos = datosNuevos(nodo.datos);
        const nombre = nombreDe(datos);
        if (!nombre) return responder(res, 400, { error: 'Escribe un nombre' });
        const cambiado = { ...nodo, nombre, datos: datos || nodo.datos };
        if (repetido(hermanos, cambiado, nodo)) return responder(res, 400, { error: 'Ya hay uno con ese nombre' });
        nodo.nombre = nombre;
        if (datos) nodo.datos = datos;
        vault.guardar(); marcarCambio();
        return responder(res, 200, { ok: true });
      }
      // borrar: si tiene documentos, hace falta la contraseña; los documentos van a la Papelera
      const docs = documentos().filter((d) => Catalogo.dentroDe(d.ruta, b.opcion, partes));
      if (docs.length) {
        if (!b.contrasena) return responder(res, 403, { necesitaContrasena: true, documentos: docs.length });
        if (!vault.comprobar(b.contrasena)) return responder(res, 403, { necesitaContrasena: true, error: 'Contraseña incorrecta' });
        for (const d of docs) { const r = rutaDe(d.id); if (r) aPapelera(r); }
      }
      hermanos.splice(hermanos.indexOf(nodo), 1);
      if (op.tarjetas && guardados.length === 1) { const o = organizacion(); o.pagos = o.pagos.filter((x) => x.cuenta !== nodo.id); }
      vault.guardar(); marcarCambio();
      return responder(res, 200, { ok: true, aPapelera: docs.length });
    }
    if (req.method === 'POST' && ruta === '/api/proyectos') {
      const { nombre } = await leerJSON(req);
      if (!String(nombre || '').trim()) return responder(res, 400, { error: 'Escribe un nombre' });
      const p = { id: nuevoId(), nombre: String(nombre).trim().slice(0, 60), abiertas: [], arboles: {} };
      p.carpeta = carpetaLibre(p.nombre);
      organizacion().proyectos.push(p); vault.guardar(); marcarCambio();
      return responder(res, 200, p);
    }
    if (req.method === 'POST' && (m = /^\/api\/proyectos\/([a-z0-9]+)\/renombrar$/.exec(ruta))) {
      const { nombre } = await leerJSON(req);
      const p = organizacion().proyectos.find((x) => x.id === m[1]);
      if (!p) return responder(res, 404, { error: 'No existe' });
      if (!String(nombre || '').trim()) return responder(res, 400, { error: 'Escribe un nombre' });
      const nueva = carpetaLibre(nombre, p);
      if (nueva !== p.carpeta && fs.existsSync(path.join(carpeta, p.carpeta))) fs.renameSync(path.join(carpeta, p.carpeta), path.join(carpeta, nueva));
      p.nombre = String(nombre).trim().slice(0, 60); p.carpeta = nueva;
      vault.guardar(); cacheDatos.clear(); marcarCambio();
      return responder(res, 200, p);
    }
    if (req.method === 'POST' && (m = /^\/api\/proyectos\/([a-z0-9]+)\/borrar$/.exec(ruta))) {
      const o = organizacion();
      const p = o.proyectos.find((x) => x.id === m[1]);
      if (!p) return responder(res, 404, { error: 'No existe' });
      if (o.proyectos.length === 1) return responder(res, 400, { error: 'Tiene que quedar al menos un proyecto' });
      if (listarConProyecto().some((a) => a.proyecto === p.id)) return responder(res, 400, { error: 'Este proyecto tiene documentos. Pásalos antes a otro proyecto (botón ✏️ Datos).' });
      o.proyectos = o.proyectos.filter((x) => x !== p);
      fs.rmSync(path.join(carpeta, p.carpeta), { recursive: true, force: true }); // solo quedan carpetas vacías
      vault.guardar(); marcarCambio();
      return responder(res, 200, { ok: true });
    }
    // QR de una dirección (billeteras cripto sin imagen propia)
    if (req.method === 'POST' && ruta === '/api/qr') {
      const texto = String((await leerJSON(req)).texto || '').trim().slice(0, 300);
      if (!texto) return responder(res, 400, { error: 'Falta la dirección' });
      return responder(res, 200, { imagen: await QRCode.toDataURL(texto, { margin: 2, width: 360, errorCorrectionLevel: 'M' }) });
    }
    if (req.method === 'POST' && (ruta === '/api/pagos' || (m = /^\/api\/pagos\/([a-z0-9-]+)$/.exec(ruta)))) {
      const b = await leerJSON(req);
      const nombre = String(b.nombre || '').trim().slice(0, 60);
      if (!nombre) return responder(res, 400, { error: 'Escribe un nombre' });
      const tipo = Campos.TIPOS_PAGO[b.tipo] ? b.tipo : 'otro';
      const ultimos4 = /^\d{4}$/.test(String(b.ultimos4 || '')) ? String(b.ultimos4) : undefined;
      // Tarjetas de una cuenta de Organización financiera: crédito/débito y caducidad (nunca el número entero)
      const extra = {};
      if (b.cuenta !== undefined) {
        const cuentas = (principal().arboles['org-financiera'] || []);
        if (!cuentas.some((c) => c.id === b.cuenta)) return responder(res, 400, { error: 'Esa cuenta ya no existe' });
        extra.cuenta = String(b.cuenta);
        extra.clase = b.clase === 'debito' ? 'debito' : 'credito';
        extra.caduca = /^(0[1-9]|1[0-2])\/\d{2}$/.test(String(b.caduca || '')) ? String(b.caduca) : undefined;
        if (!ultimos4) return responder(res, 400, { error: 'Escribe los 4 últimos dígitos de la tarjeta' });
      }
      const o = organizacion();
      let pago;
      if (ruta === '/api/pagos') { pago = { id: nuevoId(), nombre, tipo: extra.cuenta ? 'tarjeta' : tipo, ultimos4, ...extra }; o.pagos.push(pago); }
      else {
        pago = o.pagos.find((x) => x.id === m[1]);
        if (!pago) return responder(res, 404, { error: 'No existe' });
        Object.assign(pago, { nombre, tipo: pago.cuenta || extra.cuenta ? 'tarjeta' : tipo, ultimos4 }, extra);
      }
      vault.guardar(); marcarCambio();
      return responder(res, 200, pago);
    }
    if (req.method === 'POST' && (m = /^\/api\/pagos\/([a-z0-9-]+)\/borrar$/.exec(ruta))) {
      const o = organizacion();
      o.pagos = o.pagos.filter((x) => x.id !== m[1]);
      vault.guardar(); marcarCambio();
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (ruta === '/api/categorias' || (m = /^\/api\/categorias\/([a-z0-9-]+)$/.exec(ruta)))) {
      const nombre = String((await leerJSON(req)).nombre || '').trim().slice(0, 60);
      if (!nombre) return responder(res, 400, { error: 'Escribe un nombre' });
      const o = organizacion();
      let cat;
      if (ruta === '/api/categorias') { cat = { id: nuevoId(), nombre }; o.categorias.push(cat); }
      else {
        cat = o.categorias.find((x) => x.id === m[1]);
        if (!cat) return responder(res, 404, { error: 'No existe' });
        cat.nombre = nombre;
      }
      vault.guardar(); marcarCambio();
      return responder(res, 200, cat);
    }
    if (req.method === 'POST' && (m = /^\/api\/categorias\/([a-z0-9-]+)\/borrar$/.exec(ruta))) {
      const o = organizacion();
      o.categorias = o.categorias.filter((x) => x.id !== m[1]);
      vault.guardar(); marcarCambio();
      return responder(res, 200, { ok: true });
    }
    // ----- Listas de opciones (compartidas entre proyectos) -----
    if (req.method === 'POST' && ruta === '/api/listas') {
      const nombre = String((await leerJSON(req)).nombre || '').trim().slice(0, 60);
      if (!nombre) return responder(res, 400, { error: 'Escribe un nombre' });
      const lista = { id: nuevoId(), nombre, opciones: [] };
      organizacion().listas.push(lista); vault.guardar(); marcarCambio();
      return responder(res, 200, lista);
    }
    if (req.method === 'POST' && (m = /^\/api\/listas\/([a-z0-9-]+)\/renombrar$/.exec(ruta))) {
      const nombre = String((await leerJSON(req)).nombre || '').trim().slice(0, 60);
      const lista = organizacion().listas.find((x) => x.id === m[1]);
      if (!lista) return responder(res, 404, { error: 'No existe' });
      if (!nombre) return responder(res, 400, { error: 'Escribe un nombre' });
      lista.nombre = nombre; vault.guardar(); marcarCambio();
      return responder(res, 200, lista);
    }
    if (req.method === 'POST' && (m = /^\/api\/listas\/([a-z0-9-]+)\/borrar$/.exec(ruta))) {
      const o = organizacion();
      const lista = o.listas.find((x) => x.id === m[1]);
      if (!lista) return responder(res, 404, { error: 'No existe' });
      const uso = o.campos.find((c) => c.tipo === 'lista' && c.lista === lista.id);
      if (uso) return responder(res, 400, { error: 'La casilla «' + uso.etiqueta + '» usa esta lista. Cámbiala o bórrala antes.' });
      o.listas = o.listas.filter((x) => x !== lista); vault.guardar(); marcarCambio();
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (m = /^\/api\/listas\/([a-z0-9-]+)\/opciones$/.exec(ruta))) {
      const lista = listaPorId(m[1]);
      if (!lista) return responder(res, 404, { error: 'No existe' });
      const nombre = String((await leerJSON(req)).nombre || '').trim().slice(0, 60);
      if (!nombre) return responder(res, 400, { error: 'Escribe un nombre' });
      const igual = lista.opciones.find((x) => x.nombre.toLowerCase() === nombre.toLowerCase());
      if (igual) return responder(res, 200, { id: igual.id, nombre: igual.nombre });
      const opcion = { id: nuevoId(), nombre };
      lista.opciones.push(opcion); vault.guardar(); marcarCambio();
      return responder(res, 200, opcion);
    }
    if (req.method === 'POST' && (m = /^\/api\/listas\/([a-z0-9-]+)\/opciones\/([a-z0-9-]+)$/.exec(ruta))) {
      const lista = listaPorId(m[1]);
      const opcion = lista && lista.opciones.find((x) => x.id === m[2]);
      if (!opcion) return responder(res, 404, { error: 'No existe' });
      const nombre = String((await leerJSON(req)).nombre || '').trim().slice(0, 60);
      if (!nombre) return responder(res, 400, { error: 'Escribe un nombre' });
      opcion.nombre = nombre; vault.guardar(); marcarCambio();
      return responder(res, 200, opcion);
    }
    if (req.method === 'POST' && (m = /^\/api\/listas\/([a-z0-9-]+)\/opciones\/([a-z0-9-]+)\/borrar$/.exec(ruta))) {
      const o = organizacion();
      const lista = listaPorId(m[1]);
      if (!lista) return responder(res, 404, { error: 'No existe' });
      const nuevas = lista.opciones.filter((x) => x.id !== m[2]);
      if (m[1] === 'pagos') o.pagos = nuevas; else if (m[1] === 'categorias') o.categorias = nuevas; else lista.opciones = nuevas;
      vault.guardar(); marcarCambio();
      return responder(res, 200, { ok: true });
    }
    // ----- Casillas del formulario (las mismas en el ordenador y en el móvil) -----
    // Cada opción tiene sus propias casillas («opcion»). Hasta que se cambia algo en ella usa las de
    // partida (o.campos, o las cortas en las opciones de documentación); al cambiar, se copian.
    // Sin «opcion» se cambian las de partida (también las usa lo que está sin clasificar).
    const formulario = (opcion, crear) => {
      const o = organizacion();
      if (!opcion) return { lista: o.campos, poner: (l) => { o.campos = l; } };
      if (!Object.hasOwn(Catalogo.OPCIONES, opcion)) return null;
      o.camposPorOpcion = o.camposPorOpcion || {};
      if (!o.camposPorOpcion[opcion]) {
        const base = Campos.deOpcion(o, opcion, Catalogo.soloDocumentos(opcion) ? Catalogo.TIPO_DOC : null);
        if (!crear) return { lista: base, poner: () => {} };
        o.camposPorOpcion[opcion] = JSON.parse(JSON.stringify(base));
      }
      return { lista: o.camposPorOpcion[opcion], poner: (l) => { o.camposPorOpcion[opcion] = l; } };
    };
    // Copiar las casillas de una opción a otras (sustituye las que tuvieran)
    if (req.method === 'POST' && ruta === '/api/campos/copiar') {
      const { opcion, a } = await leerJSON(req);
      const f = opcion && formulario(opcion, false);
      const destinos = Array.isArray(a) ? a.filter((x) => x !== opcion) : [];
      if (!f || !destinos.length || !destinos.every((x) => Object.hasOwn(Catalogo.OPCIONES, x))) return responder(res, 400, { error: 'Elige a qué apartados copiarlas' });
      const o = organizacion();
      for (const d of destinos) o.camposPorOpcion[d] = JSON.parse(JSON.stringify(f.lista));
      vault.guardar(); cacheDatos.clear(); marcarCambio();
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && ruta === '/api/campos/orden') {
      const { claves, opcion } = await leerJSON(req);
      const f = formulario(opcion, true);
      if (!f) return responder(res, 400, { error: 'Esa opción no existe' });
      if (!Array.isArray(claves) || claves.length !== f.lista.length || !f.lista.every((c) => claves.includes(c.clave))) return responder(res, 400, { error: 'Orden no válido' });
      f.poner(claves.map((k) => f.lista.find((c) => c.clave === k)));
      vault.guardar(); marcarCambio();
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (ruta === '/api/campos' || (m = /^\/api\/campos\/([a-z0-9-]+)$/.exec(ruta)))) {
      const b = await leerJSON(req);
      const f = formulario(b.opcion, true);
      if (!f) return responder(res, 400, { error: 'Esa opción no existe' });
      const etiqueta = String(b.etiqueta || '').trim().slice(0, 60);
      if (!etiqueta) return responder(res, 400, { error: 'Escribe el nombre de la casilla' });
      if (!Campos.TIPOS_CAMPO[b.tipo]) return responder(res, 400, { error: 'Elige qué tipo de casilla es' });
      let lista;
      if (b.tipo === 'lista') {
        lista = String(b.lista || '');
        if (!listaPorId(lista)) return responder(res, 400, { error: 'Elige la lista de opciones' });
      }
      let campo;
      if (ruta === '/api/campos') {
        campo = { clave: Campos.claveNueva(etiqueta, f.lista.map((c) => c.clave)), etiqueta, tipo: b.tipo, obligatoria: false, requerida: b.requerida === true };
        if (lista) campo.lista = lista;
        f.lista.push(campo);
      } else {
        campo = f.lista.find((c) => c.clave === m[1]);
        if (!campo) return responder(res, 404, { error: 'No existe' });
        Object.assign(campo, { etiqueta, tipo: b.tipo, requerida: b.requerida === true });
        if (lista) campo.lista = lista; else delete campo.lista;
      }
      vault.guardar(); cacheDatos.clear(); marcarCambio();
      return responder(res, 200, campo);
    }
    if (req.method === 'POST' && (m = /^\/api\/campos\/([a-z0-9-]+)\/mover$/.exec(ruta))) {
      const { direccion, opcion } = await leerJSON(req);
      const f = formulario(opcion, true);
      if (!f) return responder(res, 400, { error: 'Esa opción no existe' });
      const l = f.lista, i = l.findIndex((c) => c.clave === m[1]);
      if (i < 0) return responder(res, 404, { error: 'No existe' });
      const j = direccion === 'arriba' ? i - 1 : i + 1;
      if (j >= 0 && j < l.length) { [l[i], l[j]] = [l[j], l[i]]; vault.guardar(); marcarCambio(); }
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (m = /^\/api\/campos\/([a-z0-9-]+)\/borrar$/.exec(ruta))) {
      const { opcion } = await leerJSON(req);
      const f = formulario(opcion, true);
      if (!f) return responder(res, 400, { error: 'Esa opción no existe' });
      if (f.lista.length === 1) return responder(res, 400, { error: 'Tiene que quedar al menos una casilla' });
      f.poner(f.lista.filter((c) => c.clave !== m[1]));
      vault.guardar(); cacheDatos.clear(); marcarCambio();
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && ruta === '/api/exportar') {
      const { destino, areas, periodo } = await leerJSON(req);
      let dest = String(destino || '');
      if (!dest && opciones.elegirCarpeta) dest = (await opciones.elegirCarpeta()) || '';
      if (!dest) return responder(res, 200, { cancelado: true });
      if (!path.isAbsolute(dest) || !fs.existsSync(dest) || !fs.statSync(dest).isDirectory()) return responder(res, 400, { error: 'Esa carpeta no existe' });
      const r = await exportarSinCifrar(dest, { areas, periodo: periodo ? String(periodo) : '' });
      if (opciones.abrirArchivo) opciones.abrirArchivo(r.carpeta);
      return responder(res, 200, r);
    }
    if (req.method === 'GET' && ruta === '/api/excel/nubes') {
      return responder(res, 200, { nubes: await carpetasNube(opciones.casa) });
    }
    if (req.method === 'POST' && ruta === '/api/excel/elegir') {
      if (!opciones.elegirCarpeta) return responder(res, 501, { error: 'No disponible' });
      const { para } = await leerJSON(req).catch(() => ({}));
      const proton = (await carpetasNube(opciones.casa)).find((n) => n.nombre.startsWith('Proton'));
      const titulos = { excel: 'Carpeta de Proton Drive para la copia del Excel', movil: 'Carpeta donde llegan los documentos del móvil', exportar: 'Dónde guardar la copia sin cifrar' };
      const empezarEn = para === 'exportar' ? '' : (para === 'excel' ? copiaExcel() : carpetaEntrada()) || (proton && proton.ruta) || '';
      return responder(res, 200, { ruta: (await opciones.elegirCarpeta({ titulo: titulos[para], empezarEn })) || '' });
    }
    if (req.method === 'POST' && ruta === '/api/excel/copia') {
      let { ruta: destino, subcarpeta } = await leerJSON(req);
      destino = String(destino || '');
      if (destino) {
        if (!path.isAbsolute(destino) || !fs.existsSync(destino) || !fs.statSync(destino).isDirectory()) return responder(res, 400, { error: 'Esa carpeta no existe' });
        if (subcarpeta) destino = path.join(destino, 'DocuBox');
      }
      vault.datos.copiaExcel = destino;
      vault.guardar();
      programarExcel(0);
      return responder(res, 200, { copia: destino });
    }
    if (req.method === 'POST' && ruta === '/api/proton/carpeta') {
      const { ruta: elegida } = await leerJSON(req);
      const dest = String(elegida || '');
      if (dest && (!path.isAbsolute(dest) || !fs.existsSync(dest) || !fs.statSync(dest).isDirectory())) return responder(res, 400, { error: 'Esa carpeta no existe' });
      vault.datos.carpetaEntrada = dest;
      vault.guardar();
      setImmediate(recoger);
      return responder(res, 200, { carpeta: dest, carpetas: await carpetasDeEntrada() });
    }
    if (req.method === 'POST' && ruta === '/api/importar-proton') {
      const importados = await importarDeProton();
      if (importados) marcarCambio();
      return responder(res, 200, { importados, carpetas: await carpetasDeEntrada() });
    }
    if (req.method === 'POST' && ruta === '/api/abrir-excel') {
      const destino = path.join(carpeta, NOMBRE_EXCEL);
      if (!opciones.abrirArchivo) return responder(res, 501, { error: 'No disponible' });
      if (!fs.existsSync(destino)) await crearExcel(documentos(), carpeta, orgExcel(), enlaceVer());
      const fallo = await opciones.abrirArchivo(destino);
      return fallo ? responder(res, 500, { error: 'No se ha podido abrir el Excel. ¿Tienes Excel, LibreOffice o Numbers instalado?' }) : responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && ruta === '/api/emparejar') {
      codigoEmparejar = { codigo: crypto.randomBytes(16).toString('base64url'), caduca: Date.now() + 10 * 60 * 1000 };
      const direccion = `http://${ipDeCasa()}:${puertoMovil}/m/#e=${codigoEmparejar.codigo}&k=${Formato.aBase64Url(vault.clavePublica)}`;
      const qrWifi = await QRCode.toDataURL(direccion, { margin: 2, width: 420, errorCorrectionLevel: 'M' });
      // Código principal: la app del móvil en internet, con proyectos, casillas y listas dentro
      // (van detrás de «#», así que no salen del móvil).
      const web = (opciones.webMovil || WEB_MOVIL) + '#d=' + configWeb();
      let qr = qrWifi, aviso = '';
      try { qr = await QRCode.toDataURL(web, { margin: 2, width: 520, errorCorrectionLevel: 'L' }); }
      catch { aviso = 'Hay demasiadas casillas u opciones para un solo código: borra alguna opción que no uses.'; }
      return responder(res, 200, { direccion, qrWifi, web, qr, aviso, caduca: codigoEmparejar.caduca });
    }
    if (req.method === 'POST' && (m = /^\/api\/movil\/([a-f0-9]+)\/quitar$/.exec(ruta))) {
      vault.quitarMovil(m[1]);
      return responder(res, 200, { ok: true });
    }
    return responder(res, 404, { error: 'No existe' });
  }

  // Lo que el móvil necesita de cada proyecto: opciones abiertas y apartados propios.
  function proyectoParaMovil(p) {
    const podar = (nodos) => (nodos || []).map((n) => {
      const datos = n.datos ? { ...n.datos } : null;
      if (datos) delete datos.qr; // la imagen del QR no cabe en el código del móvil
      return { id: n.id, nombre: n.nombre, ...(n.fijo ? { fijo: true } : {}), ...(n.tipo ? { tipo: n.tipo } : {}), ...(datos && Object.keys(datos).length ? { datos } : {}), hijos: podar(n.hijos) };
    });
    const arboles = {};
    for (const k of Object.keys(p.arboles || {})) {
      const v = p.arboles[k];
      if (Array.isArray(v)) { if (v.length) arboles[k] = podar(v); }
      else if (v && typeof v === 'object') {
        const mapa = {};
        for (const f of Object.keys(v)) if ((v[f] || []).length) mapa[f] = podar(v[f]);
        if (Object.keys(mapa).length) arboles[k] = mapa;
      }
    }
    return { id: p.id, nombre: p.nombre, abiertas: p.abiertas || [], arboles };
  }

  // Proyectos, casillas y listas para la app del móvil en internet (comprimido, para el QR).
  function configWeb() {
    const o = organizacion();
    const datos = {
      v: 1,
      proyectos: [proyectoParaMovil(principal())],
      listas: listasParaEnviar(),
      campos: o.campos.map(({ clave, etiqueta, tipo, lista, requerida }) => ({ clave, etiqueta, tipo, lista, requerida })),
      camposPorOpcion: Object.fromEntries(Object.entries(o.camposPorOpcion || {}).map(([k, l]) => [k, l.map(({ clave, etiqueta, tipo, lista, requerida }) => ({ clave, etiqueta, tipo, lista, requerida }))]))
    };
    return zlib.deflateRawSync(Buffer.from(JSON.stringify(datos)), { level: 9 }).toString('base64url');
  }

  // Lo que el móvil necesita saber para enseñar el formulario.
  const versionMovil = versionPaginaMovil();
  function paraMovil() {
    const o = organizacion();
    return {
      version: versionMovil,
      modo: ajustes().modo === 'ia' ? 'ia' : 'manual',
      proyectos: [proyectoParaMovil(principal())],
      listas: listasParaEnviar(),
      campos: o.campos,
      camposPorOpcion: o.camposPorOpcion || {}
    };
  }

  // -------------------------- Buzón del móvil (wifi de casa) --------------------------
  async function buzon(req, res) {
    const url = new URL(req.url, 'http://x');
    const ruta = url.pathname;
    if (req.method === 'GET' && (ruta === '/' || ruta === '/m')) return responder(res, 302, {}, { Location: '/m/' });
    if (req.method === 'GET' && ruta.startsWith('/m/')) return servirEstatico(res, path.join(PUBLICO, 'm'), ruta.slice(3), CACHE_MOVIL);
    if (req.method === 'GET' && ruta.startsWith('/shared/')) return servirEstatico(res, path.join(PUBLICO, 'shared'), ruta.slice(8), CACHE_MOVIL);
    if (req.method === 'GET' && ruta === '/vendor/nacl.js') {
      const c = fs.readFileSync(NACL);
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': c.length, 'Cache-Control': CACHE_MOVIL });
      return res.end(c);
    }
    if (req.method === 'POST' && ruta === '/api/emparejar') {
      const { codigo, nombre } = await leerJSON(req);
      if (!vault.creada || !codigoEmparejar || Date.now() > codigoEmparejar.caduca || typeof codigo !== 'string' ||
          codigo.length !== codigoEmparejar.codigo.length ||
          !crypto.timingSafeEqual(Buffer.from(codigo), Buffer.from(codigoEmparejar.codigo))) {
        return responder(res, 403, { error: 'El código QR ha caducado. Pide uno nuevo en el ordenador.' });
      }
      codigoEmparejar = null; // un solo uso
      const { movil, token } = vault.anadirMovil(nombre);
      ultimoCambio = Date.now();
      return responder(res, 200, { token, id: movil.id, ...paraMovil() });
    }
    const movil = vault.movilDeToken(req.headers['x-caja-token']);
    if (req.method === 'GET' && ruta === '/api/hola') {
      return movil ? responder(res, 200, { ok: true, ...paraMovil() }) : responder(res, 401, { error: 'Este móvil ya no está conectado' });
    }
    if (req.method === 'POST' && ruta === '/api/opcion') {
      if (!movil) return responder(res, 401, { error: 'Este móvil ya no está conectado' });
      const b = await leerJSON(req);
      const lista = listaPorId(String(b.lista || ''));
      const nombre = String(b.nombre || '').trim().slice(0, 60);
      if (!lista || !nombre) return responder(res, 400, { error: 'Petición no válida' });
      let opcion = lista.opciones.find((x) => x.nombre.toLowerCase() === nombre.toLowerCase());
      if (!opcion) { opcion = { id: nuevoId(), nombre }; lista.opciones.push(opcion); vault.guardar(); marcarCambio(); }
      return responder(res, 200, { id: opcion.id, nombre: opcion.nombre });
    }
    if (req.method === 'POST' && ruta === '/api/subir') {
      if (!movil) return responder(res, 401, { error: 'Este móvil ya no está conectado' });
      const id = String(req.headers['x-caja-id'] || '');
      const carpetaRel = String(req.headers['x-caja-carpeta'] || '');
      if (!/^[a-f0-9]{24,40}$/.test(id) || !/^\d{4}\/T[1-4]$/.test(carpetaRel)) return responder(res, 400, { error: 'Petición no válida' });
      const bytes = await leerCuerpo(req);
      if (!Formato.esCaja(new Uint8Array(bytes))) return responder(res, 400, { error: 'No es un documento cifrado' });
      guardarCaja(bytes, String(req.headers['x-caja-proyecto'] || ''), carpetaRel, id);
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && ruta === '/api/subir-adjunto') {
      if (!movil) return responder(res, 401, { error: 'Este móvil ya no está conectado' });
      const de = String(req.headers['x-caja-de'] || ''), id = String(req.headers['x-caja-id'] || '');
      if (!/^[a-f0-9]{24,40}$/.test(de) || !/^[a-f0-9]{24,40}$/.test(id)) return responder(res, 400, { error: 'Petición no válida' });
      const bytes = await leerCuerpo(req);
      if (!Formato.esCaja(new Uint8Array(bytes))) return responder(res, 400, { error: 'No es un documento cifrado' });
      const r = rutaDe(de);
      if (!r) return responder(res, 409, { error: 'Todavía no ha llegado el documento principal' }); // el móvil lo reintenta
      guardarAdjunto(r, id, bytes);
      return responder(res, 200, { ok: true });
    }
    return responder(res, 404, { error: 'No existe' });
  }

  const envolver = (fn) => (req, res) => fn(req, res).catch((e) => {
    if (!res.headersSent) responder(res, e.estado || (e.paraUsuario ? 400 : 500), { error: e.paraUsuario || e.estado ? e.message : 'Algo ha fallado' });
    if (!e.estado && !e.paraUsuario) console.error(e);
  });

  // Enlaces «📄 Ver» del Excel. Solo en este ordenador (127.0.0.1) y con un puerto fijo,
  // para que los enlaces sigan valiendo. Funcionan en Excel, Numbers y en el navegador.
  const servidorEnlaces = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const m = /^\/ver\/([a-f0-9]{16,40})(?:\/(archivo|adjunto\/([a-f0-9]{16,40})))?\/?$/.exec(url.pathname);
    const html = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const pagina = (titulo, texto, extraHead = '') => '<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>DocuBox</title>' + extraHead +
      '<body style="font:18px system-ui,sans-serif;background:#f6f4ef;color:#1f2328;display:flex;min-height:90vh;align-items:center;justify-content:center;text-align:center">' +
      `<div><div style="font-size:3rem">🗂️</div><h1>${titulo}</h1><p>${texto}</p></div></body></html>`;
    const seguras = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer' };
    const cabeceras = { ...seguras, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'" };
    // Solo para este ordenador: otra web no puede usar este servidor aunque lo intente.
    const host = String(req.headers.host || '');
    if (host !== '127.0.0.1:' + puertoEnlaces && host !== 'localhost:' + puertoEnlaces) { res.writeHead(403, cabeceras); return res.end(); }
    if (req.method !== 'GET' || !m) { res.writeHead(404, cabeceras); return res.end(pagina('No existe', '')); }
    const id = m[1];
    if (!vault.abierta) {
      // DocuBox está cerrado con candado: se trae su ventana una vez y esta página espera.
      if (!url.searchParams.has('esperando') && opciones.enfocar) opciones.enfocar();
      res.writeHead(200, cabeceras);
      return res.end(pagina('Abriendo el documento…', 'Escribe tu contraseña en la ventana de <strong>DocuBox</strong>.<br>El documento se abrirá aquí solo.',
        `<meta http-equiv="refresh" content="2;url=/ver/${id}?esperando=1">`));
    }
    const r = rutaDe(id);
    if (!r) { res.writeHead(404, cabeceras); return res.end(pagina('No se encuentra el documento', 'Puede que lo hayas borrado de DocuBox.')); }
    const enviar = (ruta) => {
      let x;
      try { x = leerDocumento(ruta); } catch { res.writeHead(500, cabeceras); return res.end(pagina('No se puede abrir', 'El documento está dañado.')); }
      const verAqui = MIME_PERMITIDOS.includes(x.datos.mime);
      res.writeHead(200, { ...seguras, 'Content-Type': verAqui ? x.datos.mime : 'application/octet-stream',
        'Content-Disposition': `${verAqui ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(x.datos.nombre || 'documento')}` });
      return res.end(Buffer.from(x.contenido));
    };
    if (m[2] === 'archivo') return enviar(r);
    if (m[3]) {
      const ra = path.join(dirAdjuntos(r), m[3] + '.caja');
      if (!fs.existsSync(ra)) { res.writeHead(404, cabeceras); return res.end(pagina('No existe', '')); }
      return enviar(ra);
    }
    const adjuntos = adjuntosDe(r);
    if (!adjuntos.length) return enviar(r); // un solo documento: se abre directamente
    // Varios documentos: botones arriba y el documento debajo.
    let datos = {};
    try { datos = leerDocumento(r).datos; } catch { /* dañado */ }
    const botones = [{ href: `/ver/${id}/archivo`, nombre: '📄 ' + (datos.nombre || 'Documento') }]
      .concat(adjuntos.map((a) => ({ href: `/ver/${id}/adjunto/${a.id}`, nombre: '📎 ' + (a.nombre || 'Otro documento') })));
    res.writeHead(200, cabeceras);
    return res.end('<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>' + html(datos.nombre || 'DocuBox') + '</title>' +
      '<body style="margin:0;font:16px system-ui,sans-serif;background:#f6f4ef;display:flex;flex-direction:column;height:100vh">' +
      '<nav style="display:flex;flex-wrap:wrap;gap:.5rem;padding:.6rem .8rem;border-bottom:1px solid #d8d4c8">' +
      botones.map((b) => `<a href="${b.href}" target="doc" style="padding:.45rem .8rem;border-radius:10px;background:#fff;border:1px solid #d8d4c8;color:#1f2328;text-decoration:none">${html(b.nombre)}</a>`).join('') +
      '</nav><iframe name="doc" src="' + botones[0].href + '" style="flex:1;border:0;width:100%"></iframe></body></html>');
  });
  await new Promise((ok) => {
    servidorEnlaces.once('error', (e) => { console.error('Enlaces del Excel no disponibles:', e.code); ok(); });
    servidorEnlaces.listen(opciones.puertoEnlaces ?? 47801, '127.0.0.1', () => { puertoEnlaces = servidorEnlaces.address().port; ok(); });
  });

  const servidorPanel = http.createServer(envolver(panel));
  const servidorBuzon = http.createServer(envolver(buzon));
  await new Promise((ok) => servidorPanel.listen(opciones.puertoPanel || 0, '127.0.0.1', ok));
  const puertoPanel = servidorPanel.address().port;
  let puertoMovil = await new Promise((ok, mal) => {
    servidorBuzon.once('error', (e) => {
      if (e.code !== 'EADDRINUSE') return mal(e);
      servidorBuzon.listen(0, opciones.host || '0.0.0.0', () => ok(servidorBuzon.address().port));
    });
    servidorBuzon.listen(opciones.puertoMovil ?? 47800, opciones.host || '0.0.0.0', () => ok(servidorBuzon.address().port));
  });

  return {
    vault,
    direccionPanel: `http://127.0.0.1:${puertoPanel}/app/#llave=${llavePanel}`,
    origenPanel: `http://127.0.0.1:${puertoPanel}`,
    puertoMovil,
    get puertoEnlaces() { return puertoEnlaces; },
    cerrar() {
      clearTimeout(temporizadorExcel);
      vault.bloquear();
      return Promise.all([new Promise((ok) => servidorPanel.close(ok)), new Promise((ok) => servidorBuzon.close(ok)), new Promise((ok) => (servidorEnlaces.listening ? servidorEnlaces.close(ok) : ok()))]);
    }
  };
}

module.exports = { carpetasNube, crearServidores };
