# Vault5

[English](README.md) | **Español**

Catálogo self-hosted para tus paquetes de PS4 y PS5, con una aplicación homebrew para la consola.
El servidor corre en Docker, reúne los ficheros que tienes en tu NAS, en un FTP o en la web, y la PS5
los descarga e instala con el mando.

> **Estado: en desarrollo.** Se ha probado en una PS5 con firmware 14.23, kstuff-ng y ShadowMount+: se
> instala como paquete, conecta con el servidor, y descarga e instala juegos. Las funciones más nuevas aún
> no se han probado en la consola: la lista está en [docs/integracion-ps5.md](docs/integracion-ps5.md).

Úsalo con copias de juegos que tengas derecho a usar. Vault5 no incluye contenido ni enlaces a él.

## Qué ofrece

- **Descubrir:** destacados, lo nuevo desde tu última visita, tus colecciones, mejor valorados y filas por
  género.
- **Biblioteca:** cuadrícula de carátulas con resultados según escribes, orden y filtros por plataforma y género.
- **Ficha de cada juego:** descripción, género, año, nota, tráiler, capturas a pantalla completa y juegos
  parecidos.
- **Favoritos y descargas:** cola con pausa, reanudación, comprobación del hash y espacio libre. Continúa
  sola al volver a abrir la tienda y avisa al terminar. Puedes cambiar el orden, limitar la velocidad y
  elegir el disco, también uno USB.
- **Paquetes, imágenes y carpetas:** además de `.pkg`, admite `.ffpkg`, `.exfat` y juegos en carpeta, que
  monta ShadowMount+.
- **Juegos instalados:** marca los que ya tienes en la consola y los que tienen una versión más nueva en tu
  servidor, y los abre con **Jugar**. Con ShadowMount+, muestra cuánto ocupan y los desinstala.
- **Aviso de firmware:** dice si un juego de PS5 pide un sistema posterior al de la consola, antes de
  descargarlo.
- **Diagnóstico:** comprueba de una vez el servidor, el cargador, ShadowMount+ y los discos, y explica qué
  hacer si algo falla.
- **Modo directo, en pruebas:** la consola instala mientras descarga, sin guardar antes el paquete.
- **Actualizaciones y DLC:** se asocian a cada juego y eliges cuáles instalar.
- **Seis idiomas:** la tienda está en español, inglés, francés, alemán, italiano y portugués, y el panel web,
  en español e inglés.
- **Conexión sin escribir direcciones:** la consola encuentra el servidor en tu red y entras con un código
  QR o con usuario y contraseña.
- **Panel web:** orígenes, colecciones, edición de fichas, de una en una o varias a la vez, con búsqueda
  opcional en PlayStation Store, e instalaciones a distancia. De cada consola ves los juegos instalados, el
  espacio libre y el último diagnóstico.
- **Historial de instalaciones:** quién instaló qué, en qué consola y cuándo, y por qué falló si falló.
- **Avisos en la tienda:** qué se ha instalado, qué ha fallado y por qué, y qué juegos nuevos hay, con una lista de
  los últimos.
- **Avisos en el móvil:** cuando entra un juego o termina una instalación, con ntfy, Discord o tu propio
  servicio.
- **Colecciones automáticas:** pones las reglas, como «PS5, rol, nota de 80 o más», y los juegos entran solos.
- **Estadísticas:** espacio por origen, ficheros duplicados y juegos más instalados.
- **Cuentas con permisos:** límite de edad y juegos ocultos en cada una. Los favoritos van con la cuenta y se
  comparten entre sus consolas.
- **Copias de seguridad:** a mano o programadas, y se restauran desde el panel.
- **Escaneo automático:** los paquetes nuevos entran solos en el catálogo, y avisa de los que ya no están.
- **Actualizaciones desde la consola:** la tienda avisa de cada versión nueva, la descarga y se instala.

## Arquitectura

```mermaid
flowchart LR
  subgraph origenes [Tus orígenes]
    HTTP[HTTP / HTTPS]
    SMB[SMB / Samba]
    FTP[FTP / FTPS / SFTP]
    LOCAL[Carpeta local]
  end
  origenes --> BACKEND[Backend en Docker<br/>API, catálogo y panel web]
  NAVEGADOR[Tu navegador] -- administrar --> BACKEND
  BACKEND -- "catálogo y descargas<br/>IP:puerto o HTTPS" --> TIENDA[Tienda en la PS5]
  TIENDA --> INSTALADOR[Instalador intercambiable]
```

| Carpeta                  | Contenido                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `apps/backend`           | API REST con Fastify y SQLite, conectores de origen y panel web                                                      |
| `apps/ps5-store`         | Aplicación para la PS5, escrita con React sobre `ps5-react`                                                          |
| `apps/preview`           | Vista previa en el navegador, con servidor simulado y panel de pruebas                                               |
| `packages/contracts`     | Tipos y validación que comparten el backend y la tienda                                                              |
| `packages/ps5-react-web` | Versión para navegador de la parte de `@ps5-react/core` que usa la tienda                                            |
| `docs`                   | [Servidor](docs/servidor.md), [PS5](docs/integracion-ps5.md) y [auditoría de ps5-react](docs/auditoria-ps5-react.md) |

La consola nunca ve las credenciales de tus orígenes: siempre descarga a través del backend.

## Arrancar el servidor con Docker

