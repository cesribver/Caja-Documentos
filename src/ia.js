'use strict';
/*
 * Lectura automática de facturas y tickets con IA (opcional).
 *
 * - "local":  Ollama en este ordenador (gratis y privado). Solo lee fotos.
 * - "claude": Anthropic (SDK oficial).  - "openai": ChatGPT.  - "gemini": Google.
 * Con las de internet, el documento se envía a esa empresa para leerlo.
 */
const Anthropic = require('@anthropic-ai/sdk');
const fs = require('fs');
const path = require('path');
const OCR = require('./ocr');
const Reglas = require('./reglas');

const PROVEEDORES = {
  rapida: { nombre: 'Lectura rápida', modelo: '' },
  local: { nombre: 'IA en este ordenador (Ollama)', modelo: 'gemma4' },
  claude: { nombre: 'Claude (Anthropic)', modelo: 'claude-opus-5-5', claves: 'https://platform.claude.com/settings/keys' },
  openai: { nombre: 'ChatGPT (OpenAI)', modelo: 'gpt-6.2-astra', claves: 'https://platform.openai.com/api-keys' },
  gemini: { nombre: 'Gemini (Google)', modelo: 'gemini-4-hydrogen', claves: 'https://aistudio.google.com/apikey' }
};

const OLLAMA = process.env.CAJA_OLLAMA_URL || 'http://127.0.0.1:11434';

const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    tipo: { type: 'string', enum: ['factura-recibida', 'ticket', 'otro'], description: 'factura-recibida si es una factura, ticket si es un ticket o factura simplificada' },
    fecha: { type: 'string', description: 'Fecha del documento en formato AAAA-MM-DD, o cadena vacía' },
    proveedor: { type: 'string', description: 'Quién emite el documento y cobra (tienda, empresa, profesional)' },
    concepto: { type: 'string', description: 'Qué se ha pagado, en 2-5 palabras (p. ej. "Gasolina", "Material de oficina")' },
    descripcion: { type: 'string', description: 'Descripción breve de lo comprado o del servicio, o cadena vacía' },
    categoria: { type: 'string', description: 'Una de las categorías de la lista que te dan, escrita igual, o cadena vacía si ninguna encaja' },
    numero: { type: 'string', description: 'Número de factura o de ticket, o cadena vacía' },
    base: { type: 'string', description: 'Importe sin IVA (base imponible) en euros con punto decimal, o cadena vacía' },
    ivaPct: { type: 'string', description: 'Porcentaje de IVA (p. ej. 21), o cadena vacía' },
    importe: { type: 'string', description: 'Importe total pagado en euros, con punto decimal (ej. 123.45), o cadena vacía' },
    pagoTipo: { type: 'string', enum: ['', 'efectivo', 'tarjeta', 'transferencia', 'bizum', 'domiciliacion', 'otro'], description: 'Cómo se pagó, si aparece' },
    ultimos4: { type: 'string', description: 'Los 4 últimos números de la tarjeta si aparecen (p. ej. en ****1234), o cadena vacía' }
  },
  required: ['tipo', 'fecha', 'proveedor', 'concepto', 'descripcion', 'categoria', 'numero', 'base', 'ivaPct', 'importe', 'pagoTipo', 'ultimos4']
};

function instrucciones(categorias) {
  return 'Eres un asistente que lee facturas, tickets y justificantes de gastos españoles. Extrae los datos del documento adjunto. ' +
    'Si un dato no aparece, deja la cadena vacía; no te lo inventes. Los importes, con punto decimal y sin símbolo de euro. ' +
    (categorias && categorias.length ? 'Categorías posibles: ' + categorias.join(', ') + '. ' : '') +
    'Responde solo con el JSON pedido.';
}

function sacarJSON(texto) {
  const m = /\{[\s\S]*\}/.exec(texto || '');
  if (!m) throw new Error('La IA no ha devuelto datos');
  return JSON.parse(m[0]);
}

