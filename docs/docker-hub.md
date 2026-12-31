# Vault5

**English** | [Español](#vault5-en-español)

Server for [Vault5](https://github.com/niko22493/Vault5): your own catalogue for your PS4 and PS5 packages, with
a console app that downloads and installs them with the controller.

- Gathers the files from your NAS (SMB, FTP, SFTP), a folder or the web, and shows them with covers,
  descriptions and screenshots.
- Scans your sources from time to time: new packages come in by themselves and it tells you which are gone.
- Links updates and DLC to each game, so you choose what to install.
- Supports `.pkg` packages, `.ffpkg` and `.exfat` images, and games in folders.
- Each account can have an age limit and hidden games.
- Notifies your phone of new games and finished installs, through ntfy, Discord or your own service.
- Backs up its data and restores it from the panel.
- The console finds it by itself on the local network. Sign in with a QR code or username and password.
- From the web panel, in English or Spanish, you can also install games on a connected console.

Use it with copies of games you have the right to use. Vault5 includes no content and no links to any.

## Deploy with Docker Compose

1. Create a folder with this `docker-compose.yml`:

   ```yaml
   services:
     vault5:
       image: niko22493/vault5:latest
       restart: unless-stopped
       init: true
       ports:
         - '8787:8787'
         - '8787:8787/udp'
       environment:
         VAULT5_ADMIN_USER: ${VAULT5_ADMIN_USER:-admin}
         VAULT5_ADMIN_PASSWORD: ${VAULT5_ADMIN_PASSWORD:?Missing in .env}
         VAULT5_SECRET_KEY: ${VAULT5_SECRET_KEY:?Missing in .env}
         VAULT5_SERVER_NAME: Vault5
       volumes:
         - data:/data
         - ./library:/library:ro
       read_only: true
       tmpfs:
         - /tmp
       cap_drop:
         - ALL
       security_opt:
         - no-new-privileges:true

   volumes:
     data:
   ```

2. Next to it, create a `.env` file:

   ```sh
   VAULT5_ADMIN_USER=admin
   VAULT5_ADMIN_PASSWORD='your password, 8 characters or more'
   VAULT5_SECRET_KEY=a-random-value-of-32-characters-or-more
   ```

   This command generates a value for `VAULT5_SECRET_KEY`:

   ```sh
   docker run --rm node:26-slim node -p "crypto.randomBytes(32).toString('hex')"
   ```

3. Start it with `docker compose up -d`.
4. Open `http://SERVER-IP:8787`, sign in with that user and add your packages in **Sources**. For the ones in
   the `library` folder, choose **Server folder**.
5. Install the `.pkg` from the [latest version](https://github.com/niko22493/Vault5/releases/latest) on the PS5.
   When you open it, it will show your server: choose it and scan the QR code with your phone.

## Environment variables

| Variable                    | Default      | What it does                                                                                                      |
| --------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------- |
| `VAULT5_ADMIN_USER`         | `admin`      | Administrator username                                                                                            |
| `VAULT5_ADMIN_PASSWORD`     | Required     | Their password, 8 characters or more                                                                              |
| `VAULT5_SECRET_KEY`         | Required     | Encrypts source credentials. 32 characters or more. If you change it, enter them again                            |
| `VAULT5_SERVER_NAME`        | `Vault5`     | Name shown on the console                                                                                         |
| `VAULT5_DISCOVERY`          | `on`         | Answers consoles looking for servers on the network, or `off`                                                     |
| `VAULT5_PUBLIC_PORT`        | Internal one | Published TCP port, if it isn't 8787                                                                              |
| `VAULT5_GAME_INFO`          | `manual`     | When to look up info in PlayStation Store, sending it IDs and titles: `manual`, `auto` (after each scan) or `off` |
| `VAULT5_GAME_INFO_LANGUAGE` | `es`         | Language of that info: `es` or `en`                                                                               |
| `VAULT5_STORE_UPDATES`      | `on`         | Checks GitHub for new versions of the console app                                                                 |
| `VAULT5_TRUST_PROXY`        | `false`      | `true` only if it is always reached through a reverse proxy                                                       |
| `VAULT5_CORS_ORIGINS`       | Empty        | Websites allowed to use the API, separated by commas                                                              |
| `LOG_LEVEL`                 | `info`       | `fatal`, `error`, `warn`, `info`, `debug` or `silent`                                                             |

If you change the administrator password in the panel, it is respected. If you forget it, change the variable
and recreate the container with `docker compose up -d`.

## Ports and volumes

| Path or port | What it is for                                                        |
| ------------ | --------------------------------------------------------------------- |
| `8787/tcp`   | Web panel, API and downloads                                          |
| `8787/udp`   | Lets the console find the server. It must be 8787 on your machine too |
| `/data`      | Catalogue, accounts, consoles, images and backups                     |
| `/library`   | Your packages, for the **Server folder** source. Read-only is enough  |

The process runs as user 1000, without privileges. If you use a folder for `/data` instead of a volume, give
that user write permission.

To use port 9000, for example, publish `9000:8787` and `8787:8787/udp`, and set `VAULT5_PUBLIC_PORT: 9000`.

## Update and back up

```sh
docker compose pull
docker compose up -d
```

The server makes a backup every week and keeps the last 7 in `/data/backups`. In **Backups** you can change how
often, make one, download it and restore it. They don't include the games. Keep `VAULT5_SECRET_KEY` somewhere
else: without it, source credentials can't be decrypted.

## Tags

| Tag      | What it gets                 |
| -------- | ---------------------------- |
| `latest` | The latest published version |
| `0.11`   | Fixes for that minor version |
| `0.11.0` | Always the same version      |

All of them work on `linux/amd64` and `linux/arm64`, including a 64-bit Raspberry Pi.

## Security

On the local network, traffic is not encrypted. Don't open port 8787 on the router: to connect from the
Internet, use a domain with HTTPS.
[How to do it](https://github.com/niko22493/Vault5/blob/main/docs/server.md#domain-and-reverse-proxy).

## More information

- [Sources, game info, accounts, notifications and API](https://github.com/niko22493/Vault5/blob/main/docs/server.md)
- [Install the app on the PS5](https://github.com/niko22493/Vault5/blob/main/docs/ps5-integration.md)
- [Report a problem](https://github.com/niko22493/Vault5/issues)

GPL-3.0-or-later license.

---

# Vault5 en español

[English](#vault5) | **Español**

Servidor de [Vault5](https://github.com/niko22493/Vault5): un catálogo propio para tus paquetes de PS4 y
PS5, con una aplicación para la consola que los descarga e instala con el mando.

- Reúne los ficheros de tu NAS (SMB, FTP, SFTP), de una carpeta o de la web, y los muestra con
  carátulas, descripciones y capturas.
- Escanea los orígenes cada cierto tiempo: los paquetes nuevos entran solos y avisa de los que ya no están.
- Asocia las actualizaciones y los DLC a cada juego, para elegir qué instalar.
- Admite paquetes `.pkg`, imágenes `.ffpkg` y `.exfat`, y juegos en carpeta.
- Cada cuenta puede tener un límite de edad y juegos ocultos.
- Avisa en el móvil de los juegos nuevos y de las instalaciones terminadas, con ntfy, Discord o tu propio servicio.
- Hace copias de seguridad de sus datos y las restaura desde el panel.
- La consola lo encuentra sola en la red local. Se entra con un código QR o con usuario y contraseña.
- Desde el panel web, en español o en inglés, también puedes instalar juegos en una consola conectada y ver cómo van.

Úsalo con copias de juegos que tengas derecho a usar. Vault5 no incluye contenido ni enlaces a él.

## Desplegar con Docker Compose

1. Crea una carpeta con este `docker-compose.yml`:

   ```yaml
   services:
     vault5:
       image: niko22493/vault5:latest
       restart: unless-stopped
       init: true
       ports:
         - '8787:8787'
         - '8787:8787/udp'
       environment:
         VAULT5_ADMIN_USER: ${VAULT5_ADMIN_USER:-admin}
         VAULT5_ADMIN_PASSWORD: ${VAULT5_ADMIN_PASSWORD:?Falta en .env}
         VAULT5_SECRET_KEY: ${VAULT5_SECRET_KEY:?Falta en .env}
         VAULT5_SERVER_NAME: Vault5
       volumes:
         - data:/data
         - ./library:/library:ro
       read_only: true
       tmpfs:
         - /tmp
       cap_drop:
         - ALL
       security_opt:
         - no-new-privileges:true

   volumes:
     data:
   ```

2. Al lado, crea un fichero `.env`:

   ```sh
   VAULT5_ADMIN_USER=admin
   VAULT5_ADMIN_PASSWORD='tu contraseña, de 8 caracteres o más'
   VAULT5_SECRET_KEY=un-valor-aleatorio-de-32-caracteres-o-mas
   ```

   Este comando genera un valor para `VAULT5_SECRET_KEY`:

   ```sh
   docker run --rm node:26-slim node -p "crypto.randomBytes(32).toString('hex')"
   ```

3. Arranca con `docker compose up -d`.
4. Abre `http://IP-DEL-SERVIDOR:8787`, entra con ese usuario y añade tus paquetes en **Orígenes**. Para
   los de la carpeta `library`, elige **Carpeta del servidor**.
5. Instala en la PS5 el `.pkg` de la
   [última versión](https://github.com/niko22493/Vault5/releases/latest). Al abrirlo mostrará tu
   servidor: elígelo y escanea el código QR con el móvil.

## Variables de entorno

| Variable                    | Valor normal | Para qué sirve                                                                                                      |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------- |
| `VAULT5_ADMIN_USER`         | `admin`      | Usuario del administrador                                                                                           |
| `VAULT5_ADMIN_PASSWORD`     | Obligatoria  | Su contraseña, de 8 caracteres o más                                                                                |
| `VAULT5_SECRET_KEY`         | Obligatoria  | Cifra las credenciales de los orígenes. 32 caracteres o más. Si la cambias, tendrás que volver a escribirlas        |
| `VAULT5_SERVER_NAME`        | `Vault5`     | Nombre que muestra la consola                                                                                       |
| `VAULT5_DISCOVERY`          | `on`         | Responde a las consolas que buscan servidores en la red. `off` lo desactiva                                         |
| `VAULT5_PUBLIC_PORT`        | El interno   | Puerto TCP publicado, si no es el 8787                                                                              |
| `VAULT5_GAME_INFO`          | `manual`     | Cuándo busca fichas en PlayStation Store, a la que envía ID y títulos: `manual`, `auto` (tras cada escaneo) u `off` |
| `VAULT5_GAME_INFO_LANGUAGE` | `es`         | Idioma de esas fichas: `es` o `en`                                                                                  |
| `VAULT5_STORE_UPDATES`      | `on`         | Busca en GitHub versiones nuevas de la aplicación de la consola                                                     |
| `VAULT5_TRUST_PROXY`        | `false`      | `true` solo si se llega siempre a través de un proxy inverso                                                        |
| `VAULT5_CORS_ORIGINS`       | Vacío        | Webs autorizadas a usar la API, separadas por comas                                                                 |
| `LOG_LEVEL`                 | `info`       | `fatal`, `error`, `warn`, `info`, `debug` o `silent`                                                                |

Si cambias la contraseña del administrador en el panel, se respeta. Si la olvidas, cambia la variable y vuelve
a crear el contenedor con `docker compose up -d`.

## Puertos y volúmenes

| Ruta o puerto | Para qué sirve                                                                   |
| ------------- | -------------------------------------------------------------------------------- |
| `8787/tcp`    | Panel web, API y descargas                                                       |
| `8787/udp`    | Que la consola encuentre el servidor. Tiene que ser el 8787 también en tu equipo |
| `/data`       | Catálogo, cuentas, consolas, imágenes y copias de seguridad                      |
| `/library`    | Tus paquetes, para el origen **Carpeta del servidor**. Basta con solo lectura    |

El proceso se ejecuta con el usuario 1000, sin privilegios. Si usas una carpeta para `/data` en lugar de
un volumen, dale permiso de escritura a ese usuario.

Para usar el puerto 9000, por ejemplo, publica `9000:8787` y `8787:8787/udp`, y define
`VAULT5_PUBLIC_PORT: 9000`.

## Actualizar y hacer copias

```sh
docker compose pull
docker compose up -d
```

El servidor hace una copia cada semana y guarda las 7 últimas en `/data/backups`. En **Copias** puedes cambiar
cada cuánto se hacen, hacer una, descargarla y restaurarla. No incluyen los juegos. Guarda aparte
`VAULT5_SECRET_KEY`: sin ella, las credenciales de los orígenes no se pueden descifrar.

## Etiquetas

| Etiqueta | Qué recibe                        |
| -------- | --------------------------------- |
| `latest` | La última versión publicada       |
| `0.11`   | Los arreglos de esa versión menor |
| `0.11.0` | Siempre la misma versión          |

Todas valen para `linux/amd64` y `linux/arm64`, incluida una Raspberry Pi de 64 bits.

## Seguridad

En la red local el tráfico va sin cifrar. No abras el puerto 8787 en el router: para entrar desde
Internet usa un dominio con HTTPS.
[Cómo hacerlo](https://github.com/niko22493/Vault5/blob/main/docs/servidor.md#dominio-y-proxy-inverso).

## Más información

- [Orígenes, fichas, cuentas, avisos y API](https://github.com/niko22493/Vault5/blob/main/docs/servidor.md)
- [Instalar la aplicación en la PS5](https://github.com/niko22493/Vault5/blob/main/docs/integracion-ps5.md)
- [Avisar de un problema](https://github.com/niko22493/Vault5/issues)

Licencia GPL-3.0-or-later.
