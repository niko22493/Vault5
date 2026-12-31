# Auditoría de `ps5-react`

[English](ps5-react-audit.md) | **Español**

Revisión hecha el 30 de diciembre de 2026 leyendo el código y la documentación de
[JVK3R/ps5-react](https://github.com/JVK3R/ps5-react) (rama `main`, versión 0.2.0). Ese repositorio
continúa el original de half144, que ya no está disponible. No se ha ejecutado nada en una consola.

## Cómo funciona su vista previa

- Es un programa nativo en C++20 (`native/desktop/`) que abre una ventana con **SDL2** y dibuja con
  **OpenGL 4.1**. React se rasteriza en CPU con el mismo motor que usa la consola.
- **No depende solo de macOS**: también funciona en Linux. En Windows solo se admite dentro de
  **WSL 2** (Ubuntu 24.04), no de forma nativa.
- `npm run dev` recompila y **reinicia** la ventana al guardar. Conserva los `useState` con datos
  simples y el foco, pero no es un hot-reload de React.
- Necesita clang, cmake, SDL2, libcurl, libarchive, OpenSSL y Python 3.12 con Pillow.
- La instalación de paquetes falla siempre en la preview, así que ese flujo no se puede probar.

## Qué aporta la preview de Vault5

| Necesidad                             | Preview nativa | Preview de Vault5         |
| ------------------------------------- | -------------- | ------------------------- |
| Windows sin WSL                       | No             | Sí                        |
| Requisitos                            | Cadena C++     | Node                      |
| Cambios al guardar                    | Reinicia       | Fast Refresh              |
| Simular red, errores e instalación    | No             | Sí                        |
| Motor de dibujo idéntico a la consola | Sí             | **No** (usa el navegador) |

Son complementarias: la web sirve para iterar y la nativa para comprobar el aspecto final. La web
implementa el subconjunto de `@ps5-react/core` que usa la tienda (`packages/ps5-react-web`).

## Límites del runtime que condicionan el código

- No hay `fetch`, `AbortController`, `Proxy`, `ArrayBuffer`, arrays tipados ni objetos `Date`
  (`Date.now()` sí). Tampoco están documentados `URL`, `Intl` ni `crypto`. ESLint prohíbe usarlos en
  `apps/ps5-store/src` y `packages/contracts/src`.
- No hay sombras, filtros ni CSS Grid. La preview avisa por consola si se usa un estilo no admitido.
- El tamaño de letra debe ser un **literal**: las fuentes se convierten a mapa de bits al compilar.
- Solo se incluyen los caracteres ASCII, salvo que `assets.config.js` añada más. Sin ello, las
  tildes y la eñe se dibujarían como `?`.
- `<Image>` no documenta cabeceras, por eso las carátulas usan rutas firmadas con caducidad.
- No hay almacén seguro de credenciales, solo ficheros en el espacio de la aplicación.
- Las respuestas HTTP están limitadas a 4 MiB (1 MiB por defecto), de ahí la paginación.
- Las descargas se detienen al salir de la aplicación. Se reanudan si se vuelven a encolar con el
  mismo destino.

## Integración nativa: qué está documentado y qué falta probar

`Packages.install({ path, name })` admite `.pkg` y `.fpkg` en `/data`, `/mnt/usb*` y `/mnt/ext*`.
Según su documentación:

- necesita un cargador de payloads escuchando en `127.0.0.1:9021`;
- los paquetes falsos necesitan un kernel que los acepte;
- con firmware superior a 11.60, los paquetes falsos de PS5 se instalan pero no arrancan;
- `cancel()` solo deja de informar: la consola termina una instalación ya aceptada.

El propio proyecto indica que esta función no está validada en hardware. Vault5 la deja aislada tras
`FpkgInstallerAdapter`, con los puntos pendientes marcados como `TODO(ps5)`.

## Licencia

`ps5-react` es GPL-3.0-or-later con una cláusula de atribución. La tienda se distribuye combinada con
él, así que Vault5 usa la misma licencia. Quien redistribuya la aplicación compilada debe conservar
la atribución: «PS5 React — created by half144 and PS5 React contributors.»
