'use strict';
// App de escritorio (Electron): arranca los servidores y abre la ventana.
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');
const { crearServidores } = require('./server');

let servidores = null;

if (!app.requestSingleInstanceLock()) app.quit();

function ventanaPrincipal() {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 720,
    minHeight: 560,
    title: 'Caja Documentos',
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
  win.loadURL(servidores.direccionPanel);
  return win;
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  servidores = await crearServidores({
    carpetaDocumentos: process.env.CAJA_CARPETA || path.join(app.getPath('documents'), 'Caja Documentos'),
    abrirArchivo: (ruta) => shell.openPath(ruta) // devuelve '' si todo va bien
  });
  ventanaPrincipal();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) ventanaPrincipal(); });
});

app.on('second-instance', () => {
  const [w] = BrowserWindow.getAllWindows();
  if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
});

app.on('window-all-closed', async () => {
  if (servidores) await servidores.cerrar();
  app.quit();
});
