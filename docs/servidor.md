# Servidor

[English](server.md) | **Español**

## Docker en Windows

1. Comprueba que la virtualización está activa: **Administrador de tareas > Rendimiento > CPU**. Si no,
   actívala en la BIOS (Intel VT-x o AMD SVM).
2. Instala WSL y [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/).
3. Permite que los equipos de tu red lleguen al puerto, desde un PowerShell de administrador:

   ```powershell
   New-NetFirewallRule -DisplayName 'Vault5' -Direction Inbound -Protocol TCP -LocalPort 8787 -RemoteAddress LocalSubnet -Action Allow
   New-NetFirewallRule -DisplayName 'Vault5 (búsqueda)' -Direction Inbound -Protocol UDP -LocalPort 8787 -RemoteAddress LocalSubnet -Action Allow
   ```

   La segunda regla es para que la consola lo encuentre sola. Sin ella hay que escribir la dirección.

4. Arranca como indica el README y abre `http://IP-DE-TU-PC:8787` desde el móvil. Si carga ahí, la
   consola también llegará.

## Orígenes

| Tipo                 | Escanea | Datos necesarios                                   |
| -------------------- | ------- | -------------------------------------------------- |
| HTTP o HTTPS         | No      | Dirección base y, si hacen falta, cabeceras        |
| SMB o Samba          | Sí      | Servidor, recurso compartido, usuario y contraseña |
| FTP o FTPS           | Sí      | Servidor, usuario, contraseña y tipo de cifrado    |
| SFTP                 | Sí      | Servidor, usuario y contraseña o clave privada     |
| Carpeta del servidor | Sí      | Nada: usa la carpeta de `VAULT5_LIBRARY_PATH`      |

- **Datos del juego.** Al escanear, el título, el ID, la versión y la carátula se leen del propio
  paquete cuando es de PS4. En los demás casos se deducen del nombre del fichero y puedes corregirlos
  desde **Biblioteca**. Un nombre como `PPSA01234 Mi juego v01.05.pkg` da el mejor resultado.
- **HTTP.** Las cabeceras no se reenvían si el servidor redirige a otro dominio. Si el origen no admite
  rangos, las descargas interrumpidas empiezan de cero.
- **SFTP.** La primera prueba muestra la huella del servidor. Cópiala en el origen para detectar
  suplantaciones.

### Integridad

**Verificar** lee el fichero entero y calcula su SHA-256. Vale para juegos, actualizaciones y DLC, pero no para
los juegos en carpeta. Si indicas el hash de referencia, un fichero que no coincida no se puede instalar. Si el
fichero cambia de tamaño, hay que volver a verificarlo.

### Imágenes y carpetas

Además de paquetes `.pkg`, el escaneo encuentra juegos en otros dos formatos. La consola no los instala: los
monta ShadowMount+, así que hace falta tenerlo en marcha en la PS5.

| Formato | Qué reconoce                                                  | De dónde salen los datos                                  |
| ------- | ------------------------------------------------------------- | --------------------------------------------------------- |
| Imagen  | `.ffpkg`, `.exfat`, `.ffpfs` y `.ffpfsc`                      | Del nombre, por ejemplo `PPSA01234 Mi juego v01.05.exfat` |
| Carpeta | La que contiene `eboot.bin` y `sce_sys`, con cualquier nombre | De `param.json` o `param.sfo`                             |

La consola descarga la carpeta fichero a fichero. En estos dos formatos no hay modo directo.

### Escaneo automático

Los orígenes que se pueden escanear se revisan solos cada 6 horas. En **Orígenes > Escanear solo** se puede
elegir otro intervalo, desde 15 minutos hasta un día, o desactivarlo. Los ficheros que no han cambiado de
tamaño no se vuelven a abrir.

- **Ficheros movidos o renombrados.** Conservan su ficha, sus imágenes y sus DLC.
- **Ficheros desaparecidos.** Las consolas dejan de verlos y **Biblioteca** avisa. La ficha se guarda por si
  el fichero vuelve; para borrarla, pulsa **Quitar**.
- **Disco desconectado.** Si el origen aparece vacío y antes tenía paquetes, el escaneo falla y el catálogo
  no cambia.

### Si SMB no conecta

El conector habla SMB 2 y 3 directamente, sin permisos especiales en el contenedor. Es la parte menos
probada: si falla con tu NAS, monta el recurso como volumen y usa el tipo **Carpeta del servidor**.
Crea `docker-compose.override.yml`, que Compose carga solo:

