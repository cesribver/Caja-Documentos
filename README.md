# Caja Documentos

Guarda tus facturas y tickets al momento, haciendo una foto con el móvil. Todo queda **cifrado (cerrado con candado) en tu propio ordenador** y solo se abre con tu contraseña.

Proyecto gratuito y sin ánimo de lucro.

## Cómo funciona

1. **En el ordenador** instalas Caja Documentos. La primera vez eliges una contraseña y el programa te da una **hoja de rescate** para imprimir (sirve para recuperar todo si olvidas la contraseña).
2. Pulsas **«📱 Conectar el móvil»** y escaneas el código QR con la cámara del móvil (los dos en la misma wifi).
3. El móvil te enseña cómo **poner el icono de Caja Documentos en la pantalla de inicio** (en iPhone: Compartir ⬆️ → «Añadir a pantalla de inicio»; en Android: menú ⋮ → «Añadir a pantalla de inicio»). A partir de ahí lo abres desde el icono.
4. En el móvil pulsas **«Hacer foto»**, eliges el **proyecto** y qué es (factura, ticket u otro), y **Guardar**. Si quieres, rellenas ahí mismo proveedor, concepto, categoría, método de pago e importe. La foto se convierte en PDF y se cierra con candado **en el propio móvil**, antes de enviarse.
5. El móvil muestra **«⏳ Pendiente»** y, cuando llega, **«✅ Guardado en tu ordenador»**.

## Los datos de cada factura: a mano o con IA

La app es para **gastos**. Cada documento tiene estas casillas: Proveedor, Concepto, Descripción, Categoría, Nº de factura, Método de pago, Importe sin IVA, IVA (%), Importe total y Notas. Con dos de los tres importes (sin IVA, % de IVA, total) la app calcula el tercero. Para añadir casillas nuevas basta con tocar `public/shared/campos.js`.

En **🗂️ Proyectos y pagos** creas, renombras y borras tus **proyectos o empresas** (cada uno con su carpeta y su hoja en el Excel), tus **métodos de pago** (efectivo, transferencia, Bizum, domiciliación y las tarjetas que quieras, cada una con su nombre, por ejemplo «Visa BBVA») y tus **categorías**. De las tarjetas solo se guardan los **4 últimos números**, nunca el número entero; si el ticket dice `****1234`, la app propone esa tarjeta.

**Excel en Proton Drive:** pulsa «☁️ Guardar una copia del Excel en Proton Drive u otra nube» (abajo en la pantalla principal). La app busca Proton Drive (y Google Drive, OneDrive, Dropbox o iCloud) en el ordenador y deja ahí una copia del Excel en la carpeta «Caja Documentos», que se actualiza sola. También puedes elegir cualquier otra carpeta. Proton Drive se descarga en https://proton.me/drive/download.

**Ver el documento desde el Excel:** la primera columna de cada fila es un enlace «📄 Ver» (`http://127.0.0.1:47801/ver/ID`, con la fórmula HIPERVINCULO). Al pulsarlo en el ordenador donde está la app, con la app abierta, Caja Documentos enseña la factura y sus otros documentos (y pide la contraseña si está cerrada). Funciona en Excel, Numbers, LibreOffice y en el navegador (también en la web de Proton Drive en ese ordenador). Desde el móvil u otro ordenador no, porque los documentos solo se abren con tu llave.

Al abrir el programa ves **Mis proyectos**, una tarjeta por proyecto con cuántos documentos tiene, cuánto suman y cuántos faltan por completar. Al entrar en uno aparecen todos sus documentos.

Cada gasto puede llevar **otros documentos** además de la factura o el ticket (contrato, presupuesto, datos del proveedor…), desde el móvil («📎 Añadir otro documento») o desde el ordenador (en ✏️ Datos, o eligiendo varios archivos y marcando «Todos son del mismo gasto»). Van cifrados en la carpeta `ID.adjuntos`, junto al documento principal, y se mueven con él.

La primera vez, el programa pregunta cómo quieres rellenar los datos (se puede cambiar en **⚙️ Ajustes**):

