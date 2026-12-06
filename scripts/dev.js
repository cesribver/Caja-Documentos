'use strict';
// Arranca la app sin Electron, para probarla en el navegador.
//   node scripts/dev.js [carpeta]
const path = require('path');
const { crearServidores } = require('../src/server');

const carpeta = path.resolve(process.argv[2] || path.join(__dirname, '..', '.tmp', 'Caja Documentos'));
crearServidores({ carpetaDocumentos: carpeta, puertoMovil: Number(process.env.PUERTO_MOVIL || 47800) }).then((s) => {
  console.log('Carpeta:', carpeta);
  console.log('Panel:', s.direccionPanel);
  console.log('Móvil (puerto):', s.puertoMovil);
});
