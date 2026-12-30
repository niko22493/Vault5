# Integración con la PS5

La tienda está escrita contra la API documentada de [ps5-react](https://github.com/JVK3R/ps5-react)
0.2.0. La versión 0.1.0 se ha probado en una consola con **firmware 14.23, kstuff y ShadowMount+**:
arranca, se empareja con el servidor, descarga e instala un paquete pequeño de PS4. Esta página explica
cómo compilarla y qué falta por comprobar.

Si solo quieres usarla, no hace falta compilar: descarga el ZIP de la
[última versión](https://github.com/niko22493/Vault5/releases/latest) y sigue desde
[Probar en la consola](#probar-en-la-consola). GitHub Actions lo compila con el mismo script que se
describe aquí.

## Preparar ps5-react

Hace falta Linux, macOS o WSL 2. Estos pasos son para Ubuntu 24.04, el sistema que usa la CI de
ps5-react. En Windows, instala antes Ubuntu desde un PowerShell de administrador y reinicia:

```powershell
wsl --install -d Ubuntu-24.04
```

Después, desde la carpeta de Vault5, este script hace todo lo que sigue y deja en `dist/ps5` Vault5 y
el ejemplo de ps5-react. Pide tu contraseña de Linux para instalar los paquetes de Ubuntu:

```powershell
wsl -d Ubuntu-24.04 -- bash scripts/compilar-ps5.sh
```

El script compila la versión de Vault5 publicada en GitHub, no los cambios locales sin subir.

Para hacerlo a mano, dentro de Ubuntu, instala [Node.js](https://nodejs.org) 24 o posterior (el de Ubuntu es más antiguo) y
las herramientas de compilación:

```sh
sudo apt update
sudo apt install python3 python3-venv git cmake clang-18 lld-18 llvm-18 nasm zstd unzip zip \
  libsdl2-dev libcurl4-openssl-dev libarchive-dev libarchive-tools liblzma-dev libssl-dev zlib1g-dev
```

Clona Vault5 en tu carpeta de Linux (`~`), no en `/mnt/c`, donde compilar es mucho más lento:

```sh
export PATH="/usr/lib/llvm-18/bin:$PATH"   # ps5-react busca clang++ sin sufijo
git clone https://github.com/niko22493/Vault5.git ~/vault5
cd ~/vault5
npm ci
git clone https://github.com/JVK3R/ps5-react.git ../ps5-react
python3 -m venv ../ps5-react/.venv
source ../ps5-react/.venv/bin/activate
python3 -m pip install -r ../ps5-react/requirements.txt
npm ci --prefix ../ps5-react
npm run doctor --prefix ../ps5-react
```

Deja ps5-react fuera de la carpeta de Vault5: dentro, encontraría el `esbuild` de Vault5 y no
compilaría. El último comando avisa si falta algo. En cada terminal nueva, repite el `export` y el `source` antes de compilar. Si
tienes ps5-react en otra carpeta, indícala con `VAULT5_PS5_REACT_DIR`.

## Vista previa nativa

```sh
npm run native:preview -w @vault5/ps5-store
```

Dibuja con el mismo motor que la consola. Sirve para comprobar tipografía, tildes y márgenes. La
instalación de paquetes siempre falla en ella; ese flujo se prueba con `npm run preview`.

## Compilar para la consola

```sh
npm run native:build -w @vault5/ps5-store
```

ps5-react descarga la versión fijada del PS5 Payload SDK y deja el resultado en
`../ps5-react/dist`: la carpeta `PPSA99105` y un `PPSA99105.zip` con lo mismo.

### Firmware posterior al 13.60

El SDK 0.42 que descarga ps5-react no reconoce firmwares posteriores al 13.60: los componentes que dan
acceso a la red, al disco y al instalador fallarían al arrancar. El script usa la revisión `dfcd88c` del
SDK, que llega hasta el 14.42. Si compilas a mano, indica la carpeta de un SDK compatible en
`PS5_PAYLOAD_SDK`. Que el SDK reconozca un firmware no garantiza que todo funcione en él.

## Probar en la consola

**Qué necesita la consola.** Un entorno homebrew ya activo, con un cargador de ELF escuchando en el
puerto 9021. La aplicación lo usa desde el arranque para acceder a la red y al disco, no solo al
instalar. ps5-react solo documenta pruebas con firmware 13.60, kstuff y ShadowMount.

1. Prueba antes el ejemplo de ps5-react, `PPSA99053`, con estos mismos pasos. Si no abre, el problema
   está en la consola o en el cargador, no en Vault5.
2. Copia la carpeta `PPSA99105` completa a `/data/homebrew/PPSA99105/`. No la conviertas en PKG. La
   documentación de ps5-react propone PS5Upload o el método que admita tu cargador.
3. Regístrala y ábrela como indique tu cargador. ps5-react no detalla este paso.
4. Avanza en este orden y para en el primer fallo, que así queda localizado:

   | Prueba                                  | Qué confirma                         |
   | --------------------------------------- | ------------------------------------ |
   | Se abre y se ven bien las tildes        | Compilación, fuentes y registro      |
   | Responden cruceta, botones, L1, R1 y L2 | Mando y foco                         |
   | Encuentra el servidor y lo empareja     | Red, teclado y permisos de disco     |
   | Descubrir muestra carátulas             | API e imágenes                       |
   | Descarga un paquete pequeño             | Escritura en `/data/vault5/packages` |
   | Cierra y abre: el servidor sigue ahí    | Datos guardados                      |
   | Instala ese paquete                     | `Packages.install` y el cargador     |

ps5-react no documenta dónde quedan los registros de la aplicación. Anota el mensaje en pantalla y
mira a la vez los del servidor con `docker compose logs -f vault5`: muestran si la consola llegó a
conectar.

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

- [x] La aplicación arranca, se conecta, descarga e instala un paquete pequeño de PS4 (0.1.0, firmware
      14.23, kstuff y ShadowMount+). Confirma también `setTimeout` y la escritura en
      `/data/vault5/packages`.
- [ ] El diseño nuevo (0.2.0): negrita, degradados, anillo de foco, carruseles y capturas a pantalla
      completa.
- [ ] Paquetes grandes, de varios GB.
- [ ] HTTPS acepta el certificado de tu dominio.
- [ ] Qué devuelve `Downloads` al fallar por red, por espacio o por hash (`downloader.ts`).
- [ ] Una descarga cortada continúa donde estaba, también después de cerrar la aplicación.
- [ ] Qué error da `Packages.install` sin un cargador en `127.0.0.1:9021` (`native.ts`).
- [ ] El paquete se puede borrar al recibir `completed`.
- [ ] Qué paquetes acepta cada firmware. Según ps5-react, los falsos de PS5 se instalan pero no
      arrancan por encima de 11.60.

Una instalación que la consola ya ha aceptado no se puede cancelar: por eso la cola solo ofrece
**Cancelar** durante la descarga.