Necesitas Docker con Compose. La imagen está en
[Docker Hub](https://hub.docker.com/r/niko22493/vault5): en [docs/docker-hub.md](docs/docker-hub.md) tienes
el `docker-compose.yml` para usarla sin clonar nada y todas las variables.

Para compilarla desde este repositorio:

1. Copia la configuración de ejemplo:

   ```sh
   cp .env.example .env
   ```

2. En `.env`, escribe la contraseña del administrador en `VAULT5_ADMIN_PASSWORD` y, en
   `VAULT5_SECRET_KEY`, un valor aleatorio como el que da este comando:

   ```sh
   docker run --rm node:26-slim node -p "crypto.randomBytes(32).toString('hex')"
   ```

3. Arranca:

   ```sh
   docker compose up -d --build
   ```

4. Abre `http://IP-DEL-SERVIDOR:8787` y entra con el usuario `admin` y esa contraseña.
5. En **Orígenes**, añade uno, pulsa **Probar** y luego **Escanear**. Los juegos aparecerán en
   **Biblioteca**. Los orígenes HTTP no se pueden escanear, así que ahí cada juego se añade por su
   ruta.
6. Pulsa **Buscar fichas** en **Biblioteca** para completar descripciones, capturas y tráilers. Envía los
   ID y títulos a PlayStation Store: [más detalles](docs/servidor.md#fichas-de-los-juegos).

En [docs/servidor.md](docs/servidor.md) tienes cada tipo de origen, las cuentas, los DLC, los avisos,
las copias de seguridad, las actualizaciones y la seguridad.

## Instalar la aplicación en la PS5

Descarga `Vault5-PS5-vX.Y.Z.pkg` de la
[última versión](https://github.com/niko22493/Vault5/releases/latest) e instálalo como cualquier otro
paquete. Es un fpkg nativo de PS5 para firmwares hasta el 14.42 y necesita un entorno homebrew que los
admita, como kstuff-ng 1.06 o posterior.

Solo hay que hacerlo una vez: después, la propia tienda avisa de las versiones nuevas y las instala. Si
usabas la carpeta `PPSA99105` de la 0.3.0 o anterior, bórrala antes. Todo esto se explica en
[docs/integracion-ps5.md](docs/integracion-ps5.md#instalar-en-la-consola).

## Conectar la PS5

Al abrir la tienda aparecen los servidores de tu red. Elige el tuyo y entra de una de estas dos formas:

- **Código QR:** escanéalo con el móvil, inicia sesión y pulsa **Conectar**. También puedes escribir el
  código a mano en **Consolas > Conectar consola**, en el panel web.
- **Usuario y contraseña:** escríbelos con el mando.

Si no aparece, o si está detrás de un dominio, elige **Escribir la dirección**:

| Dónde está el servidor | Qué escribir          | Requisitos                                   |
| ---------------------- | --------------------- | -------------------------------------------- |
| En tu red local        | `192.168.1.20:8787`   | Misma red. Conviene fijar la IP en el router |
| Detrás de un dominio   | `vault.midominio.com` | HTTPS mediante un proxy inverso              |

Fuera de la red local solo se admite HTTPS. Puedes guardar varios servidores y cambiar entre ellos.
Si pierdes una consola, desconéctala en el apartado **Consolas** del panel.

Para usar un dominio, apunta su DNS al servidor, define `VAULT5_DOMAIN` en `.env` y arranca con Caddy,
que obtiene el certificado:

```sh
docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --build
```

## Vista previa en Windows, Linux y macOS

Permite desarrollar y probar la tienda sin consola. Solo necesitas [Node.js](https://nodejs.org) 24 o
posterior, y los pasos son iguales en los tres sistemas:

```sh
npm ci
npm run preview
```

Abre <http://localhost:5173>. Los cambios en el código se ven al guardar. A la derecha tienes un panel
para simular cortes de red, latencia, errores de descarga, hash incorrecto, falta de espacio, juegos ya
instalados y fallos del instalador.

| Mando    | Teclado   | Mando     | Teclado |
| -------- | --------- | --------- | ------- |
| Cruceta  | Flechas   | L1 / R1   | Q / E   |
| Equis    | Intro     | L2 / R2   | Z / C   |
| Círculo  | Retroceso | Options   | O       |
| Cuadrado | F         | Triángulo | T       |

También puedes conectar un DualSense por USB o Bluetooth y pulsar cualquier botón.

Para probar contra tu servidor en lugar del simulado, añade
`VAULT5_CORS_ORIGINS=http://localhost:5173` a su `.env`, reinícialo y conéctalo desde **Servidores**.

Esta vista previa dibuja con el navegador, así que puede haber diferencias con la consola. La nativa
de `ps5-react` usa el motor real y funciona en macOS, Linux y Windows con WSL 2:
[cómo usarla](docs/integracion-ps5.md#vista-previa-nativa).

## Desarrollo

```sh
npm run backend    # Backend sin Docker, con recarga. Lee .env
npm test           # Tests
npm run check      # Lint, tipos, tests y compilación
```

Los commits siguen Conventional Commits, en inglés y en español, y las versiones, SemVer: `fix:` sube el
parche y `feat:`, la versión menor. El `CHANGELOG.md` y los tags `vX.Y.Z` son automáticos. La guía completa,
que también explica cómo traducir, está en [CONTRIBUTING.es.md](CONTRIBUTING.es.md).

## Licencia

[GPL-3.0-or-later](LICENSE), la misma que `ps5-react`, con el que se combina la aplicación. Si
redistribuyes la aplicación compilada, conserva esta atribución: «PS5 React — created by half144 and
PS5 React contributors». La tipografía Inter usa la
[SIL Open Font License](apps/ps5-store/src/assets/OFL.txt).

PlayStation, PS4, PS5 y sus logotipos son marcas de Sony Interactive Entertainment y no están cubiertos
por esta licencia. Se usan solo para indicar la consola de cada juego. Vault5 no tiene relación con Sony.
