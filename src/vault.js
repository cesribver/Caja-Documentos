'use strict';
/*
 * La "llave" de la caja.
 *
 * - Se crea un par de claves (pública/secreta) al empezar.
 * - La clave secreta se guarda DOS veces, cerrada con:
 *     1) la contraseña del usuario
 *     2) el código de la hoja de rescate
 *   (cada una pasa por scrypt, que hace muy lento probar contraseñas a ciegas).
 * - La contraseña y el código nunca se guardan.
 * - El archivo caja.json vive junto a los documentos: copiando la carpeta
 *   "DocuBox" se tiene una copia de seguridad completa.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nacl = require('tweetnacl');

const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I para no confundirse

function b64(bytes) { return Buffer.from(bytes).toString('base64'); }
function deB64(t) { return new Uint8Array(Buffer.from(t, 'base64')); }

function derivar(secreto, sal) {
  return new Uint8Array(crypto.scryptSync(secreto.normalize('NFC'), Buffer.from(sal), 32, SCRYPT));
}

function cerrar(claveSecreta, secreto) {
  const sal = nacl.randomBytes(16);
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const ct = nacl.secretbox(claveSecreta, nonce, derivar(secreto, sal));
  return { sal: b64(sal), nonce: b64(nonce), cifrado: b64(ct) };
}

function abrir(cerrado, secreto) {
  const clave = derivar(secreto, deB64(cerrado.sal));
  return nacl.secretbox.open(deB64(cerrado.cifrado), deB64(cerrado.nonce), clave);
}

function nuevoCodigoRescate() {
  const bytes = crypto.randomBytes(24);
  let codigo = '';
  for (const b of bytes) codigo += ALFABETO[b % 32]; // 32 divide 256: sin sesgo
  return codigo.match(/.{4}/g).join('-'); // 24 caracteres = 120 bits
}

function normalizarRescate(codigo) {
  return String(codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

class Vault {
  constructor(carpeta) {
    this.carpeta = carpeta;
    this.archivo = path.join(carpeta, 'caja.json');
    this.claveSecreta = null;
    this.datos = fs.existsSync(this.archivo) ? JSON.parse(fs.readFileSync(this.archivo, 'utf8')) : null;
  }

  get creada() { return !!this.datos; }
  get abierta() { return !!this.claveSecreta; }
  get clavePublica() { return this.datos ? deB64(this.datos.clavePublica) : null; }

  guardar() {
    fs.mkdirSync(this.carpeta, { recursive: true });
    const tmp = this.archivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.datos, null, 2));
    fs.renameSync(tmp, this.archivo);
  }

  crear(contrasena) {
    if (this.creada) throw new Error('La caja ya existe');
    comprobarContrasena(contrasena);
    const par = nacl.box.keyPair();
    const rescate = nuevoCodigoRescate();
    this.datos = {
      version: 1,
      creada: new Date().toISOString(),
      clavePublica: b64(par.publicKey),
      porContrasena: cerrar(par.secretKey, contrasena),
      porRescate: cerrar(par.secretKey, normalizarRescate(rescate)),
      moviles: []
    };
    this.guardar();
    this.claveSecreta = par.secretKey;
    return rescate;
  }

  abrir(contrasena) {
    if (!this.creada) throw new Error('Todavía no hay caja');
    const sk = abrir(this.datos.porContrasena, String(contrasena || ''));
    if (!sk) return false;
    this.claveSecreta = sk;
    return true;
  }

  /** ¿Es la contraseña de esta caja? (para confirmar cosas delicadas, como borrar un apartado con documentos) */
  comprobar(contrasena) {
    if (!this.creada) return false;
    return !!abrir(this.datos.porContrasena, String(contrasena || ''));
  }

  /** Recupera el acceso con la hoja de rescate y pone una contraseña nueva. */
  rescatar(codigo, nuevaContrasena) {
    if (!this.creada) throw new Error('Todavía no hay caja');
    comprobarContrasena(nuevaContrasena);
    const sk = abrir(this.datos.porRescate, normalizarRescate(codigo));
    if (!sk) return false;
    this.datos.porContrasena = cerrar(sk, nuevaContrasena);
    this.guardar();
    this.claveSecreta = sk;
    return true;
  }

  bloquear() {
    if (this.claveSecreta) this.claveSecreta.fill(0);
    this.claveSecreta = null;
  }

  // ---- Móviles emparejados (solo se guarda la huella de su llave de acceso) ----
  anadirMovil(nombre) {
    const token = crypto.randomBytes(32).toString('base64url');
    const movil = {
      id: crypto.randomBytes(6).toString('hex'),
      nombre: String(nombre || 'Móvil').slice(0, 60),
      huella: crypto.createHash('sha256').update(token).digest('hex'),
      desde: new Date().toISOString()
    };
    this.datos.moviles.push(movil);
    this.guardar();
    return { movil, token };
  }

  movilDeToken(token) {
    if (!this.datos || !token) return null;
    const h = crypto.createHash('sha256').update(String(token)).digest();
    return this.datos.moviles.find((m) => crypto.timingSafeEqual(Buffer.from(m.huella, 'hex'), h)) || null;
  }

  quitarMovil(id) {
    this.datos.moviles = this.datos.moviles.filter((m) => m.id !== id);
    this.guardar();
  }
}

function comprobarContrasena(c) {
  if (typeof c !== 'string' || c.length < 8) {
    const e = new Error('La contraseña tiene que tener al menos 8 letras o números');
    e.paraUsuario = true;
    throw e;
  }
}

module.exports = { Vault, normalizarRescate };
