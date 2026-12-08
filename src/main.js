'use strict';
// App de escritorio (Electron): arranca los servidores y abre la ventana.
const { app, BrowserWindow, shell, Menu, dialog } = require('electron');
const path = require('path');
const { crearServidores } = require('./server');

const ESQUEMA = 'caja-documentos'; // enlaces «📄 Ver» del Excel: caja-documentos://ver/ID
let servidores = null;
let principal = null;
let verPendiente = null;

if (!app.requestSingleInstanceLock()) app.quit();

// Que el sistema abra esta app con los enlaces caja-documentos://
if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(ESQUEMA, process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(ESQUEMA);

function idDeEnlace(texto) {
  const m = /^caja-documentos:\/\/ver\/([a-f0-9]{16,40})\/?$/i.exec(String(texto || '').trim());
  return m ? m[1].toLowerCase() : null;
}
function enlaceEn(argv) { return (argv || []).map(idDeEnlace).find(Boolean) || null; }

function ver(id) {
  if (!id) return;
  verPendiente = id;
  if (!principal || principal.isDestroyed()) { if (servidores) principal = ventanaPrincipal(); return; }
  if (principal.isMinimized()) principal.restore();
  principal.show(); principal.focus();
  if (!principal.webContents.isLoading()) entregarVer();
}
function entregarVer() {
  if (!verPendiente || !principal || principal.isDestroyed()) return;
  const id = verPendiente; verPendiente = null;
  principal.webContents.executeJavaScript(`window.cajaVer && window.cajaVer(${JSON.stringify(id)})`).catch(() => {});
}

function ventanaPrincipal() {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 720,
    minHeight: 560,
    title: 'DocuBox',
    backgroundColor: '#f6f4ef',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.removeMenu();

  // Los documentos se abren en su propia ventana (con visor de PDF).
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(servidores.origenPanel + '/api/documento/') || url.startsWith(servidores.origenPanel + '/app/')) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 900, height: 1000, autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, plugins: true }
        }
      };
    }
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(servidores.origenPanel)) e.preventDefault();
  });
  win.webContents.on('did-finish-load', entregarVer);
  win.on('closed', () => { if (principal === win) principal = null; });
  win.loadURL(servidores.direccionPanel);
  return win;
}

// Mac: el enlace llega con este aviso (también si la app estaba cerrada).
app.on('open-url', (e, url) => { e.preventDefault(); ver(idDeEnlace(url)); });

// Carpeta donde se guardan los documentos: «Documentos/DocuBox». Quien ya usaba la app con su
// antiguo nombre conserva su carpeta «Caja Documentos» (así no se pierde nada).
// Carpeta «Documents/DocuBox». Si queda la de antes («Caja Documentos»), se le cambia el nombre sola.
function carpetaDeDocumentos() {
  const fs = require('fs');
  const docs = app.getPath('documents');
  const nueva = path.join(docs, 'DocuBox');
  const antigua = path.join(docs, 'Caja Documentos');
  if (fs.existsSync(antigua) && !fs.existsSync(nueva)) {
    try { fs.renameSync(antigua, nueva); } catch { return antigua; } // si no se puede, se sigue usando la antigua
  }
  return fs.existsSync(nueva) || !fs.existsSync(antigua) ? nueva : antigua;
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  servidores = await crearServidores({
    carpetaDocumentos: process.env.CAJA_CARPETA || carpetaDeDocumentos(),
    abrirArchivo: (ruta) => shell.openPath(ruta), // devuelve '' si todo va bien
    mostrar: (id) => ver(id), // enlace caja-documentos://ver/ID
    enfocar: () => { // un enlace «📄 Ver» del Excel con DocuBox cerrado con candado
      if (!principal || principal.isDestroyed()) { if (servidores) principal = ventanaPrincipal(); return; }
      if (principal.isMinimized()) principal.restore();
      principal.show(); principal.focus();
    },
    elegirCarpeta: async (opc = {}) => {
      const r = await dialog.showOpenDialog(principal, { title: opc.titulo || 'Elige una carpeta', defaultPath: opc.empezarEn || undefined, buttonLabel: 'Elegir esta carpeta', properties: ['openDirectory', 'createDirectory'] });
      return r.canceled ? null : r.filePaths[0];
    }
  });
  principal = ventanaPrincipal();
  verPendiente = verPendiente || enlaceEn(process.argv); // Windows: la app se abrió con un enlace
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) principal = ventanaPrincipal(); });
});

// Windows: si la app ya estaba abierta, el enlace llega aquí.
app.on('second-instance', (e, argv) => {
  const id = enlaceEn(argv);
  if (id) return ver(id);
  const w = principal || BrowserWindow.getAllWindows()[0];
  if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
});

app.on('window-all-closed', async () => {
  if (servidores) await servidores.cerrar();
  app.quit();
});
