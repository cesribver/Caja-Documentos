'use strict';
// Prueba de arranque del programa ya instalado (en CI, en un Mac y un Windows de verdad):
// abre la app, espera a que arranque y pulsa un enlace «📄 Ver» como lo haría el Excel.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ejecutable = process.platform === 'darwin'
  ? fs.readdirSync('dist').filter((d) => /^mac/.test(d)).map((d) => path.join('dist', d, 'Caja Documentos.app', 'Contents', 'MacOS', 'Caja Documentos'))
    .find((r) => fs.existsSync(r) && (process.arch !== 'arm64' || r.includes('arm64')))
  : path.join('dist', 'win-unpacked', 'Caja Documentos.exe');
if (!ejecutable || !fs.existsSync(ejecutable)) throw new Error('No encuentro el programa: ' + ejecutable);

const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'caja-arranque-'));
const app = spawn(ejecutable, [], { env: { ...process.env, CAJA_CARPETA: carpeta }, stdio: 'inherit' });
let salio = null;
app.on('exit', (c) => { salio = c; });

(async () => {
  const id = '0123456789abcdef01234567';
  let ultimo = null;
  for (let i = 0; i < 60; i++) {
    if (salio !== null) throw new Error('El programa se ha cerrado solo al arrancar (código ' + salio + ')');
    await new Promise((ok) => setTimeout(ok, 1000));
    try {
      const r = await fetch(`http://127.0.0.1:47801/ver/${id}`);
      const texto = await r.text();
      if (r.status === 200 && /Abriendo el documento/.test(texto)) {
        console.log('✅ El programa arranca y el enlace «📄 Ver» responde (' + (i + 1) + ' s)');
        await new Promise((ok) => setTimeout(ok, 2000));
        if (salio !== null) throw new Error('El programa se ha cerrado al recibir el enlace (código ' + salio + ')');
        return;
      }
      ultimo = 'respuesta ' + r.status;
    } catch (e) { ultimo = e.message; }
  }
  throw new Error('El enlace no responde: ' + ultimo);
})().then(() => { app.kill(); process.exit(0); }, (e) => { console.error('❌ ' + e.message); app.kill(); process.exit(1); });
