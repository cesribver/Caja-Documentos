# DocuBox

App para guardar y ordenar tus documentos: facturas, tickets, contratos, escrituras… Los subes desde el ordenador o haciendo una foto con el móvil, y quedan **cifrados en tu propio ordenador**: solo se abren con tu contraseña. DocuBox crea además un Excel con todo, que se actualiza solo.

Para Mac y Windows, con app para iPhone y Android.

## Descargar

**[Página de descarga](https://github.com/cesribver/Caja-Documentos/releases/latest)**: ahí están los instaladores y las dos guías:

- [Guía de instalación (PDF)](https://github.com/cesribver/Caja-Documentos/releases/latest/download/DocuBox-Guia-de-instalacion.pdf)
- [Guía de uso (PDF)](https://github.com/cesribver/Caja-Documentos/releases/latest/download/DocuBox-Guia-de-uso.pdf)

## Seguridad, en pocas palabras

- Cada documento se cifra en tu ordenador (`tweetnacl`: X25519 + XSalsa20-Poly1305). La clave se guarda cerrada con tu contraseña y, aparte, con el código de la hoja de rescate. Ni la contraseña ni el código se guardan en ningún sitio.
- Lo que envías desde el móvil viaja por tu Proton Drive y se borra de ahí cuando DocuBox lo recoge.
- El Excel **no** está cifrado, para poder abrirlo con Excel: lleva los datos de los documentos (fechas, nombres, importes), nunca los documentos.

## Para desarrolladores

```bash
npm install
npm start          # abre la app de escritorio (Electron)
npm test           # pruebas (las de pantalla necesitan Playwright)
npm run dist       # crea el instalador
```

`src/` (app de escritorio y servidor local), `public/app/` (pantallas del ordenador), `public/m/` (app del móvil), `public/shared/` (apartados, casillas y formato cifrado, comunes a los dos).
