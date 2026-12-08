'use strict';
/*
 * "Lectura rápida": lee el texto de una foto con lo que ya trae el ordenador,
 * sin instalar nada ni enviar nada a internet.
 *   - Mac:     Apple Vision (VNRecognizeTextRequest), llamado con osascript (JavaScript for Automation).
 *   - Windows: Windows.Media.Ocr, llamado con PowerShell.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const SCRIPT_MAC = `
ObjC.import('Foundation');
ObjC.import('Vision');
function run(argv) {
  var url = $.NSURL.fileURLWithPath(argv[0]);
  var manejador = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $({}));
  var peticion = $.VNRecognizeTextRequest.alloc.init;
  peticion.recognitionLevel = 0; // precisa
  peticion.usesLanguageCorrection = true;
  try { peticion.recognitionLanguages = $(['es-ES', 'en-US']); } catch (e) {}
  var error = Ref();
  if (!manejador.performRequestsError($([peticion]), error)) throw new Error('Vision no ha podido leer la imagen');
  var resultados = peticion.results;
  var lineas = [];
  for (var i = 0; i < resultados.count; i++) {
    var obs = resultados.objectAtIndex(i);
    var candidato = obs.topCandidates(1).objectAtIndex(0);
    var caja = obs.boundingBox;
    lineas.push({ t: candidato.string.js, x: caja.origin.x, y: 1 - (caja.origin.y + caja.size.height), h: caja.size.height });
  }
  return JSON.stringify(lineas);
}`;

const SCRIPT_WINDOWS = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Esperar($op, [Type]$tipo) { $t = $asTask.MakeGenericMethod($tipo).Invoke($null, @($op)); $null = $t.Wait(-1); $t.Result }
$archivo = Esperar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:CAJA_OCR_IMAGEN)) ([Windows.Storage.StorageFile])
$flujo = Esperar ($archivo.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decodificador = Esperar ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($flujo)) ([Windows.Graphics.Imaging.BitmapDecoder])
$imagen = Esperar ($decodificador.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$motor = $null
if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported([Windows.Globalization.Language]::new('es'))) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('es')) }
if (-not $motor) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $motor) { Write-Output 'SIN-IDIOMA'; exit 3 }
$resultado = Esperar ($motor.RecognizeAsync($imagen)) ([Windows.Media.Ocr.OcrResult])
$alto = [double]$imagen.PixelHeight
$lineas = @(foreach ($l in $resultado.Lines) {
  $primera = $l.Words | Select-Object -First 1
  $r = $primera.BoundingRect
  [pscustomobject]@{ t = [string]$l.Text; x = ([double]$r.X) / $alto; y = ([double]$r.Y) / $alto; h = ([double]$r.Height) / $alto }
})
ConvertTo-Json -InputObject $lineas -Compress
`;

function ejecutar(programa, argumentos, entorno) {
  return new Promise((ok, mal) => {
    execFile(programa, argumentos, { env: { ...process.env, ...entorno }, timeout: 60000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, salida, errores) => {
        if (error) return mal(Object.assign(error, { salida: String(salida || ''), errores: String(errores || '') }));
        ok(String(salida));
      });
  });
}

function paraUsuario(m) { return Object.assign(new Error(m), { paraUsuario: true }); }

/** Junta en una línea los trozos que están a la misma altura (p. ej. "TOTAL" ... "12,50"). */
function agruparLineas(trozos) {
  const orden = trozos.filter((t) => t && t.t).sort((a, b) => a.y - b.y);
  const filas = [];
  for (const t of orden) {
    const centro = t.y + t.h / 2;
    const fila = filas.find((f) => Math.abs(f.centro - centro) < Math.max(f.h, t.h) * 0.6);
    if (fila) fila.trozos.push(t);
    else filas.push({ centro, h: t.h, trozos: [t] });
  }
  return filas.sort((a, b) => a.centro - b.centro)
    .map((f) => f.trozos.sort((a, b) => a.x - b.x).map((t) => t.t.trim()).join('   '))
    .join('\n');
}

function disponible() {
  return process.env.CAJA_OCR_FALSO !== undefined || process.platform === 'darwin' || process.platform === 'win32';
}

/** Lee una imagen (JPEG o PNG en bytes) y devuelve el texto, línea a línea. */
async function leerImagen(bytes) {
  if (process.env.CAJA_OCR_FALSO !== undefined) return process.env.CAJA_OCR_FALSO; // para las pruebas
  if (!disponible()) throw paraUsuario('La lectura rápida solo funciona en Windows y en Mac.');
  const tipo = bytes[0] === 0x89 ? '.png' : '.jpg';
  const ruta = path.join(os.tmpdir(), 'caja-ocr-' + crypto.randomBytes(8).toString('hex') + tipo);
  fs.writeFileSync(ruta, bytes, { mode: 0o600 });
  try {
    let salida;
    if (process.platform === 'darwin') {
      try { salida = await ejecutar('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT_MAC, ruta]); }
      catch (e) { throw Object.assign(paraUsuario('Este Mac no ha podido leer la foto (hace falta macOS 10.15 o más nuevo).'), { detalle: (e.errores || '') + (e.salida || '') }); }
    } else {
      const codificado = Buffer.from(SCRIPT_WINDOWS, 'utf16le').toString('base64');
      try {
        salida = await ejecutar('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', codificado], { CAJA_OCR_IMAGEN: ruta });
      } catch (e) {
        if (/SIN-IDIOMA/.test(e.salida || '')) throw paraUsuario('Windows no tiene instalado el reconocimiento de texto en español. Ve a Configuración → Hora e idioma → Idioma y añade «Español».');
        throw Object.assign(paraUsuario('Windows no ha podido leer la foto.'), { detalle: (e.errores || '') + (e.salida || '') });
      }
    }
    const inicio = salida.indexOf('[');
    const trozos = inicio >= 0 ? JSON.parse(salida.slice(inicio)) : [];
    return agruparLineas(Array.isArray(trozos) ? trozos : [trozos]);
  } finally {
    fs.rmSync(ruta, { force: true });
  }
}

module.exports = { leerImagen, agruparLineas, disponible };
