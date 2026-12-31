# Vault5

Servidor de [Vault5](https://github.com/niko22493/Vault5): un catálogo propio para tus paquetes de PS4 y
PS5, con una aplicación para la consola que los descarga e instala con el mando.

- Reúne los ficheros de tu NAS (SMB, FTP, SFTP), de una carpeta o de la web, y los muestra con
  carátulas, descripciones y capturas.
- Escanea los orígenes cada cierto tiempo: los paquetes nuevos entran solos y avisa de los que ya no están.
- Asocia las actualizaciones y los DLC a cada juego, para elegir qué instalar.
- Admite paquetes `.pkg`, imágenes `.ffpkg` y `.exfat`, y juegos en carpeta.
- Cada cuenta puede tener un límite de edad y juegos ocultos.
- Hace copias de seguridad de sus datos y las restaura desde el panel.
- La consola lo encuentra sola en la red local. Se entra con un código QR o con usuario y contraseña.
- Desde el panel web también puedes instalar juegos en una consola conectada y ver cómo van.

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

| Variable                | Valor normal | Para qué sirve                                                                                                      |
| ----------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------- |
| `VAULT5_ADMIN_USER`     | `admin`      | Usuario del administrador                                                                                           |
| `VAULT5_ADMIN_PASSWORD` | Obligatoria  | Su contraseña, de 8 caracteres o más                                                                                |
| `VAULT5_SECRET_KEY`     | Obligatoria  | Cifra las credenciales de los orígenes. 32 caracteres o más. Si la cambias, tendrás que volver a escribirlas        |
| `VAULT5_SERVER_NAME`    | `Vault5`     | Nombre que muestra la consola                                                                                       |
| `VAULT5_DISCOVERY`      | `on`         | Responde a las consolas que buscan servidores en la red. `off` lo desactiva                                         |
| `VAULT5_PUBLIC_PORT`    | El interno   | Puerto TCP publicado, si no es el 8787                                                                              |
| `VAULT5_GAME_INFO`      | `manual`     | Cuándo busca fichas en PlayStation Store, a la que envía ID y títulos: `manual`, `auto` (tras cada escaneo) u `off` |
| `VAULT5_STORE_UPDATES`  | `on`         | Busca en GitHub versiones nuevas de la aplicación de la consola                                                     |
| `VAULT5_TRUST_PROXY`    | `false`      | `true` solo si se llega siempre a través de un proxy inverso                                                        |
| `VAULT5_CORS_ORIGINS`   | Vacío        | Webs autorizadas a usar la API, separadas por comas                                                                 |
| `LOG_LEVEL`             | `info`       | `fatal`, `error`, `warn`, `info`, `debug` o `silent`                                                                |

`VAULT5_ADMIN_USER` y `VAULT5_ADMIN_PASSWORD` crean el administrador en el primer arranque. Si después
cambias la contraseña en el panel, se respeta. Si la olvidas, cambia la variable y vuelve a crear el
contenedor con `docker compose up -d`.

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

## Actualizar

```sh
docker compose pull
docker compose up -d
```

Al pasar de la 0.4.0 o anterior a la 0.5.0, añade antes `VAULT5_ADMIN_PASSWORD` al `.env`:
`VAULT5_ADMIN_TOKEN` ya no existe. Las consolas que ya estaban conectadas siguen funcionando.

## Copias de seguridad

El servidor hace una cada semana y guarda las 7 últimas en `/data/backups`. En **Copias** puedes cambiar cada
cuánto se hacen, hacer una al momento, descargarlas y restaurarlas. Incluyen el catálogo, las imágenes, las
cuentas y los orígenes, pero no los juegos.

Descarga alguna de vez en cuando y guarda aparte `VAULT5_SECRET_KEY`: sin ella, las credenciales de los
orígenes no se pueden descifrar.

## Etiquetas

| Etiqueta | Qué recibe                        |
| -------- | --------------------------------- |
| `latest` | La última versión publicada       |
| `0.10`   | Los arreglos de esa versión menor |
| `0.10.0` | Siempre la misma versión          |

Todas valen para `linux/amd64` y `linux/arm64`, incluida una Raspberry Pi de 64 bits.

## Seguridad

En la red local el tráfico va sin cifrar. No abras el puerto 8787 en el router: para entrar desde
Internet usa un dominio con HTTPS.
[Cómo hacerlo](https://github.com/niko22493/Vault5/blob/main/docs/servidor.md#dominio-y-proxy-inverso).

## Más información

- [Orígenes, fichas, cuentas y API](https://github.com/niko22493/Vault5/blob/main/docs/servidor.md)
- [Instalar la aplicación en la PS5](https://github.com/niko22493/Vault5/blob/main/docs/integracion-ps5.md)
- [Avisar de un problema](https://github.com/niko22493/Vault5/issues)

Licencia GPL-3.0-or-later.