```yaml
services:
  vault5:
    volumes:
      - nas:/library/nas:ro

volumes:
  nas:
    driver: local
    driver_opts:
      type: cifs
      device: //192.168.1.10/juegos
      o: username=${NAS_USER},password=${NAS_PASSWORD},uid=1000,gid=1000,ro,vers=3.0
```

Define `NAS_USER` y `NAS_PASSWORD` en `.env`, y crea una carpeta `nas` vacía dentro de tu biblioteca:
al ser de solo lectura, Docker no puede crearla.

## Actualizaciones y DLC

Al escanear, los paquetes de PS4 que son una actualización o un DLC se asocian al juego que tiene su
mismo ID. Los que no encuentran su juego aparecen en **Biblioteca** para que elijas de cuál son.

En los de PS5 se decide por el nombre del fichero, si incluye palabras como «update» o «DLC». Si alguno
entra como juego sin serlo, abre su página, pulsa **Es una actualización o un DLC** y elige el juego.
También puedes añadirlos por su ruta desde la página del juego, con **Añadir actualización o DLC**.

La consola ofrece todo lo asociado al pulsar **Instalar**, y lo instala en orden: primero el juego, luego
la actualización y por último los DLC.

## Cuentas

| Tipo          | Consola                      | Panel web                               |
| ------------- | ---------------------------- | --------------------------------------- |
| Administrador | Ver la biblioteca e instalar | Todo                                    |
| Usuario       | Ver la biblioteca e instalar | Solo aprobar el código QR de su consola |

Se gestionan en **Cuentas**, y al borrar una se desconectan sus consolas.

A cada usuario se le puede limitar lo que ve, en **Cuentas > Editar**. Los administradores siempre lo ven
todo.

- **Límite de edad.** Solo aparecen los juegos aptos para esa edad. Los que no la tienen indicada tampoco se
  muestran.
- **Juegos ocultos.** Los que marques no aparecen en ninguna parte de su consola, ni se pueden descargar.

La edad se lee del paquete o de PlayStation Store, y se puede cambiar en la ficha de cada juego. Si el catálogo
es anterior a la 0.10.0, escanea otra vez los orígenes para completarla. Las imágenes no la traen: escríbela a
mano o búscala con **Buscar fichas**.

El primer administrador sale de `VAULT5_ADMIN_USER` y `VAULT5_ADMIN_PASSWORD`. Si cambias la contraseña en
el panel, se respeta. Si la olvidas, escribe otra en `.env` y ejecuta `docker compose up -d`.

## Colecciones

En **Colecciones** puedes agrupar juegos con el nombre que quieras, como «Para jugar en familia». Cada una es
una fila de Descubrir, en el orden que elijas. Un juego puede estar en varias, y quien tenga un límite o juegos
ocultos solo ve los que le corresponden.

Al crear una puedes elegir los juegos tú o poner unas reglas: plataforma, géneros, nota mínima, años, edad
recomendada y días desde que se añadió. Entran los que cumplen todo lo que rellenes, y de los géneros basta con
uno. Mientras las cambias, el panel dice qué juegos hay ahora. Una colección automática se actualiza sola cada
vez que entra un juego o cambia una ficha; los que no tienen el dato, por ejemplo la nota, se quedan fuera.

## Editar varios juegos

En **Biblioteca**, **Elegir varios** convierte cada juego en una casilla. Lo elegido se conserva mientras buscas,
filtras o cambias de página, y **Elegir los…** añade todos los de la búsqueda. Después, **Editar** permite:

- Añadir y quitar géneros. Cada juego admite 10 como máximo.
- Poner la edad recomendada, o borrarla.
- Añadirlos a colecciones hechas a mano, o quitarlos.
- Ocultarlos a una cuenta o volver a mostrarlos. El límite de edad de la cuenta se sigue aplicando.

Lo que dejes en **Sin cambios** se queda como estaba en cada juego. Si algo no se puede hacer, no cambia ninguno.

## Novedades y juegos parecidos

- **Nuevo desde tu última visita.** La primera fila de Descubrir enseña los juegos, las actualizaciones y los DLC
  que han llegado desde la última vez que se abrió la tienda en esa consola. Cuenta como otra visita cuando han
  pasado al menos 4 horas.