function numero(v) {
  if (v === null || v === undefined || v === '') return null;
  let t = String(v).replace(/[^\d,.-]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); // formato español 1.234,56
  const n = typeof v === 'number' ? v : Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** Deja los datos leídos limpios y con el formato de la app. */
function limpiarCampos(d) {
  const texto = (v, n) => String(v || '').slice(0, n);
  return {
    tipo: ESQUEMA.properties.tipo.enum.includes(d.tipo) ? d.tipo : undefined,
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(d.fecha || '') ? d.fecha : undefined,
    proveedor: texto(d.proveedor, 160),
    concepto: texto(d.concepto, 160),
    descripcion: texto(d.descripcion, 1000),
    categoria: texto(d.categoria, 60),
    numero: texto(d.numero, 60),
    base: numero(d.base),
    ivaPct: numero(d.ivaPct),
    importe: numero(d.importe),
    pagoTipo: ESQUEMA.properties.pagoTipo.enum.includes(d.pagoTipo) ? d.pagoTipo : '',
    ultimos4: /^\d{4}$/.test(String(d.ultimos4 || '')) ? String(d.ultimos4) : ''
  };
}

/** Saca las fotos (JPEG) de un PDF hecho con el móvil, para la IA local. */
function jpegsDePdf(pdf) {
  const buf = Buffer.from(pdf);
  const salida = [];
  let pos = 0;
  while ((pos = buf.indexOf('/DCTDecode', pos)) !== -1) {
    const inicio = buf.indexOf('stream\n', pos);
    if (inicio === -1) break;
    const fin = buf.indexOf('\nendstream', inicio);
    if (fin === -1) break;
    salida.push(buf.subarray(inicio + 7, fin).toString('base64'));
    pos = fin;
  }
  return salida;
}

async function pedirJSON(url, opciones, quien) {
  let r;
  try {
    r = await fetch(url, { ...opciones, signal: AbortSignal.timeout(180000) });
  } catch (e) {
    throw paraUsuario(quien === 'local'
      ? 'No encuentro la IA de este ordenador. ¿Está instalado y abierto Ollama?'
      : 'No hay conexión con la IA. Revisa internet.');
  }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw paraUsuario('La clave de acceso no es válida.');
  if (r.status === 429) throw paraUsuario('La IA está ocupada o se ha acabado el saldo. Prueba más tarde.');
  if (!r.ok) throw paraUsuario('La IA ha dado un error: ' + ((d.error && (d.error.message || d.error)) || r.status));
  return d;
}

function paraUsuario(mensaje) { return Object.assign(new Error(mensaje), { paraUsuario: true }); }

/**
 * Lee un documento.  doc = { bytes: Uint8Array, mime }  ->  campos limpios
 * config = { proveedor, modelo, clave, nifPropio, categorias }
 */
async function leerDocumento(config, doc) {
  const { proveedor, clave } = config;
  const modelo = config.modelo || PROVEEDORES[proveedor].modelo;
  const b64 = Buffer.from(doc.bytes).toString('base64');
  const esPdf = doc.mime === 'application/pdf';
  const texto = instrucciones(config.categorias);

  if (proveedor === 'claude') {
    const cliente = new Anthropic({ apiKey: clave, baseURL: process.env.CAJA_CLAUDE_URL || undefined, maxRetries: 2 });
    const adjunto = esPdf
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } }
      : { type: 'image', source: { type: 'base64', media_type: doc.mime, data: b64 } };
    try {
      const respuesta = await cliente.messages.create({
        model: modelo,
        max_tokens: 4000,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
        messages: [{ role: 'user', content: [adjunto, { type: 'text', text: texto }] }]
      });
      if (respuesta.stop_reason === 'refusal') throw paraUsuario('La IA no ha querido leer este documento.');
      const bloque = respuesta.content.find((b) => b.type === 'text');
      return limpiarCampos(sacarJSON(bloque && bloque.text));
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw paraUsuario('La clave de acceso no es válida.');
      if (e instanceof Anthropic.RateLimitError) throw paraUsuario('La IA está ocupada o se ha acabado el saldo. Prueba más tarde.');
      if (e instanceof Anthropic.APIConnectionError) throw paraUsuario('No hay conexión con la IA. Revisa internet.');
      if (e instanceof Anthropic.APIError) throw paraUsuario('La IA ha dado un error: ' + e.message);
      throw e;
    }
  }

  if (proveedor === 'openai') {
    const adjunto = esPdf
      ? { type: 'input_file', filename: 'documento.pdf', file_data: 'data:application/pdf;base64,' + b64 }
      : { type: 'input_image', image_url: `data:${doc.mime};base64,${b64}` };
    const d = await pedirJSON((process.env.CAJA_OPENAI_URL || 'https://api.openai.com') + '/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + clave },
      body: JSON.stringify({
        model: modelo,
        input: [{ role: 'user', content: [adjunto, { type: 'input_text', text: texto }] }],
        text: { format: { type: 'json_schema', name: 'documento', schema: ESQUEMA, strict: true } }
      })
    }, proveedor);
    const textoSalida = d.output_text || (d.output || []).flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
    return limpiarCampos(sacarJSON(textoSalida));
  }

  if (proveedor === 'gemini') {
    const d = await pedirJSON(`${process.env.CAJA_GEMINI_URL || 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: doc.mime, data: b64 } }, { text: texto }] }],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: ESQUEMA }
      })
    }, proveedor);
    const partes = (((d.candidates || [])[0] || {}).content || {}).parts || [];
    return limpiarCampos(sacarJSON(partes.map((p) => p.text || '').join('')));
  }

  if (proveedor === 'rapida') {
    const imagenes = esPdf ? jpegsDePdf(doc.bytes).map((b) => Buffer.from(b, 'base64'))
      : (doc.mime === 'image/jpeg' || doc.mime === 'image/png' ? [Buffer.from(doc.bytes)] : []);
    if (!imagenes.length) throw paraUsuario('La lectura rápida solo puede leer fotos, no este PDF. Rellena los datos a mano.');
    const textos = [];
    for (const img of imagenes.slice(0, 4)) textos.push(await OCR.leerImagen(img));
    const texto = textos.join('\n');
    if (!texto.trim()) throw paraUsuario('No se ve texto en la foto. ¿Está borrosa? Rellena los datos a mano.');
    return limpiarCampos(Reglas.extraer(texto, config.nifPropio));
  }

  if (proveedor === 'local') {
    const imagenes = esPdf ? jpegsDePdf(doc.bytes) : (doc.mime === 'image/jpeg' || doc.mime === 'image/png' ? [b64] : []);
    if (!imagenes.length) throw paraUsuario('La IA de este ordenador solo puede leer fotos, no este PDF. Rellena los datos a mano.');
    const d = await pedirJSON(OLLAMA + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelo, stream: false, format: ESQUEMA, options: { temperature: 0 },
        messages: [{ role: 'user', content: texto, images: imagenes.slice(0, 4) }]
      })
    }, proveedor);
    return limpiarCampos(sacarJSON(d.message && d.message.content));
  }

  throw paraUsuario('No hay ninguna IA elegida.');
}

/** Botón "Probar": una petición pequeñita para comprobar que la clave funciona. */
async function probar(config) {
  if (config.proveedor === 'rapida') {
    if (!OCR.disponible()) throw paraUsuario('La lectura rápida solo funciona en Windows y en Mac.');
    const texto = await OCR.leerImagen(fs.readFileSync(path.join(__dirname, 'muestra-ocr.png')));
    if (!/total/i.test(texto)) throw paraUsuario('El ordenador no ha podido leer el texto de prueba.');
    return true;
  }
  if (config.proveedor === 'local') return estadoLocal(config.modelo).then((e) => {
    if (!e.instalada) throw paraUsuario('No encuentro Ollama en este ordenador. Instálalo y ábrelo.');
    if (!e.modeloListo) throw paraUsuario('Falta descargar el modelo. Pulsa «Preparar la IA».');
    return true;
  });
  // Una imagen blanca de 1x1 basta para comprobar la clave y el modelo.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
  await leerDocumento(config, { bytes: png, mime: 'image/png' });
  return true;
}

// ----------------------------- IA local (Ollama) -----------------------------
async function estadoLocal(modelo) {
  modelo = modelo || PROVEEDORES.local.modelo;
  try {
    const r = await fetch(OLLAMA + '/api/tags', { signal: AbortSignal.timeout(3000) });
    const d = await r.json();
    const nombres = (d.models || []).map((m) => m.name || m.model || '');
    return { instalada: true, modeloListo: nombres.some((n) => n === modelo || n.startsWith(modelo + ':')) };
  } catch {
    return { instalada: false, modeloListo: false };
  }
}

/** Descarga el modelo en Ollama. alAvanzar(0..100) */
async function prepararLocal(modelo, alAvanzar) {
  const r = await fetch(OLLAMA + '/api/pull', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelo || PROVEEDORES.local.modelo, stream: true })
  });
  if (!r.ok || !r.body) throw paraUsuario('No se ha podido descargar la IA.');
  const lector = r.body.getReader();
  const dec = new TextDecoder();
  let resto = '';
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    resto += dec.decode(value, { stream: true });
    const lineas = resto.split('\n');
    resto = lineas.pop();
    for (const l of lineas) {
      if (!l.trim()) continue;
      const e = JSON.parse(l);
      if (e.error) throw paraUsuario('No se ha podido descargar la IA: ' + e.error);
      if (e.total && e.completed) alAvanzar(Math.floor((e.completed / e.total) * 100));
      if (e.status === 'success') alAvanzar(100);
    }
  }
}

module.exports = { PROVEEDORES, leerDocumento, probar, estadoLocal, prepararLocal, limpiarCampos, jpegsDePdf };
