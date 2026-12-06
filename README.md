# Caja Documentos

Guarda tus facturas y tickets al momento, haciendo una foto con el móvil. Todo queda **cifrado (cerrado con candado) en tu propio ordenador** y solo se abre con tu contraseña.

Proyecto gratuito y sin ánimo de lucro.

## Cómo funciona

1. **En el ordenador** instalas Caja Documentos. La primera vez eliges una contraseña y el programa te da una **hoja de rescate** para imprimir (sirve para recuperar todo si olvidas la contraseña).
2. Pulsas **«📱 Conectar el móvil»** y escaneas el código QR con la cámara del móvil (los dos en la misma wifi).
3. En el móvil pulsas **«Hacer foto»**, eliges qué es (factura recibida, factura emitida, ticket u otro) y **Guardar**. La foto se convierte en PDF y se cierra con candado **en el propio móvil**, antes de enviarse.
4. El móvil muestra **«⏳ Pendiente»** y, cuando llega, **«✅ Guardado en tu ordenador»**.

Los documentos se guardan en `Documentos/Caja Documentos/AÑO/TRIMESTRE/` y se ven desde el programa. En esa misma carpeta está **«Resumen de documentos.xlsx»**, un Excel con la lista de todos los documentos que se actualiza solo cada vez que llega uno.

> **Copia de seguridad:** copia la carpeta entera «Caja Documentos» (por ejemplo, a un USB). Con esa copia y tu contraseña (o la hoja de rescate) lo recuperas todo en otro ordenador.

## Descargar

Mientras no haya página de descargas: en la pestaña **Actions** de este repositorio, abre la última ejecución de «Instaladores» y descarga `Caja-Documentos-Windows` o `Caja-Documentos-macOS`.

El programa no está firmado (cuesta dinero y el proyecto es gratuito), así que el ordenador avisará:

- **Windows:** «Windows protegió su PC» → pulsa **Más información** → **Ejecutar de todas formas**. Después, si pregunta por la red, pulsa **Permitir** (es para que el móvil pueda enviar los documentos).
- **Mac:** abre el programa con **clic derecho → Abrir → Abrir**. Si no deja, ve a **Ajustes del Sistema → Privacidad y seguridad → Abrir igualmente**.

## Seguridad, en pocas palabras

- Cada documento se cifra con la clave pública del ordenador (sobres sellados de NaCl / `tweetnacl`: X25519 + XSalsa20-Poly1305). La clave secreta se guarda cerrada con tu contraseña (scrypt) y, aparte, con el código de rescate. Ni la contraseña ni el código se guardan en ningún sitio.
- El móvil solo tiene la clave pública: puede cerrar sobres, pero no abrirlos. Lo pendiente en el móvil ya está cifrado.
- El emparejamiento usa un código QR de un solo uso que caduca en 10 minutos.
- El Excel de resumen **no** está cifrado (para poder abrirlo con Excel): contiene fechas, tipos y nombres de los documentos, nunca su contenido.

## Limitaciones de esta primera versión

- El móvil necesita estar en la misma wifi que el ordenador, con Caja Documentos abierto. Si no, el documento espera en el móvil como «Pendiente», pero la página tiene que seguir abierta.
- Si el ordenador cambia de dirección en la wifi, hay que volver a escanear el QR.
- Todavía no hay: copia cifrada en la nube, acceso con huella o cara, ni lectura automática con IA.

## Para desarrolladores

```bash
npm install
npm start          # abre la app de escritorio (Electron)
npm run dev        # sin Electron: muestra la dirección del panel para abrirla en el navegador
npm test           # pruebas (la completa necesita Playwright)
npm run dist       # crea el instalador
```

Estructura: `src/` (app de escritorio y servidor local), `public/app/` (pantallas del ordenador), `public/m/` (web del móvil), `public/shared/caja-formato.js` (formato cifrado, común a los dos).