- **Juegos parecidos.** Al final de cada ficha. Los elige tu servidor, sin consultar a nadie, por la saga, los
  géneros que comparten, la compañía y el año. Solo salen juegos de tu catálogo que la cuenta puede ver, y hacen
  falta fichas con géneros.

## Consolas

- **Búsqueda en la red.** El servidor responde en el puerto 8787 UDP con su nombre, versión y puerto. La
  consola y el servidor deben estar en la misma red, porque los routers no reenvían esa búsqueda. Con
  `VAULT5_DISCOVERY=off` no responde.
- **Instalar a distancia.** En la página de un juego, **Instalar en la consola** lo envía a la PS5. La
  consola lo recoge en unos segundos si Vault5 está abierto; si no, al abrirlo. El avance se ve en
  **Consolas**. Si el juego pide un firmware posterior al de esa consola, avisa antes.
- **Ver consola.** Muestra su firmware, el espacio de cada disco, los juegos instalados, cuáles tienen una
  versión más nueva y el último diagnóstico. Es lo último que contó la consola, así que se ve también con ella
  apagada. Necesita la tienda 0.13.0 o posterior.
- **Historial.** Enseña lo que se ha instalado en las consolas: el juego, la consola y su cuenta, cuándo y, si
  falló, por qué. Puedes ver solo lo que falló, o lo de una consola o una cuenta. Empieza en la 0.15.0, conserva
  las últimas 5000 instalaciones y se borra con **Vaciar historial**. La hora es la de cuando la consola se lo contó
  al servidor, y lo que termine con el servidor parado no queda apuntado.
- **Firmware mínimo.** Se lee de los juegos de PS5 al escanear. Si tu catálogo es anterior a la 0.13.0, vuelve a
  escanear los orígenes para completarlo. En la ficha puedes corregirlo.
- **Favoritos.** Son de la cuenta: todas sus consolas ven los mismos y entran en las copias de seguridad. Los
  que ya había en una consola se suman la primera vez que se conecta con la tienda 0.13.0.

## Avisos en el móvil

En **Ajustes > Avisos en el móvil** eliges de qué avisar: juegos nuevos que encuentra un escaneo, instalaciones
terminadas e instalaciones fallidas.

| Servicio      | Qué escribir como dirección                                                              |
| ------------- | ---------------------------------------------------------------------------------------- |
| ntfy          | `https://ntfy.sh/tu-tema`, o la de tu propio servidor. Suscríbete a él en la app de ntfy |
| Discord       | La URL de un webhook del canal, que se crea en **Integraciones**                         |
| Otro servicio | Una dirección que admita un `POST` con los campos `event`, `title` y `message`, en JSON  |

- El servicio ve los títulos de tus juegos. En ntfy, cualquiera que sepa el tema puede leerlos: elige un nombre
  difícil de adivinar.
- `event` es `game`, `installed`, `failed` o `test`. Sirve, por ejemplo, para un webhook de Home Assistant o
  para Gotify, con `https://tu-gotify/message?token=…`.
- De las instalaciones se avisa cuando la consola se lo cuenta al servidor: si la tienda está cerrada, al volver
  a abrirla.
- Si un aviso no sale, se vuelve a intentar a los 5 segundos y al cabo de un minuto. El último fallo se ve en
  **Ajustes**.
- La dirección se guarda cifrada, y el panel solo enseña su dominio.

## Estadísticas

En **Estadísticas** se ve cuánto ocupa cada origen, los juegos más instalados y los duplicados.

- **Duplicados.** Juegos de la misma consola con el mismo ID o título, actualizaciones con la misma versión y DLC
  con el mismo título. Vault5 no borra nada: si un fichero sobra, bórralo en su origen.
- **Lo más instalado.** Cuenta las instalaciones que terminan en tus consolas a partir de la 0.11.0. Las
  actualizaciones y los DLC no cuentan.

## Idiomas

El panel está en español y en inglés. La primera vez usa el del navegador, y se cambia en **Ajustes**. Los avisos
y los escaneos automáticos usan el que se elija ahí. Cada consola tiene el suyo, entre los seis de la tienda.

## Fichas de los juegos

La descripción, los géneros, la compañía, el año, la nota y las imágenes se pueden escribir a mano en la
página de cada juego o buscar en PlayStation Store, que no pide cuenta ni clave.

**Buscar envía a PlayStation Store el ID y el título de cada juego.** `VAULT5_GAME_INFO` decide cuándo ocurre:

