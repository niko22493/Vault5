# Servidor

## Docker en Windows

1. Comprueba que la virtualización está activa: **Administrador de tareas > Rendimiento > CPU**. Si no,
   actívala en la BIOS (Intel VT-x o AMD SVM).
2. Instala WSL y [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/).
3. Permite que los equipos de tu red lleguen al puerto, desde un PowerShell de administrador:

   ```powershell
   New-NetFirewallRule -DisplayName 'Vault5' -Direction Inbound -Protocol TCP -LocalPort 8787 -RemoteAddress LocalSubnet -Action Allow
   ```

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
- **Integridad.** **Verificar** lee el fichero entero y calcula su SHA-256. Si indicas el hash de
  referencia, un juego que no coincida queda bloqueado en la consola.
- **HTTP.** Las cabeceras no se reenvían si el servidor redirige a otro dominio. Si el origen no admite
  rangos, las descargas interrumpidas empiezan de cero.
- **SFTP.** La primera prueba muestra la huella del servidor. Cópiala en el origen para detectar
  suplantaciones.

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

## Fichas de los juegos

La descripción, los géneros, la compañía, el año, la nota y las imágenes se pueden escribir a mano en la
página de cada juego o buscar en PlayStation Store, que no pide cuenta ni clave.

**Buscar envía a PlayStation Store el ID y el título de cada juego.** `VAULT5_GAME_INFO` decide cuándo ocurre:

| Valor    | Comportamiento                                                   |
| -------- | ---------------------------------------------------------------- |
| `manual` | Solo al pulsar **Buscar fichas** en el panel. Es el valor normal |
| `auto`   | También después de cada escaneo                                  |
| `off`    | Nunca                                                            |

- Primero se busca por el ID del paquete (CUSA o PPSA) y, si no lo tiene, por un título idéntico. Se
  consultan las tiendas de España, México y Estados Unidos, además de la región del paquete.
- Si un juego no aparece, abre su página, pulsa **Buscar ficha** y escribe otro título, su ID o la
  dirección de su página en la tienda. Los juegos retirados de la tienda pueden no estar.
- La nota es la media de los jugadores, pasada de 5 estrellas a 100 puntos. La compañía es la que
  publica el juego, y el año, el de su salida en PlayStation Store.
- Se usa la web pública de la tienda, que no es una API documentada. Si Sony la cambia, la búsqueda
  puede dejar de funcionar, pero las fichas guardadas se conservan.
- Las imágenes se guardan en el servidor: la consola nunca se conecta a la tienda para verlas.
- Las imágenes que subas tú no se sustituyen al buscar. Deben ser PNG o JPEG, de 4 MB y 5 megapíxeles
  como máximo, que es lo que admite la consola.

## Actualizaciones de la tienda

El servidor busca en GitHub si hay una versión nueva de la aplicación de la consola. Si la hay, descarga
el `.pkg`, comprueba que su SHA-256 es el que publica GitHub, lo guarda y se lo ofrece a las consolas
emparejadas. Así la PS5 no necesita salir a Internet.

- Consulta cuando se abre la tienda, como mucho una vez por hora. A GitHub no se le envía nada del
  catálogo; solo ve la dirección IP del servidor.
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
- **Panel.** `VAULT5_ADMIN_TOKEN` da control total. Si no necesitas administrar desde fuera, bloquea
  `/admin` y `/api/v1/admin` en el proxy.
- **Consolas.** Cada una recibe un token propio que solo permite leer el catálogo y descargar. El
  código para obtenerlo sirve una vez y caduca a los 10 minutos.
- **Credenciales de los orígenes.** Se guardan cifradas con `VAULT5_SECRET_KEY` y la API nunca las
  devuelve.
- **En la PS5** el token se guarda en un fichero sin cifrar, porque `ps5-react` no documenta ningún
  almacén seguro. Si pierdes la consola, revócala en el panel.

## Mantenimiento

Actualizar:

```sh
git pull
docker compose up -d --build
```

Copiar los datos (catálogo, orígenes y consolas). Para el servidor un momento para que la copia sea
coherente:

```sh
docker compose stop
docker compose cp vault5:/data ./copia-vault5
docker compose start
```

Guarda aparte `VAULT5_SECRET_KEY`: sin ella, las credenciales de la copia no se pueden descifrar.

Ver qué ocurre: `docker compose logs -f vault5`. Con `LOG_LEVEL=debug` hay más detalle.

## API

Los errores tienen siempre la forma `{ "error": { "code": "…", "message": "…" } }`. Las rutas de la
consola piden `Authorization: Bearer <token de la consola>` y las de administración, el de
`VAULT5_ADMIN_TOKEN`.

| Método y ruta                                | Acceso  | Uso                                                                   |
| -------------------------------------------- | ------- | --------------------------------------------------------------------- |
| `GET /api/v1/health`                         | Público | Estado, nombre y versión                                              |
| `POST /api/v1/pair`                          | Código  | Cambia un código de emparejado por un token                           |
| `GET /api/v1/discover`                       | Consola | Destacados y filas de Descubrir                                       |
| `GET /api/v1/genres`                         | Consola | Géneros y cuántos juegos tiene cada uno                               |
| `GET /api/v1/games`                          | Consola | Catálogo: `q`, `platform`, `genre`, `ids`, `sort`, `page`, `pageSize` |
| `GET /api/v1/games/:id`                      | Consola | Ficha                                                                 |
| `GET`, `HEAD /api/v1/games/:id/download`     | Consola | Paquete, con `Range`, `If-Range` y `ETag`                             |
| `GET /api/v1/games/:id/cover`                | Firma   | Carátula, con la dirección firmada que da el catálogo                 |
| `GET /api/v1/games/:id/media/:mediaId`       | Firma   | Fondo o captura                                                       |
| `GET /api/v1/store/update`                   | Consola | Última versión de la tienda. `refresh=true` la vuelve a buscar        |
| `GET`, `HEAD /api/v1/store/package/:version` | Consola | Su paquete, con `Range`, `If-Range` y `ETag`                          |
| `/api/v1/admin/sources`, `games`, `devices`  | Admin   | Orígenes, juegos y consolas                                           |
| `GET`, `POST /api/v1/admin/info`             | Admin   | Juegos sin ficha y búsqueda en PlayStation Store                      |
| `/api/v1/admin/jobs`, `events`               | Admin   | Trabajos y su progreso en directo (SSE)                               |

Los tipos están en [`packages/contracts/src/types.ts`](../packages/contracts/src/types.ts).