- **⚡ Lectura rápida (recomendada):** el ordenador lee la foto con el lector de texto que ya trae (Windows o Mac), sin instalar nada y sin enviar nada a internet. Saca fecha, proveedor, número, importes y método de pago (y la tarjeta, si salen sus 4 últimos números). **Lo que no consigue leer lo marca en rojo** («⚠️ Falta: …») para que lo rellenes tú.
- **✍️ A mano:** los escribes en el móvil al hacer la foto (es opcional) o después, en el ordenador, con **✏️ Datos**.
- **🖥️ IA en este ordenador:** gratis y privada. Usa [Ollama](https://ollama.com); el asistente te guía para instalarlo y descarga la IA con un clic. Necesita un ordenador potente y solo lee fotos.
- **🌐 IA en internet (Claude, ChatGPT o Gemini):** el asistente te lleva a la página para crear tu clave de acceso y la comprueba con el botón **Probar**. Cuesta céntimos por factura y los pagas tú a esa empresa. **El documento se envía a esa empresa para leerlo.** La clave se guarda cifrada.

Con lectura rápida o IA, cada documento nuevo se lee solo al llegar al ordenador (también la fecha y el tipo, si no los elegiste en el móvil). Siempre puedes corregir los datos con **✏️ Datos**.

Los documentos se guardan en `Documentos/Caja Documentos/PROYECTO/AÑO/TRIMESTRE/` y se ven desde el programa. En esa misma carpeta está **«Resumen de documentos.xlsx»**, un Excel que se actualiza solo cada vez que llega o cambia un documento: **una hoja por proyecto** con todas las casillas, y una hoja **«Resumen»** con los gastos por proyecto y trimestre (sin IVA, IVA y total), por método de pago y por categoría.

> **Copia de seguridad:** copia la carpeta entera «Caja Documentos» (por ejemplo, a un USB). Con esa copia y tu contraseña (o la hoja de rescate) lo recuperas todo en otro ordenador.

## Descargar

Mientras no haya página de descargas: en la pestaña **Actions** de este repositorio, abre la última ejecución de «Instaladores» y descarga `Caja-Documentos-Windows` o `Caja-Documentos-macOS`.

El programa no está firmado (cuesta dinero y el proyecto es gratuito), así que el ordenador avisará:

- **Windows:** «Windows protegió su PC» → pulsa **Más información** → **Ejecutar de todas formas**. Después, si pregunta por la red, pulsa **Permitir** (es para que el móvil pueda enviar los documentos).
- **Mac:**
  1. Abre el archivo `.dmg` y arrastra **Caja Documentos** a la carpeta **Aplicaciones**.
  2. Abre **Caja Documentos** desde Aplicaciones. Saldrá un aviso de que no se puede comprobar el programa: pulsa **Aceptar** (o **Hecho**).
  3. Abre el menú  → **Ajustes del Sistema** → **Privacidad y seguridad**. Baja hasta el final y, junto a «Se ha bloqueado Caja Documentos», pulsa **Abrir igualmente**. Escribe la contraseña del Mac si la pide.
  4. Vuelve a abrir Caja Documentos y pulsa **Abrir**. Solo hay que hacerlo la primera vez.
  5. Si pregunta si quieres permitir conexiones de red, pulsa **Permitir** (es para el móvil).

  ¿Te dice que **«está dañado y no se puede abrir»**? Pasa con versiones antiguas del instalador. Descarga la más reciente; si sigue saliendo, abre la app **Terminal** (está en Aplicaciones → Utilidades), copia esta línea, pégala y pulsa Intro:

  ```
  xattr -cr "/Applications/Caja Documentos.app"
  ```

  Después vuelve al paso 2.

  ¿Qué versión descargar? Menú  → **Acerca de este Mac**: si pone «Apple M1/M2/M3/M4…», usa el archivo **arm64**; si pone «Intel», usa el **x64**.

## Seguridad, en pocas palabras

- Cada documento se cifra con la clave pública del ordenador (sobres sellados de NaCl / `tweetnacl`: X25519 + XSalsa20-Poly1305). La clave secreta se guarda cerrada con tu contraseña (scrypt) y, aparte, con el código de rescate. Ni la contraseña ni el código se guardan en ningún sitio.
- El móvil solo tiene la clave pública: puede cerrar sobres, pero no abrirlos. Lo pendiente en el móvil ya está cifrado.
- El emparejamiento usa un código QR de un solo uso que caduca en 10 minutos.
- El Excel de resumen **no** está cifrado (para poder abrirlo con Excel): contiene fechas, tipos, nombres e importes de los documentos, nunca el documento en sí.
- Con la IA en internet, el documento sale de tu ordenador hacia la empresa que elijas. Con «a mano» o con la IA de este ordenador, no sale nada.

## Limitaciones de esta primera versión

- El móvil necesita estar en la misma wifi que el ordenador, con Caja Documentos abierto. Si no, el documento espera en el móvil como «Pendiente», pero la página tiene que seguir abierta.
- Si el ordenador cambia de dirección en la wifi, hay que volver a escanear el QR.
- Todavía no hay: copia cifrada en la nube ni acceso con huella o cara.
- Los nombres de modelo de cada IA vienen ya puestos y se pueden cambiar en «Opciones avanzadas».

## Para desarrolladores

```bash
npm install
npm start          # abre la app de escritorio (Electron)
npm run dev        # sin Electron: muestra la dirección del panel para abrirla en el navegador
npm test           # pruebas (la completa necesita Playwright)
npm run dist       # crea el instalador
```

Estructura: `src/` (app de escritorio y servidor local), `public/app/` (pantallas del ordenador), `public/m/` (web del móvil), `public/shared/caja-formato.js` (formato cifrado, común a los dos).