| Valor    | Comportamiento                                                   |
| -------- | ---------------------------------------------------------------- |
| `manual` | Solo al pulsar **Buscar fichas** en el panel. Es el valor normal |
| `auto`   | También después de cada escaneo                                  |
| `off`    | Nunca                                                            |

- Las descripciones y los géneros se guardan en español. Para tenerlos en inglés, define
  `VAULT5_GAME_INFO_LANGUAGE=en` antes de buscarlos; los ya guardados no cambian solos.
- Primero se busca por el ID del paquete (CUSA o PPSA) y, si no lo tiene, por un título idéntico. Se
  consultan las tiendas de España, México y Estados Unidos o, en inglés, las de Reino Unido y Estados Unidos,
  además de la región del paquete.
- Si un juego no aparece, abre su página, pulsa **Buscar ficha** y escribe otro título, su ID o la
  dirección de su página en la tienda. Los juegos retirados de la tienda pueden no estar.
- La nota es la media de los jugadores, pasada de 5 estrellas a 100 puntos. La compañía es la que
  publica el juego, y el año, el de su salida en PlayStation Store.
- Se usa la web pública de la tienda, que no es una API documentada. Si Sony la cambia, la búsqueda
  puede dejar de funcionar, pero las fichas guardadas se conservan.
- Las imágenes que subas tú no se sustituyen al buscar. Deben ser PNG o JPEG, de 4 MB y 5 megapíxeles
  como máximo, que es lo que admite la consola.

### Imágenes y tráilers

Al buscar una ficha se guarda la dirección de sus imágenes y de su tráiler, no los ficheros. La consola y el
panel los piden directamente a PlayStation Store, así que Sony ve la dirección IP desde la que se abren. El
tráiler solo se descarga al pulsar **Ver tráiler**.

- **Guardarlos en el servidor.** En **Ajustes** del panel, marca **Guardar en este servidor las imágenes y los
  tráilers**. Descarga los que falten y, desde entonces, también los de cada ficha nueva. Así se ven sin internet
  y solo se conecta con Sony el servidor. Cada tráiler ocupa entre 30 y 100 MB, en `trailers` dentro de la
  carpeta de datos.
- **Si la consola no llega a Sony.** Es habitual tener bloqueada esa conexión. La tienda lo nota, pide las
  imágenes y los tráilers a través de tu servidor, que los pasa sin guardarlos, y lo recuerda.
- **Al desmarcar el ajuste** no se borra nada de lo guardado.
- **Fichas anteriores a la 0.14.0.** Pulsa **Buscar fichas** para añadirles el tráiler. Mientras tanto
  conservan sus imágenes, que ya estaban en el servidor.

## Actualizaciones de la tienda

El servidor busca en GitHub si hay una versión nueva de la aplicación de la consola. Si la hay, descarga
el `.pkg`, comprueba que su SHA-256 es el que publica GitHub, lo guarda y se lo ofrece a las consolas
conectadas. Así la PS5 no necesita salir a Internet.

- Busca y descarga cada versión por su cuenta, una vez por hora. También mira cuando una consola abre la tienda,
  si han pasado 10 minutos. A GitHub no se le envía nada del catálogo; solo ve la dirección IP del servidor.
- Si GitHub no responde, sigue ofreciendo la última versión que conocía. Una versión que aún no tiene su `.pkg`
  no se ofrece hasta que se acaba de publicar.
- La consola siempre pasa directamente a la última, aunque se haya saltado varias.
- Se guarda un único paquete, el de la última versión, en `store-update` dentro de la carpeta de datos.
- Con `VAULT5_STORE_UPDATES=off` no se consulta nada.

