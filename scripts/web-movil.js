'use strict';
/*
 * Prepara la app del móvil para publicarla en internet (GitHub Pages, https).
 * Así se abre en cualquier sitio y sin conexión. Uso: node scripts/web-movil.js [carpeta-salida]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const raiz = path.join(__dirname, '..');
const salida = path.resolve(process.argv[2] || path.join(raiz, 'dist-web'));
fs.rmSync(salida, { recursive: true, force: true });
fs.mkdirSync(salida, { recursive: true });

const copiar = (desde, nombre) => fs.copyFileSync(desde, path.join(salida, nombre || path.basename(desde)));
for (const f of fs.readdirSync(path.join(raiz, 'public', 'm'))) copiar(path.join(raiz, 'public', 'm', f));
copiar(path.join(raiz, 'public', 'shared', 'caja-formato.js'));
copiar(path.join(raiz, 'public', 'shared', 'campos.js'));
copiar(path.join(raiz, 'public', 'shared', 'catalogo.js'));
copiar(require.resolve('tweetnacl/nacl-fast.min.js'), 'nacl.js');

// Rutas relativas (la web vive en /Caja-Documentos/) y marca de «app en internet»
let html = fs.readFileSync(path.join(salida, 'index.html'), 'utf8');
html = html.replace('"/vendor/nacl.js"', '"nacl.js"').replace('"/shared/caja-formato.js"', '"caja-formato.js"').replace('"/shared/campos.js"', '"campos.js"').replace('"/shared/catalogo.js"', '"catalogo.js"');
html = html.replace('<head>', '<head>\n  <meta name="docubox-web" content="1">');
if (/src="\//.test(html) || !/docubox-web/.test(html)) throw new Error('index.html: quedan rutas absolutas');
fs.writeFileSync(path.join(salida, 'index.html'), html);
const manifiesto = JSON.parse(fs.readFileSync(path.join(salida, 'manifest.webmanifest'), 'utf8'));
manifiesto.scope = './';
fs.writeFileSync(path.join(salida, 'manifest.webmanifest'), JSON.stringify(manifiesto, null, 2));

// Para que funcione sin conexión: se guarda todo en el móvil la primera vez.
const archivos = fs.readdirSync(salida).sort();
const h = crypto.createHash('sha256');
for (const f of archivos) h.update(f).update(fs.readFileSync(path.join(salida, f)));
const version = h.digest('hex').slice(0, 12);
fs.writeFileSync(path.join(salida, 'sw.js'), `'use strict';
const CACHE = 'docubox-${version}';
const ARCHIVOS = ${JSON.stringify(['./', ...archivos.filter((f) => f !== 'index.html')])};
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Primero lo guardado en el móvil (abre al momento y sin internet); si hay internet, se actualiza para la próxima vez.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  const clave = url.pathname.endsWith('/') ? './' : e.request;
  e.respondWith(caches.open(CACHE).then((c) => c.match(clave, { ignoreSearch: true }).then((guardado) => {
    const red = fetch(e.request).then((r) => { if (r.ok) c.put(clave, r.clone()); return r; }).catch(() => guardado);
    return guardado || red;
  })));
});
`);
fs.writeFileSync(path.join(salida, '.nojekyll'), '');
console.log('App del móvil para internet en ' + salida + ' (versión ' + version + ')');
