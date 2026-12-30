# Integración con la PS5

La tienda está escrita contra la API documentada de [ps5-react](https://github.com/JVK3R/ps5-react)
0.2.0. **No se ha compilado con su cadena de herramientas ni se ha ejecutado en una consola.** Esta
página explica cómo hacerlo y qué hay que comprobar.

## Preparar ps5-react

Hace falta macOS, Linux o WSL 2, con los requisitos que indica su README (clang, cmake, SDL2 y Python
3.12, entre otros). En la raíz de Vault5:

```sh
npm ci
git clone https://github.com/JVK3R/ps5-react vendor/ps5-react
```

Sigue después sus instrucciones de instalación dentro de `vendor/ps5-react`. Si lo tienes en otra
carpeta, indícala con `VAULT5_PS5_REACT_DIR`.

## Vista previa nativa

```sh
npm run native:preview -w @vault5/ps5-store
```

Dibuja con el mismo motor que la consola. Sirve para comprobar tipografía, tildes y márgenes. La
instalación de paquetes siempre falla en ella; ese flujo se prueba con `npm run preview`.

## Compilar para la consola

Necesita además el PS5 Payload SDK, cuya ruta se indica en `PS5_PAYLOAD_SDK`:

```sh
npm run native:build -w @vault5/ps5-store
```

Primero se genera `apps/ps5-store/dist-ps5` (código, fuentes y `app.json`) y luego ps5-react deja la
aplicación en `dist/PPSA99105/`, dentro de su carpeta. Según su documentación, se copia a
`/data/homebrew/PPSA99105/`.

## Cambiar el instalador

La cola solo conoce `FpkgInstallerAdapter`
([types.ts](../apps/ps5-store/src/installer/types.ts)):

| Adaptador                | Dónde se usa | Qué hace                                         |
| ------------------------ | ------------ | ------------------------------------------------ |
| `NativePackageInstaller` | Consola      | Llama a `Packages.install` de ps5-react          |
| `MockInstaller`          | Preview      | Simula éxito, fallo, falta de cargador o jugable |

Para usar otro payload, escribe una clase que implemente la interfaz y elígela en
[main.tsx](../apps/ps5-store/src/main.tsx). El adaptador recibe un paquete completo y ya verificado.
Debe devolver `completed` solo cuando el fichero se pueda borrar; ante la duda, `playable`.

## Pendiente de comprobar en hardware

Los que afectan a un fichero concreto lo indican y tienen ahí un `TODO(ps5)`. Al probarlos, anota modelo, firmware y cargador.

- [ ] La aplicación arranca, se ven las tildes y responden todos los botones.
- [ ] Existe `setTimeout` (`services.ts`).
- [ ] Se puede escribir en `/data/vault5/packages`, donde se guardan las descargas.
- [ ] HTTPS acepta el certificado de tu dominio.
- [ ] Qué devuelve `Downloads` al fallar por red, por espacio o por hash (`downloader.ts`).
- [ ] Una descarga cortada continúa donde estaba, también después de cerrar la aplicación.
- [ ] Qué error da `Packages.install` sin un cargador en `127.0.0.1:9021` (`native.ts`).
- [ ] El paquete se puede borrar al recibir `completed`.
- [ ] Qué paquetes acepta cada firmware. Según ps5-react, los falsos de PS5 se instalan pero no
      arrancan por encima de 11.60.

Una instalación que la consola ya ha aceptado no se puede cancelar: por eso la cola solo ofrece
**Cancelar** durante la descarga.