Esto actualiza la aplicación de la consola, no el servidor: para eso, mira [Mantenimiento](#mantenimiento).

## Dominio y proxy inverso

`docker-compose.proxy.yml` incluye Caddy, que obtiene y renueva el certificado. Necesita que el
dominio apunte a tu servidor y que los puertos 80 y 443 lleguen a él.

Si ya tienes un proxy, define `VAULT5_TRUST_PROXY=true` y desactiva en él los búferes, para no copiar
a disco cada juego. Con nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

## Seguridad

- **Red local.** El tráfico va por HTTP, sin cifrar. Vale para una red de confianza. No abras el puerto
  8787 en el router: hacia Internet usa siempre un dominio con HTTPS.
- **Panel.** Una cuenta de administrador da control total. Si no necesitas administrar desde fuera,
  bloquea `/api/v1/admin` en el proxy. `/admin` hace falta para aprobar códigos QR.
- **Contraseñas.** Se guardan con scrypt. Tras varios intentos fallidos hay que esperar.
- **Consolas.** Cada una recibe un token propio que solo permite leer el catálogo, descargar, cambiar los
  favoritos de su cuenta e informar de lo que tiene e instala. El código QR sirve una vez, caduca a los 10 minutos y solo vale cuando alguien lo aprueba.
- **Modo directo.** El instalador de la consola no puede enviar el token, así que recibe una dirección
  firmada que solo sirve para un paquete y una consola. Caduca entre 7 y 14 días después, o en cuanto quitas la
  consola o su cuenta deja de poder ver el juego. No aparece en los registros.
- **Credenciales de los orígenes.** Se guardan cifradas con `VAULT5_SECRET_KEY` y la API nunca las
  devuelve. Si cambias la clave, cada origen afectado lo avisa en **Orígenes** hasta que las escribas otra vez.
- **PlayStation Store.** La consola y el panel se conectan a los servidores de Sony que tienen las imágenes y los
  tráilers, salvo que elijas [guardarlos](#imágenes-y-tráilers). No envían tu cuenta ni el token. El servidor
  solo acepta direcciones de esos servidores.
- **En la PS5** el token se guarda en un fichero sin cifrar, porque `ps5-react` no documenta ningún
  almacén seguro. Si pierdes la consola, desconéctala en el panel.

## Mantenimiento

Actualizar:

```sh
git pull
docker compose up -d --build
```

Con la imagen de Docker Hub: `docker compose pull` y `docker compose up -d`.

**De la 0.4.0 o anterior a la 0.5.0:** antes de actualizar, cambia en `.env` `VAULT5_ADMIN_TOKEN` por
`VAULT5_ADMIN_USER` y `VAULT5_ADMIN_PASSWORD`. El catálogo se conserva y las consolas siguen conectadas.

Ver qué ocurre: `docker compose logs -f vault5`. Con `LOG_LEVEL=debug` hay más detalle.

### Copias de seguridad

El servidor hace una copia cada semana y conserva las 7 últimas. En **Copias** puedes elegir otro intervalo,
hacer una al momento, descargarla, subirla y restaurarla.

- **Qué incluyen.** Catálogo, imágenes, colecciones, cuentas, favoritos, consolas, historial, orígenes y ajustes.
  Los juegos no, y los tráilers guardados tampoco: se vuelven a descargar.
- **Dónde están.** En `backups`, dentro de la carpeta de datos. Si se estropea ese disco se pierden con él, así
  que descarga alguna de vez en cuando.
- **Al restaurar.** Todo vuelve a estar como el día de la copia, también las contraseñas. Hay que entrar de
  nuevo, y las consolas que se conectaron después tienen que volver a hacerlo. Antes se guarda una copia de lo
  que había, por si quieres deshacerlo.
- **En otro servidor.** Usa la misma `VAULT5_SECRET_KEY` y una versión de Vault5 igual o posterior. Con otra
  clave habría que escribir de nuevo las credenciales de los orígenes y la dirección de los avisos.

Trata el fichero como una contraseña: contiene las cuentas y las credenciales cifradas de los orígenes.

## API

Los errores tienen siempre la forma `{ "error": { "code": "…", "message": "…" } }`. El mensaje va en español o
en inglés según `Accept-Language` y, si no se indica, en el idioma del servidor. Las rutas de la consola piden `Authorization: Bearer <token de la consola>` y las de administración, el que devuelve
`POST /api/v1/login` a un administrador.

| Método y ruta                                      | Acceso  | Uso                                                                                         |
| -------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------- |
| `GET /api/v1/health`                               | Público | Estado, nombre y versión                                                                    |
| `POST /api/v1/login`                               | Público | Inicia sesión en el panel con usuario y contraseña                                          |
| `GET`, `DELETE /api/v1/session`                    | Sesión  | Quién ha entrado, y salir                                                                   |
| `POST /api/v1/console/login`                       | Público | Token para una consola, con usuario y contraseña                                            |
| `POST /api/v1/console/login-requests`              | Público | Pide un código QR. Con `/claim`, recoge el token cuando se aprueba                          |
| `GET`, `POST /api/v1/login-requests/:code`         | Sesión  | Qué consola lo pide, y aprobarla o rechazarla                                               |
| `POST /api/v1/console/sync`                        | Consola | Informa de sus instalaciones y recoge las pedidas en el panel. Con `info`, cuenta qué tiene |
| `POST /api/v1/console/report`                      | Consola | Guarda su diagnóstico                                                                       |
| `POST /api/v1/favorites`                           | Consola | Añade y quita favoritos de su cuenta (`add`, `remove`) y los devuelve todos                 |
| `GET /api/v1/discover`                             | Consola | Destacados y filas de Descubrir                                                             |
| `GET /api/v1/genres`                               | Consola | Géneros y cuántos juegos tiene cada uno                                                     |
| `GET /api/v1/games`                                | Consola | Catálogo: `q`, `platform`, `genre`, `ids`, `titleIds`, `sort`, `page`, `pageSize`           |
| `GET /api/v1/games/:id`                            | Consola | Ficha                                                                                       |
| `GET`, `HEAD /api/v1/games/:id/download`           | Consola | Paquete o imagen, con `Range`, `If-Range` y `ETag`                                          |
| `GET /api/v1/games/:id/files`                      | Consola | Ficheros de un juego en carpeta. Con `/<ruta>`, descarga uno                                |
| `GET`, `HEAD /api/v1/addons/:id/download`          | Consola | Actualización o DLC                                                                         |
| `GET`, `HEAD /api/v1/live/:exp/:device/:sig/:file` | Firma   | Paquete para el modo directo, con `Range`                                                   |
| `GET /api/v1/games/:id/cover`                      | Firma   | Carátula, con la dirección firmada que da el catálogo                                       |
| `GET /api/v1/games/:id/media/:mediaId`             | Firma   | Fondo o captura                                                                             |
| `GET`, `HEAD /api/v1/games/:id/trailer`            | Firma   | Tráiler. Con `via=server` lo pasa el servidor en lugar de redirigir                         |
| `GET /api/v1/games/:id/similar`                    | Consola | Juegos parecidos                                                                            |
| `GET /api/v1/store/update`                         | Consola | Última versión de la tienda. `refresh=true` la vuelve a buscar                              |
| `GET`, `HEAD /api/v1/store/package/:version`       | Consola | Su paquete, con `Range`, `If-Range` y `ETag`                                                |
| `/api/v1/admin/sources`, `games`, `addons`         | Admin   | Orígenes, juegos, actualizaciones y DLC. Con `/:id/verify`, comprueba un fichero            |
| `PATCH /api/v1/admin/games`                        | Admin   | Edita varios juegos a la vez. `GET /games/ids` da los de una búsqueda                       |
| `GET`, `DELETE /api/v1/admin/missing`              | Admin   | Paquetes que ya no están en su origen, y quitarlos                                          |
| `GET`, `PATCH /api/v1/admin/settings`              | Admin   | Idioma, cada cuánto se escanea y se hacen copias, y si se guardan imágenes y tráilers       |
| `GET`, `PUT /api/v1/admin/notifications`           | Admin   | Avisos en el móvil. Con `/test`, envía uno de prueba                                        |
| `GET /api/v1/admin/stats`                          | Admin   | Espacio por origen, duplicados y lo más instalado                                           |
| `/api/v1/admin/collections`                        | Admin   | Colecciones y su orden. Con `/preview`, los juegos que cumplen unas reglas                  |
| `/api/v1/admin/backups`                            | Admin   | Copias de seguridad: crear, descargar, subir (`/upload`), restaurar y borrar                |
| `/api/v1/admin/devices`, `users`                   | Admin   | Consolas y cuentas                                                                          |
| `GET`, `DELETE /api/v1/admin/activity`             | Admin   | Historial de instalaciones: `result=failed`, `device`, `user`, `page`, `pageSize`           |
| `POST /api/v1/admin/devices/:id/installs`          | Admin   | Instala un juego en una consola                                                             |
| `GET`, `POST /api/v1/admin/info`                   | Admin   | Juegos sin ficha y búsqueda en PlayStation Store                                            |
| `/api/v1/admin/jobs`, `events`                     | Admin   | Trabajos y su progreso en directo (SSE)                                                     |

Los tipos están en [`packages/contracts/src/types.ts`](../packages/contracts/src/types.ts).
