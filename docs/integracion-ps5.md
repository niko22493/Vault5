# Integración con la PS5

[English](ps5-integration.md) | **Español**

La tienda está escrita contra la API documentada de [ps5-react](https://github.com/JVK3R/ps5-react)
0.2.0. La versión 0.1.0 se ha probado en una consola con **firmware 14.23, kstuff y ShadowMount+**:
arranca, se conecta al servidor, descarga e instala un paquete pequeño de PS4. En la misma consola
también se ha probado como paquete instalable. Esta página explica cómo instalarla, cómo compilarla y qué
falta por comprobar.

## Instalar en la consola

La consola necesita un entorno homebrew activo con dos cosas:

- **Soporte para fpkg nativos de PS5.** Se ha probado con kstuff-ng 1.06 en el firmware 14.23.
- **Un cargador de ELF en el puerto 9021.** La tienda lo usa desde el arranque para acceder a la red y al
  disco, y después para instalar.

1. Si tenías la tienda en una carpeta (0.3.0 o anterior), borra `/data/homebrew/PPSA99105` y quita su
   icono. No deben convivir dos copias de la misma aplicación. Puede que tengas que conectarla otra vez.
2. Descarga el `.pkg` de la [última versión](https://github.com/niko22493/Vault5/releases/latest) e
   instálalo con el instalador de paquetes que uses.
3. Abre **Vault5** y conéctala a tu servidor.

### Actualizar

Cuando hay una versión nueva, aparece **Actualizar** en la cabecera. La tienda lo mira al abrirse y cada media
hora, y si no ha podido, lo dice en **Servidores**. También se puede buscar en
**Servidores > Buscar actualizaciones**. La tienda descarga el paquete de tu servidor, comprueba su hash,
se cierra y se vuelve a abrir ya actualizada. Tus servidores y favoritos se conservan.

Hace falta un servidor 0.4.0 o posterior. Si algo falla, la tienda lo explica al abrirse y sigues en la
versión anterior; siempre puedes instalar el `.pkg` a mano.

Por dentro, una aplicación no puede instalarse a sí misma: la tienda envía al cargador
[store_updater.c](../apps/ps5-store/payloads/store_updater.c), que espera a que se cierre, instala el
paquete y la abre. Ese programa tiene todos los permisos, así que solo acepta un paquete con el ID de la
tienda y en una ruta fija.

### Seguir la instalación

ps5-react deja de informar cuando el juego ya se puede abrir, aunque la consola siga copiando. Para
mostrar el avance hasta el final, la tienda envía al cargador
[install_monitor.c](../apps/ps5-store/payloads/install_monitor.c), que lee el estado del instalador y lo
escribe en `/data/vault5/install`. Si no arranca, la instalación termina igual y la tienda muestra el
avance que da ps5-react.

### Modo directo (en pruebas)

En **Descargas** se puede activar **Modo directo**: la consola descarga el paquete de tu servidor y lo instala
a la vez, sin guardarlo antes en `/data/vault5/packages` ni borrarlo después. No hace falta sitio para dos
copias. Afecta a lo que añadas desde ese momento, y necesita un servidor 0.8.0 o posterior.

Está desactivado porque aún no se ha probado en una consola, y tiene límites:

- La descarga la hace el sistema: desde la tienda no se puede pausar ni cancelar.
- No se comprueba el hash del paquete.
- Si la consola rechaza la dirección, la tienda lo dice y descarga primero el paquete, como siempre.
- Si falla a mitad, **Reintentar** usa el modo normal.
- Al cerrar la tienda la instalación sigue, y al abrirla se vuelve a mostrar su avance.

Por dentro, el mismo `install_monitor.c` entrega al instalador del sistema una dirección en lugar de un
fichero. Solo acepta direcciones HTTP o HTTPS que acaben en `.pkg`.

### Juegos instalados

La tienda pregunta a la API local de ShadowMount+ (`127.0.0.1:10101`) qué juegos hay y en qué versión, y la
compara con la más nueva de tu servidor. Sin ShadowMount+ mira los nombres de las carpetas de `/user/app`: sabe
qué está instalado, pero no puede avisar de actualizaciones. La lista se envía solo a tu servidor, para
compararla con el catálogo y mostrarla en el panel.

### Jugar

La página de un juego instalado tiene el botón **Jugar**. La consola no deja que una aplicación abra otra
mientras sigue en pantalla, así que la tienda envía al cargador
[title_launcher.c](../apps/ps5-store/payloads/title_launcher.c) y se cierra; ese programa espera a que termine y
abre el juego. Solo abre títulos `CUSA` y `PPSA`. Si la consola lo rechaza, vuelve a abrir la tienda, que
muestra el código del error.

Al cerrarse la tienda se detienen las descargas, y por eso pregunta antes si hay alguna en marcha.

### Aviso de firmware

Los juegos de PS5 indican en `param.json` el sistema que piden. Si es posterior al de la consola, la tienda lo
dice en su página y pregunta antes de descargar. No lo impide, porque un juego adaptado puede funcionar igual.
Muchos fpkg no indican ninguno, y entonces no hay aviso. Con los de PS4 tampoco: su numeración es otra.

La PS5 tiene dos numeraciones: la suya y la que enseña a los juegos de PS4, por ejemplo 14.23 y 14.09. ps5-react
lee la segunda, así que [un parche](../scripts/ps5-react/firmware-de-ps5.patch) le hace leer la de la PS5.

### Fondos en movimiento

En Biblioteca y Descargas, la imagen del juego elegido se desplaza despacio detrás del contenido. ps5-react volvería
a pintar la pantalla entera en cada fotograma; con [otro parche](../scripts/ps5-react/capas-en-movimiento.patch),
la mueve la GPU sin repintar nada.

### Tráilers

**Ver tráiler**, en la ficha del juego, lo abre a pantalla completa y con sonido. Equis pausa y continúa,
izquierda y derecha saltan 10 segundos y Círculo lo cierra. Lo reproduce `<Video>` de ps5-react, con el
descodificador de vídeo de la consola y [FFmpeg](https://ffmpeg.org) 7.1.5 para leer el fichero. FFmpeg usa la
LGPL 3 o posterior, y su aviso va dentro del paquete.

Por el vídeo, la tienda pide a la consola 1 GiB de memoria flexible en lugar de 448 MiB.

### Diagnóstico

En **Servidores > Diagnóstico** la tienda comprueba el servidor y su acceso, el cargador de payloads,
ShadowMount+, el espacio de cada disco y si puede escribir en él. Junto a cada fallo dice qué hacer. El
resultado queda también en el panel, en **Consolas > Ver consola**.

### Desinstalar y ver el espacio

En **Descargas > Almacenamiento** están los juegos instalados, de mayor a menor, y el espacio libre de cada
disco. Al elegir uno se puede desinstalar, y también desde su ficha.

Hace falta ShadowMount+ 1.7 o posterior. Si el juego es una imagen o una carpeta, también se borran sus
ficheros, porque si no ShadowMount+ lo volvería a añadir; la tienda avisa antes de qué se borra.

### Imágenes y carpetas

Los juegos `.ffpkg`, `.exfat` y en carpeta se descargan enteros en `vault5/packages` y, al terminar, pasan a la
carpeta `homebrew` del mismo disco. Ahí los encuentra ShadowMount+, que los añade a la consola. Si ShadowMount+ no está en marcha, la tienda lo dice antes de descargar nada.

### Disco, velocidad y orden

En **Descargas > Ajustes**:

- **Disco.** El interno o uno USB. Los paquetes se guardan ahí solo hasta que se instalan, y la consola decide
  dónde queda el juego. Las imágenes y carpetas se quedan en el disco elegido. Usa exFAT: FAT32 no admite
  ficheros de más de 4 GB.
- **Límite de velocidad.** De 2 a 50 MB/s, o sin límite. No afecta al modo directo.

Para cambiar el orden, sitúate en una descarga en espera y pulsa Triángulo: pasa por delante de la anterior.

### Descargas largas

Mientras hay algo en marcha, la tienda pide a la consola que no entre en reposo. Las descargas se detienen al
cerrar la tienda y continúan solas al abrirla. Una descarga en pausa sigue en pausa.

### Avisos

La tienda avisa arriba a la derecha de lo que termina de instalarse o desinstalarse, de lo que falla y por qué,
de lo que se pide desde el panel, de los juegos nuevos del servidor, de las actualizaciones, de un disco con menos
de 20 GB libres y de un servidor que deja de responder cerca de un minuto. Si terminan varios seguidos, los junta.

La campana de la cabecera guarda los 40 últimos, aunque cierres la tienda. Con Equis se abre la ficha del juego y con
Cuadrado se vacía la lista.

Estos avisos solo se ven dentro de la tienda. Para enterarte también fuera, activa los de la consola en **Servidores >
Ajustes de la tienda > Avisos de la consola**: todos, solo los fallos o ninguno, que es como viene. La PS5 les
pone delante «Debug», y eso no se puede cambiar desde la tienda. Los de ShadowMount+ son suyos y no cambian.

### Idioma, sonidos y vibración

En **Servidores > Ajustes de la tienda**. La tienda usa el idioma de la consola si es español, inglés, francés,
alemán, italiano o portugués, y si no, inglés; puedes elegir otro. Las descripciones de los juegos se ven en el
idioma en que las guardó tu servidor.

## Compilar

GitHub Actions compila cada versión con el mismo script que se describe aquí.

### Preparar ps5-react

Hace falta Linux, macOS o WSL 2. Estos pasos son para Ubuntu 24.04, el sistema que usa la CI de
ps5-react. En Windows, instala antes Ubuntu desde un PowerShell de administrador y reinicia:

```powershell
wsl --install -d Ubuntu-24.04
```

Después, desde la carpeta de Vault5, este script hace todo lo que sigue y deja en `dist/ps5` el
paquete `Vault5.pkg`, la aplicación en una carpeta y el ejemplo de ps5-react. Pide tu contraseña de Linux para instalar los paquetes de Ubuntu:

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
git -C ../ps5-react apply "$PWD"/scripts/ps5-react/*.patch
python3 -m venv ../ps5-react/.venv
source ../ps5-react/.venv/bin/activate
python3 -m pip install -r ../ps5-react/requirements.txt
npm ci --prefix ../ps5-react
npm run doctor --prefix ../ps5-react
```

Deja ps5-react fuera de la carpeta de Vault5: dentro, encontraría el `esbuild` de Vault5 y no
compilaría. El último comando avisa si falta algo. En cada terminal nueva, repite el `export` y el `source` antes de compilar. Si
tienes ps5-react en otra carpeta, indícala con `VAULT5_PS5_REACT_DIR`.

### Vista previa nativa

```sh
npm run native:preview -w @vault5/ps5-store
```

Dibuja con el mismo motor que la consola. Sirve para comprobar tipografía, tildes y márgenes. La
instalación de paquetes siempre falla en ella; ese flujo se prueba con `npm run preview`.

### Compilar para la consola

```sh
npm run native:build -w @vault5/ps5-store
```

ps5-react descarga la versión fijada del PS5 Payload SDK y deja el resultado en
`../ps5-react/dist`: la carpeta `PPSA99105` y un `PPSA99105.zip` con lo mismo.

### Crear el paquete

```sh
bash scripts/empaquetar-ps5.sh ../ps5-react/dist/PPSA99105 Vault5.pkg
```

Usa [LibProsperoPKG](https://github.com/SvenGDK/LibProsperoPKG) 3.0 y el SDK de .NET 10, que descarga si
no los encuentra, y comprueba el resultado. Aplica a la biblioteca un
[cambio de una línea](../scripts/empaquetar/payloads-sin-firmar.patch): sin él firma también los `.elf`,
y el cargador de la consola ya no podría ejecutarlos.

La consola ve la versión 0.4.0 como `01.004.000`: las aplicaciones instaladas empiezan en la 01.

### Firmware posterior al 13.60

El SDK 0.42 que descarga ps5-react no reconoce firmwares posteriores al 13.60: los componentes que dan
acceso a la red, al disco y al instalador fallarían al arrancar. El script usa la revisión `dfcd88c` del
SDK, que llega hasta el 14.42. Si compilas a mano, indica la carpeta de un SDK compatible en
`PS5_PAYLOAD_SDK`. Que el SDK reconozca un firmware no garantiza que todo funcione en él.

## Probar en otra consola o firmware

Si el paquete no se instala o no se abre, copia en su lugar la carpeta `PPSA99105` a
`/data/homebrew/PPSA99105/` y regístrala como indique tu cargador (con ShadowMount+, basta con copiarla).
Así sabrás si el problema es el formato. Desde una carpeta, la tienda no puede actualizarse sola. Prueba
también el ejemplo de ps5-react, `PPSA99053`: si tampoco abre, el problema está en la consola o en el
cargador, no en Vault5.

Avanza en este orden y para en el primer fallo, que así queda localizado:

| Prueba                                  | Qué confirma                         |
| --------------------------------------- | ------------------------------------ |
| Se abre y se ven bien las tildes        | Compilación, fuentes y registro      |
| Responden cruceta, botones, L1, R1 y L2 | Mando y foco                         |
| Encuentra el servidor y se conecta      | Red, teclado y permisos de disco     |
| Descubrir muestra carátulas             | API e imágenes                       |
| Descarga un paquete pequeño             | Escritura en `/data/vault5/packages` |
| Cierra y abre: el servidor sigue ahí    | Datos guardados                      |
| Instala ese paquete                     | `Packages.install` y el cargador     |

ps5-react no documenta dónde quedan los registros de la aplicación. Anota el mensaje en pantalla y
mira a la vez los del servidor con `docker compose logs -f vault5`: muestran si la consola llegó a
conectar.

## Cambiar el instalador de juegos

La cola solo conoce `FpkgInstallerAdapter`
([types.ts](../apps/ps5-store/src/installer/types.ts)):

| Adaptador                | Dónde se usa | Qué hace                                                              |
| ------------------------ | ------------ | --------------------------------------------------------------------- |
| `NativePackageInstaller` | Consola      | Llama a `Packages.install` de ps5-react, o al payload en modo directo |
| `MockInstaller`          | Preview      | Simula éxito, fallo, falta de cargador o jugable                      |

Para usar otro payload, escribe una clase que implemente la interfaz y elígela en
[main.tsx](../apps/ps5-store/src/main.tsx). El adaptador recibe un paquete completo y ya verificado.
Debe devolver `completed` solo cuando el fichero se pueda borrar; ante la duda, `playable`. El método
`installLive`, el del modo directo, es opcional: sin él no se ofrece.

## Pendiente de comprobar en hardware

Los que afectan a un fichero concreto lo indican y tienen ahí un `TODO(ps5)`. Al probarlos, anota modelo, firmware y cargador.

- [x] La aplicación arranca, se conecta, descarga e instala un paquete pequeño de PS4 (0.1.0, firmware
      14.23, kstuff y ShadowMount+). Confirma también `setTimeout` y la escritura en
      `/data/vault5/packages`.
- [x] Un fpkg de la tienda se instala, se abre, se conecta e instala un juego, y otra versión se instala
      encima sin perder los ajustes (firmware 14.23, kstuff-ng 1.06).
- [x] La actualización desde la propia tienda (`store_updater.c`), de la 0.12.0 a la 0.14.0 (firmware 14.23).
- [ ] El diseño (0.2.0 y 0.5.0): negrita, degradados, anillo de foco, carruseles, capturas a pantalla
      completa y fluidez de las animaciones.
- [ ] La fluidez al desplazar la ficha con la imagen fija detrás de los paneles translúcidos (0.9.0).
- [ ] La búsqueda de servidores por la red (`LocalNetwork.broadcast`) y el código QR (0.5.0).
- [ ] El avance de la instalación hasta el final (`install_monitor.c`). Solo se ha probado en el ordenador,
      con una consola simulada.
- [ ] El modo directo (0.8.0): que el instalador acepte la dirección, y que la instalación siga al cerrar la
      tienda.
- [ ] Los juegos instalados (0.8.0): que ShadowMount+ responda con los campos de su documentación, y que se
      pueda leer `/user/app` (`console-games.ts`).
- [ ] Desinstalar un juego y ver cuánto ocupa cada uno, con ShadowMount+ 1.7 (0.10.0).
- [ ] Un juego en imagen y otro en carpeta (0.10.0): que ShadowMount+ los añada al dejarlos en `homebrew`.
- [ ] Guardar en un disco USB (0.10.0): que la tienda lo encuentre en `/mnt/usb` o `/mnt/ext`, pueda escribir en
      él e instale desde ahí (`disks.ts`).
- [ ] El límite de velocidad en la consola (0.10.0).
- [ ] **Jugar** (0.13.0): que `title_launcher.c` abra juegos de PS4, de PS5 y los montados por ShadowMount+, y
      que la tienda vuelva a abrirse si la consola rechaza uno. Solo se ha probado en el ordenador, con una
      consola simulada.
- [ ] Los tráilers (0.14.0): que se vean con fluidez y con sonido en el firmware 14.23, que se pueda saltar, y
      que la tienda siga abriéndose ahora que pide más memoria. ps5-react solo ha probado el vídeo en el 13.60.
- [ ] Las imágenes directas de PlayStation Store (0.14.0), y que pasen por el servidor si la consola no llega.
- [ ] El diagnóstico (0.13.0), y que el firmware que muestra coincida con el de **Ajustes** de la PS5. Hasta la
      0.14.0 mostraba el de PS4.
- [ ] La vibración del mando (0.11.0) al navegar.
- [ ] Que la tienda se abra en el idioma de la consola (0.11.0).
- [ ] Que la consola no entre en reposo durante una descarga y que se vean los avisos de la consola al activarlos (0.8.0).
- [ ] Los avisos de la tienda (0.16.0): que entren y salgan con fluidez, también sobre una ficha o un tráiler, y que
      se oigan sus dos sonidos.
- [ ] Instalar una actualización y un DLC después de su juego.
- [ ] Paquetes grandes, de varios GB.
- [ ] HTTPS acepta el certificado de tu dominio.
- [ ] Qué devuelve `Downloads` al fallar por red, por espacio o por hash (`downloader.ts`).
- [ ] Una descarga cortada continúa donde estaba, también después de cerrar la aplicación.
- [ ] Qué error da `Packages.install` sin un cargador en `127.0.0.1:9021` (`native.ts`).
- [ ] El paquete se puede borrar al recibir `completed`.
- [ ] Qué paquetes acepta cada firmware. Según ps5-react, los falsos de PS5 se instalan pero no
      arrancan por encima de 11.60.

Una instalación que la consola ya ha aceptado no se puede cancelar: por eso la cola solo ofrece **Pausar** y
**Cancelar** durante la descarga.
