# Changelog / Cambios

From 0.1.0 on, release-please writes this file from the `feat:`, `fix:` and `perf:` commits.

A partir de la 0.1.0, release-please escribe este fichero con los commits `feat:`, `fix:` y `perf:`.

## [0.16.0](https://github.com/niko22493/Vault5/compare/v0.15.0...v0.16.0) (2027-01-02)


### Features / Novedades

* **store:** in-store notifications with a list of the latest ones / avisos propios en la tienda con una lista de los últimos ([0e21a1d](https://github.com/niko22493/Vault5/commit/0e21a1d94533cdd8a1626f912fc5476b9e594edc))

## [0.15.0](https://github.com/niko22493/Vault5/compare/v0.14.3...v0.15.0) (2027-01-02)


### Features / Novedades

* **server:** edit several games at once / edita varios juegos a la vez ([0d97624](https://github.com/niko22493/Vault5/commit/0d976249b55d66adeee0b35bb3efb8ff75577327))
* **server:** install history / historial de instalaciones ([1db41bf](https://github.com/niko22493/Vault5/commit/1db41bf0f0ad2f425cf4714864468593f6190e30))

## [0.14.3](https://github.com/niko22493/Vault5/compare/v0.14.2...v0.14.3) (2027-01-02)


### Performance / Rendimiento

* **server:** SMB shares without encryption are read many times faster / las carpetas SMB sin cifrado se leen muchas veces más rápido ([f4012f9](https://github.com/niko22493/Vault5/commit/f4012f9cbe379f0dfc0097ab3095c45186215cf4))

## [0.14.2](https://github.com/niko22493/Vault5/compare/v0.14.1...v0.14.2) (2027-01-02)


### Fixes / Correcciones

* **server:** SMB downloads are no longer cut off halfway / las descargas por SMB ya no se cortan a medias ([3a47a4e](https://github.com/niko22493/Vault5/commit/3a47a4e6b6911a5414920a3817787269c342aba4))
* **store:** the console's firmware shows again in Diagnostics / el firmware de la consola vuelve a aparecer en Diagnóstico ([18202b6](https://github.com/niko22493/Vault5/commit/18202b6132a74f242df91e3a3b9844509074400a))

## [0.14.1](https://github.com/niko22493/Vault5/compare/v0.14.0...v0.14.1) (2027-01-02)


### Fixes / Correcciones

* **server:** a known version is still offered if GitHub fails or the server restarts, and one without its package isn't taken as "nothing new" / una versión conocida se sigue ofreciendo si GitHub falla o el servidor se reinicia, y una sin su paquete ya no cuenta como «nada nuevo» ([11295df](https://github.com/niko22493/Vault5/commit/11295dfcdc846a8c91da383ff5e138ab50938d0a))
* **server:** it looks for each new version and downloads it by itself / busca y descarga cada versión nueva por su cuenta ([11295df](https://github.com/niko22493/Vault5/commit/11295dfcdc846a8c91da383ff5e138ab50938d0a))
* **server:** new versions of the store are found even when GitHub's hourly limit has run out / las versiones nuevas de la tienda se encuentran aunque se haya agotado el límite por hora de GitHub ([11295df](https://github.com/niko22493/Vault5/commit/11295dfcdc846a8c91da383ff5e138ab50938d0a))
* **store:** backgrounds in Library and Downloads drift slowly instead of standing still / los fondos de Biblioteca y Descargas se mueven despacio en lugar de estar quietos ([f527d34](https://github.com/niko22493/Vault5/commit/f527d34616d5714a52c33ca378288858d2fd9d5c))
* **store:** it checks for new versions while open and says so in Servers if it couldn't / busca versiones nuevas mientras está abierta y, si no ha podido, lo dice en Servidores ([fe72682](https://github.com/niko22493/Vault5/commit/fe72682459221800b6ac4b827a7707a7b637c0a4))
* **store:** it reads the PS5's own firmware instead of the one shown to PS4 games / lee el firmware propio de la PS5 y no el que se enseña a los juegos de PS4 ([7b5f7ee](https://github.com/niko22493/Vault5/commit/7b5f7ee0f41e9f7b04dff7f0eb0d6ea0516757ab))
* **store:** softer sound when switching sections with L1/R1 / sonido más suave al cambiar de sección con L1/R1 ([22dc1bf](https://github.com/niko22493/Vault5/commit/22dc1bfcd86911e7c2047f4602197602db6710fb))
* **store:** the carousel image also fades out at the top / la imagen del carrusel también se funde por arriba ([4c35c33](https://github.com/niko22493/Vault5/commit/4c35c339d34fd633fa54ba5cd8c5a3bcbc262baf))
* **store:** the Library background no longer goes black when a filter changes, and always fades / el fondo de la Biblioteca ya no se queda en negro al cambiar un filtro, y siempre se funde ([2f4de45](https://github.com/niko22493/Vault5/commit/2f4de4581ad4be21404c05c46eb416cd55d56290))

## [0.14.0](https://github.com/niko22493/Vault5/compare/v0.13.0...v0.14.0) (2027-01-01)


### Features / Novedades

* **server:** automatic collections that fill themselves with the games matching your rules / colecciones automáticas que se llenan solas con los juegos que cumplen tus reglas ([13061aa](https://github.com/niko22493/Vault5/commit/13061aaf35e4a2d9b2265d0c0e7897a54e2bd11b))
* **server:** Discover knows what arrived since each console's last visit, and each game has its similar ones / Descubrir sabe qué ha llegado desde la última visita de cada consola, y cada juego tiene sus parecidos ([13061aa](https://github.com/niko22493/Vault5/commit/13061aaf35e4a2d9b2265d0c0e7897a54e2bd11b))
* **server:** images and trailers are viewed straight from PlayStation Store, with a setting to save them on your server / las imágenes y los tráilers se ven directamente de PlayStation Store, con un ajuste para guardarlos en tu servidor ([13061aa](https://github.com/niko22493/Vault5/commit/13061aaf35e4a2d9b2265d0c0e7897a54e2bd11b))
* **server:** looking up a game also finds its trailer / al buscar la ficha de un juego también se encuentra su tráiler ([13061aa](https://github.com/niko22493/Vault5/commit/13061aaf35e4a2d9b2265d0c0e7897a54e2bd11b))
* **store:** "New since your last visit" row in Discover / fila «Nuevo desde tu última visita» en Descubrir ([0c667ae](https://github.com/niko22493/Vault5/commit/0c667ae4b6bdcc6688bb0ee4c91bdafe48918c8d))
* **store:** if the console can't reach PlayStation Store, images and trailers go through your server / si la consola no llega a PlayStation Store, las imágenes y los tráilers pasan por tu servidor ([0c667ae](https://github.com/niko22493/Vault5/commit/0c667ae4b6bdcc6688bb0ee4c91bdafe48918c8d))
* **store:** similar games at the end of each game's page / juegos parecidos al final de cada ficha ([0c667ae](https://github.com/niko22493/Vault5/commit/0c667ae4b6bdcc6688bb0ee4c91bdafe48918c8d))
* **store:** watch a game's trailer full screen, with pause and skipping / tráiler de cada juego a pantalla completa, con pausa y saltos ([0c667ae](https://github.com/niko22493/Vault5/commit/0c667ae4b6bdcc6688bb0ee4c91bdafe48918c8d))

## [0.13.0](https://github.com/niko22493/Vault5/compare/v0.12.0...v0.13.0) (2027-01-01)


### Features / Novedades

* **server:** favourites belong to the account, are shared between its consoles and are included in backups / los favoritos son de la cuenta, los comparten sus consolas y entran en las copias de seguridad ([9109279](https://github.com/niko22493/Vault5/commit/9109279170aaff78332e178970c7517016922855))
* **server:** scans read the firmware each PS5 game needs, and the panel warns before sending it to an older console / los escaneos leen el firmware que pide cada juego de PS5, y el panel avisa antes de mandarlo a una consola anterior ([9109279](https://github.com/niko22493/Vault5/commit/9109279170aaff78332e178970c7517016922855))
* **server:** the panel shows what each console has installed, its free space and its last diagnostics / el panel muestra qué tiene instalado cada consola, su espacio libre y su último diagnóstico ([9109279](https://github.com/niko22493/Vault5/commit/9109279170aaff78332e178970c7517016922855))
* **store:** favourites are kept in your account and sync between consoles / los favoritos se guardan en tu cuenta y se sincronizan entre consolas ([ee2e75f](https://github.com/niko22493/Vault5/commit/ee2e75ff4e105a4379a92ecd058839f47837daef))
* **store:** installed games have a Play button that opens them / los juegos instalados tienen un botón Jugar que los abre ([ee2e75f](https://github.com/niko22493/Vault5/commit/ee2e75ff4e105a4379a92ecd058839f47837daef))
* **store:** it warns before downloading a game that needs a newer firmware than the console has / avisa antes de descargar un juego que pide un firmware posterior al de la consola ([ee2e75f](https://github.com/niko22493/Vault5/commit/ee2e75ff4e105a4379a92ecd058839f47837daef))
* **store:** new diagnostics screen that checks the server, the loader, ShadowMount+ and the drives / nueva pantalla de diagnóstico que comprueba el servidor, el cargador, ShadowMount+ y los discos ([ee2e75f](https://github.com/niko22493/Vault5/commit/ee2e75ff4e105a4379a92ecd058839f47837daef))
* **store:** new interface sounds, deeper and softer / sonidos nuevos de la interfaz, más graves y suaves ([ee2e75f](https://github.com/niko22493/Vault5/commit/ee2e75ff4e105a4379a92ecd058839f47837daef))


### Fixes / Correcciones

* **preview:** focus moves between elements as it does on the console / el foco se mueve entre elementos igual que en la consola ([abb36fe](https://github.com/niko22493/Vault5/commit/abb36fef7469e0988c4e5d494b2f2d6ba8972b57))

## [0.12.0](https://github.com/niko22493/Vault5/compare/v0.11.1...v0.12.0) (2027-01-01)


### Performance / Rendimiento

* **server:** a scan reuses its SMB, SFTP or FTP connection instead of opening one per file / un escaneo reutiliza su conexión SMB, SFTP o FTP en vez de abrir una por fichero ([69b1292](https://github.com/niko22493/Vault5/commit/69b12929d9f492fb792924e2ac1b388e7ff1c154))
* **server:** listing the catalogue takes the same few database queries no matter how many games it shows / listar el catálogo hace las mismas pocas consultas a la base de datos sin importar cuántos juegos muestre ([69b1292](https://github.com/niko22493/Vault5/commit/69b12929d9f492fb792924e2ac1b388e7ff1c154))
* **server:** package details are read with fewer requests to the source / los datos de un paquete se leen con menos peticiones al origen ([69b1292](https://github.com/niko22493/Vault5/commit/69b12929d9f492fb792924e2ac1b388e7ff1c154))
* **server:** the panel is sent compressed, and the browser only downloads again what has changed / el panel se envía comprimido, y el navegador solo vuelve a descargar lo que ha cambiado ([69b1292](https://github.com/niko22493/Vault5/commit/69b12929d9f492fb792924e2ac1b388e7ff1c154))
* **store:** a download only redraws what shows it, not the whole screen / una descarga solo redibuja lo que la muestra, no toda la pantalla ([4e89045](https://github.com/niko22493/Vault5/commit/4e8904500c5acc551f4c8fbbc4e381681e91cb91))
* **store:** moving around Discover no longer redraws every row / al moverse por Descubrir ya no se redibujan todas las filas ([4e89045](https://github.com/niko22493/Vault5/commit/4e8904500c5acc551f4c8fbbc4e381681e91cb91))

## [0.11.1](https://github.com/niko22493/Vault5/compare/v0.11.0...v0.11.1) (2027-01-01)


### Fixes / Correcciones

* **server:** a folder that can't be opened no longer makes the whole scan fail / una carpeta que no se puede abrir ya no hace fallar todo el escaneo ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** a rejected QR code can't be approved afterwards, and requesting many no longer blocks other consoles / un código QR rechazado ya no se puede aprobar después, y pedir muchos no bloquea a otras consolas ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** adding by hand a package that had gone missing makes it visible again / al añadir a mano un paquete que faltaba, vuelve a verse ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** changing VAULT5_SECRET_KEY no longer stops the server, and each source asks for its credentials again / cambiar VAULT5_SECRET_KEY ya no detiene el servidor, y cada origen pide de nuevo sus credenciales ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** direct mode addresses stop working when the console is disconnected or its account loses access to the game / las direcciones del modo directo dejan de servir al quitar la consola o si su cuenta ya no puede ver el juego ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** expired sessions no longer lock everyone else out / una sesión caducada ya no deja fuera a los demás ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** many simultaneous passwords no longer get past the attempt limit / muchas contraseñas a la vez ya no se saltan el límite de intentos ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** packages no longer in their source can't be sent to a console / lo que ya no está en su origen no se puede mandar a una consola ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** queued jobs are cancelled right away / los trabajos en espera se cancelan al momento ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** the panel stops receiving live updates when the session is closed / el panel deja de recibir avisos en directo al cerrar la sesión ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **server:** uploading an image keeps the unsaved changes on the game page, and Jobs no longer redraws with every step / subir una imagen conserva los cambios sin guardar de la ficha, y Trabajos ya no se redibuja con cada avance ([2336803](https://github.com/niko22493/Vault5/commit/233680367abdb7c045bf69006273935cbcc8252a))
* **store:** cancelling a folder or image game while the console is being checked no longer mounts it / cancelar un juego en carpeta o imagen mientras se comprueba la consola ya no lo monta ([12833fe](https://github.com/niko22493/Vault5/commit/12833fe37f0b00f4a363d0439d6f587844ae937e))

## [0.11.0](https://github.com/niko22493/Vault5/compare/v0.10.0...v0.11.0) (2026-12-31)


### Features / Novedades

* **server:** phone notifications for new games and finished or failed installs / avisos en el móvil de juegos nuevos y de instalaciones terminadas o fallidas ([dd13e51](https://github.com/niko22493/Vault5/commit/dd13e5175d242143f850e1f36fcd7d0a3370c564))
* **server:** statistics with space per source, duplicates and most installed games / estadísticas con el espacio por origen, los duplicados y lo más instalado ([dd13e51](https://github.com/niko22493/Vault5/commit/dd13e5175d242143f850e1f36fcd7d0a3370c564))
* **server:** verify the hash of updates and DLC too / verifica también el hash de las actualizaciones y los DLC ([dd13e51](https://github.com/niko22493/Vault5/commit/dd13e5175d242143f850e1f36fcd7d0a3370c564))
* **server:** web panel, messages and game info in English or Spanish / panel web, mensajes y fichas en español o en inglés ([dd13e51](https://github.com/niko22493/Vault5/commit/dd13e5175d242143f850e1f36fcd7d0a3370c564))
* **store:** damaged updates and DLC can't be installed / las actualizaciones y los DLC dañados no se pueden instalar ([6400489](https://github.com/niko22493/Vault5/commit/6400489423000b9614fe7713733a916dec63f324))
* **store:** English, French, German, Italian and Portuguese, besides Spanish / inglés, francés, alemán, italiano y portugués, además de español ([6400489](https://github.com/niko22493/Vault5/commit/6400489423000b9614fe7713733a916dec63f324))
* **store:** sounds and controller vibration when navigating / sonidos y vibración del mando al navegar ([6400489](https://github.com/niko22493/Vault5/commit/6400489423000b9614fe7713733a916dec63f324))
* **store:** the library shows results as you type / la biblioteca muestra los resultados según escribes ([6400489](https://github.com/niko22493/Vault5/commit/6400489423000b9614fe7713733a916dec63f324))
* **store:** the library uses the selected game as its background / la biblioteca usa de fondo el juego seleccionado ([6400489](https://github.com/niko22493/Vault5/commit/6400489423000b9614fe7713733a916dec63f324))


### Fixes / Correcciones

* **server:** searching ignores accents / la búsqueda no distingue las tildes ([dd13e51](https://github.com/niko22493/Vault5/commit/dd13e5175d242143f850e1f36fcd7d0a3370c564))
* **store:** download cards no longer cover the button hints / las tarjetas de descargas ya no tapan la ayuda de los botones ([6400489](https://github.com/niko22493/Vault5/commit/6400489423000b9614fe7713733a916dec63f324))

## [0.10.0](https://github.com/niko22493/Vault5/compare/v0.9.0...v0.10.0) (2026-12-31)


### Features / Novedades

* **server:** catalogue and serve games as images (.ffpkg, .exfat) or folders / cataloga y sirve juegos en imagen (.ffpkg, .exfat) o en carpeta ([e0a2a07](https://github.com/niko22493/Vault5/commit/e0a2a0711d852222829e294048b9891ab4afcd8e))
* **server:** your own collections, shown as rows in Discover / colecciones propias que salen como filas de Descubrir ([e0a2a07](https://github.com/niko22493/Vault5/commit/e0a2a0711d852222829e294048b9891ab4afcd8e))
* **server:** backups from the panel, by hand or scheduled, and restore / copias de seguridad desde el panel, a mano o programadas, y restauración ([e0a2a07](https://github.com/niko22493/Vault5/commit/e0a2a0711d852222829e294048b9891ab4afcd8e))
* **server:** permissions for each account, with an age limit and hidden games / permisos por cuenta, con límite de edad y juegos ocultos ([e0a2a07](https://github.com/niko22493/Vault5/commit/e0a2a0711d852222829e294048b9891ab4afcd8e))
* **store:** choose the drive downloads are saved to, including a USB one / elige en qué disco se guardan las descargas, también en uno USB ([f207c3f](https://github.com/niko22493/Vault5/commit/f207c3fccb27731d26642a898e38b1c5833db95e))
* **store:** image and folder games, downloaded in full and mounted by ShadowMount+ / juegos en imagen o carpeta, que se descargan enteros y monta ShadowMount+ ([f207c3f](https://github.com/niko22493/Vault5/commit/f207c3fccb27731d26642a898e38b1c5833db95e))
* **store:** speed limit and adjustable queue order / límite de velocidad y orden de la cola modificable ([f207c3f](https://github.com/niko22493/Vault5/commit/f207c3fccb27731d26642a898e38b1c5833db95e))
* **store:** storage screen, with the size of each game and the option to uninstall it / pantalla de almacenamiento, con lo que ocupa cada juego y la opción de desinstalarlo ([f207c3f](https://github.com/niko22493/Vault5/commit/f207c3fccb27731d26642a898e38b1c5833db95e))

## [0.9.0](https://github.com/niko22493/Vault5/compare/v0.8.0...v0.9.0) (2026-12-31)


### Features / Novedades

* **store:** glossy translucent panels throughout the app / paneles translúcidos con brillo en toda la aplicación ([ad7b5c6](https://github.com/niko22493/Vault5/commit/ad7b5c67e6041609712ec2af11df3f7ae4c30cab))


### Fixes / Correcciones

* **store:** the information panel is no longer too short for long descriptions / el panel de información ya no se queda corto con las sinopsis largas ([ad7b5c6](https://github.com/niko22493/Vault5/commit/ad7b5c67e6041609712ec2af11df3f7ae4c30cab))

## [0.8.0](https://github.com/niko22493/Vault5/compare/v0.7.0...v0.8.0) (2026-12-31)


### Features / Novedades

* **server:** report packages that are no longer in their source, and stop offering them to consoles / avisa de los paquetes que ya no están en su origen, y deja de ofrecerlos a las consolas ([34fc7fb](https://github.com/niko22493/Vault5/commit/34fc7fbcabfdf320e98215d181d6a087b5e75fd1))
* **server:** scan the sources from time to time and keep the info of moved packages / escanea los orígenes cada cierto tiempo y conserva la ficha de los paquetes movidos ([34fc7fb](https://github.com/niko22493/Vault5/commit/34fc7fbcabfdf320e98215d181d6a087b5e75fd1))
* **store:** mark installed games and point out those with a newer version / marca los juegos instalados y avisa de los que tienen una versión más nueva ([34fc7fb](https://github.com/niko22493/Vault5/commit/34fc7fbcabfdf320e98215d181d6a087b5e75fd1))
* **store:** experimental direct mode, which installs while downloading without saving the package first / modo directo en pruebas, que instala mientras descarga sin guardar antes el paquete ([34fc7fb](https://github.com/niko22493/Vault5/commit/34fc7fbcabfdf320e98215d181d6a087b5e75fd1))
* **store:** pause downloads, carry on when reopened, avoid rest mode and notify when finished / pausa las descargas, las continúa al volver a abrirse, evita el reposo y avisa al terminar ([34fc7fb](https://github.com/niko22493/Vault5/commit/34fc7fbcabfdf320e98215d181d6a087b5e75fd1))


### Fixes / Correcciones

* **server:** a disconnected disk no longer empties the catalogue when scanning / un disco desconectado ya no vacía el catálogo al escanear ([34fc7fb](https://github.com/niko22493/Vault5/commit/34fc7fbcabfdf320e98215d181d6a087b5e75fd1))

## [0.7.0](https://github.com/niko22493/Vault5/compare/v0.6.1...v0.7.0) (2026-12-31)


### Features / Novedades

* **server:** game info uses the square image from PlayStation Store, and the panel shows 4:5 covers / las fichas usan la imagen cuadrada de PlayStation Store, y el panel muestra las carátulas a 4:5 ([8393640](https://github.com/niko22493/Vault5/commit/8393640d91555b5dda6a302e9565897918dbac2a))
* **store:** 4:5 covers with the band included, like the front of the box / carátulas de 4:5 con la franja incluida, como la portada de la caja ([8393640](https://github.com/niko22493/Vault5/commit/8393640d91555b5dda6a302e9565897918dbac2a))

## [0.6.1](https://github.com/niko22493/Vault5/compare/v0.6.0...v0.6.1) (2026-12-31)


### Fixes / Correcciones

* **server:** the PS4 and PS5 band sits above the cover in the panel, which is shown in full / la franja de PS4 y PS5 va encima de la carátula en el panel, que se ve entera ([b2bc0dd](https://github.com/niko22493/Vault5/commit/b2bc0dd704e4b708c49b2e0b4e4d9eb571545052))
* **store:** the PS4 and PS5 band sits above the cover, which is shown in full / la franja de PS4 y PS5 va encima de la carátula, que se ve entera ([b2bc0dd](https://github.com/niko22493/Vault5/commit/b2bc0dd704e4b708c49b2e0b4e4d9eb571545052))

## [0.6.0](https://github.com/niko22493/Vault5/compare/v0.5.0...v0.6.0) (2026-12-31)


### Features / Novedades

* **server:** PS4 and PS5 logos on the panel covers, with square corners / logotipos de PS4 y PS5 en las carátulas del panel, con esquinas rectas ([05e3eb1](https://github.com/niko22493/Vault5/commit/05e3eb1c5e767ef047651982ab0ca90b7bd5bf0f))
* **store:** Vault5 icon in the package / icono de Vault5 en el paquete ([05e3eb1](https://github.com/niko22493/Vault5/commit/05e3eb1c5e767ef047651982ab0ca90b7bd5bf0f))
* **store:** PS4 and PS5 logos on the covers, with square corners and a taller band / logotipos de PS4 y PS5 en las carátulas, con esquinas rectas y una franja más alta ([05e3eb1](https://github.com/niko22493/Vault5/commit/05e3eb1c5e767ef047651982ab0ca90b7bd5bf0f))
* **store:** splash screen with the Vault5 brand / pantalla de inicio con la marca de Vault5 ([05e3eb1](https://github.com/niko22493/Vault5/commit/05e3eb1c5e767ef047651982ab0ca90b7bd5bf0f))

## [0.5.0](https://github.com/niko22493/Vault5/compare/v0.4.0...v0.5.0) (2026-12-31)


### Features / Novedades

* **server:** link updates and DLC to the games in the library / asocia actualizaciones y DLC a los juegos de la biblioteca ([4c7bd9e](https://github.com/niko22493/Vault5/commit/4c7bd9e1d2dc671f74b5fc5377d68cf1f9a9ba30))
* **server:** connect consoles by approving a QR code from your phone / conecta consolas aprobando un código QR desde el móvil ([4c7bd9e](https://github.com/niko22493/Vault5/commit/4c7bd9e1d2dc671f74b5fc5377d68cf1f9a9ba30))
* **server:** accounts with username and password instead of the administrator token / cuentas con usuario y contraseña en lugar del token de administrador ([4c7bd9e](https://github.com/niko22493/Vault5/commit/4c7bd9e1d2dc671f74b5fc5377d68cf1f9a9ba30))
* **server:** the panel manages administrator and user accounts / el panel gestiona cuentas de administrador y de usuario ([4c7bd9e](https://github.com/niko22493/Vault5/commit/4c7bd9e1d2dc671f74b5fc5377d68cf1f9a9ba30))
* **server:** Docker Hub image for amd64 and arm64 / imagen en Docker Hub para amd64 y arm64 ([900656c](https://github.com/niko22493/Vault5/commit/900656cd929ef616bb898427dbae2fbb5c0a755b))
* **server:** install games on a connected console from the panel and show their progress / instala juegos en una consola conectada desde el panel y muestra cómo van ([4c7bd9e](https://github.com/niko22493/Vault5/commit/4c7bd9e1d2dc671f74b5fc5377d68cf1f9a9ba30))
* **server:** panel covers carry the PS4 or PS5 band / las carátulas del panel llevan la franja de PS4 o PS5 ([4c7bd9e](https://github.com/niko22493/Vault5/commit/4c7bd9e1d2dc671f74b5fc5377d68cf1f9a9ba30))
* **server:** answer on the local network so that the console finds it by itself / responde en la red local para que la consola lo encuentre sola ([4c7bd9e](https://github.com/niko22493/Vault5/commit/4c7bd9e1d2dc671f74b5fc5377d68cf1f9a9ba30))
* **store:** animations when changing section, in progress bars and in dialogs / animaciones al cambiar de sección, en los avances y en las ventanas ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))
* **store:** bar to search, filter and sort the library / barra para buscar, filtrar y ordenar la biblioteca ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))
* **store:** Discover moves from one game to the next by itself, with a bar showing the time left / Descubrir pasa solo de un juego a otro, con una barra que indica cuánto falta ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))
* **store:** choose which updates and DLC to install with the game / elige qué actualizaciones y DLC instalar junto al juego ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))
* **store:** find the server on the network and sign in with a QR code or username and password / encuentra el servidor en la red y entra con un código QR o con usuario y contraseña ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))
* **store:** install what is requested from the server's panel / instala lo que se pide desde el panel del servidor ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))
* **store:** covers carry the PS4 or PS5 band / las carátulas llevan la franja de PS4 o PS5 ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))
* **store:** show install progress down to the last byte / muestra cómo va la instalación hasta el último byte ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))


### Fixes / Correcciones

* **server:** the log says why an update couldn't be checked or downloaded / el registro indica por qué no se pudo consultar o descargar una actualización ([2d77f42](https://github.com/niko22493/Vault5/commit/2d77f428ff166962820bfb98c0b23309e99951b8))
* **store:** the dialog to cancel a download from the game page is centred / la ventana para cancelar una descarga desde la ficha sale centrada ([6ee4c21](https://github.com/niko22493/Vault5/commit/6ee4c21c732c27943fe061a68e019ab1f1121e6d))

## [0.4.0](https://github.com/niko22493/Vault5/compare/v0.3.0...v0.4.0) (2026-12-31)


### Features / Novedades

* **server:** check GitHub for new versions of the store and serve them to the console / busca versiones nuevas de la tienda en GitHub y las sirve a la consola ([da5b456](https://github.com/niko22493/Vault5/commit/da5b456c3349febb4184016be2738273b136c560))
* **store:** updates from the console itself / se actualiza desde la propia consola ([e75bba0](https://github.com/niko22493/Vault5/commit/e75bba0aeddf96501fe1c8c1d6a149d06093716b))
* **store:** published as an installable package (.pkg) instead of a ZIP / se publica como paquete instalable (.pkg) en lugar de un ZIP ([25338b4](https://github.com/niko22493/Vault5/commit/25338b4dcefb3f983f4745563c7df84ffce7c733))


### Fixes / Correcciones

* **store:** also delete the receipt each download leaves behind / borra también el recibo que deja cada descarga ([7affdce](https://github.com/niko22493/Vault5/commit/7affdce5a00f19c654d34c0ccda22acf3069ed37))

## [0.3.0](https://github.com/niko22493/Vault5/compare/v0.2.0...v0.3.0) (2026-12-30)


### Features / Novedades

* **server:** game info from PlayStation Store instead of Steam, looked up by package ID / fichas de PlayStation Store en lugar de Steam, buscadas por el ID del paquete ([66c38c7](https://github.com/niko22493/Vault5/commit/66c38c731dec0fbe43291c322547d6fc0704c2cd))


### Fixes / Correcciones

* **store:** the game page shows the publisher instead of the developer / la ficha muestra la compañía en lugar del desarrollador ([b170482](https://github.com/niko22493/Vault5/commit/b17048207e853eb0ed8fbee338e1d5d76b913ed3))

## [0.2.0](https://github.com/niko22493/Vault5/compare/v0.1.0...v0.2.0) (2026-12-30)


### Features / Novedades

* **server:** game pages with description, genres and screenshots, and a Discover section / fichas con descripción, géneros y capturas, y sección Descubrir ([db1d404](https://github.com/niko22493/Vault5/commit/db1d40493bd1e238326328825e65a52ce6925290))
* **server:** redesigned web panel, with covers and a page for each game / panel web rediseñado, con carátulas y una página por juego ([af7b4b3](https://github.com/niko22493/Vault5/commit/af7b4b38f62dfbaf62ce2c3db53089760599a8eb))
* **store:** full redesign with Discover, favourites, filters and a screenshot carousel / rediseño completo con Descubrir, favoritos, filtros y carrusel de capturas ([45ced39](https://github.com/niko22493/Vault5/commit/45ced39e5af5dc594c8ee86386b17420b622d713))


### Fixes / Correcciones

* **server:** list SMB folders on Samba servers / lista carpetas SMB en servidores Samba ([8904d00](https://github.com/niko22493/Vault5/commit/8904d0049cdf8631fb5e1ced5826a98441f38240))
* **store:** grid and horizontal rows with the measurements the console uses / cuadrícula y filas horizontales con las medidas que usa la consola ([b553f2e](https://github.com/niko22493/Vault5/commit/b553f2e829397ccb9d9f6d5e33f22ffcf81cb48a))
* **store:** the game page opens with the focus on Download / la ficha se abre con el foco en Descargar ([da7f73b](https://github.com/niko22493/Vault5/commit/da7f73b9adfbd40370e8be492eabf31786fb5742))

## 0.1.0 (2026-12-30)

### Features / Novedades

- **server:** SQLite catalogue, range downloads, console pairing and web panel. / catálogo en SQLite, descargas por rangos, emparejado de consolas y panel web.
- **server:** HTTP/HTTPS, SMB, FTP/FTPS, SFTP and local folder connectors. / conectores HTTP/HTTPS, SMB, FTP/FTPS, SFTP y carpeta local.
- **store:** catalogue with search and filters, game page, install queue and several servers. / catálogo con búsqueda y filtros, ficha, cola de instalación y varios servidores.
- **preview:** browser preview for Windows, Linux and macOS, with a simulated server. / vista previa en el navegador para Windows, Linux y macOS, con servidor simulado.

### Known limitations / Limitaciones conocidas

- Installing on the console follows the ps5-react documentation, but it hasn't been tested on a PS5. / La instalación en la consola sigue la documentación de ps5-react, pero no se ha probado en una PS5.
- The SMB connector has only been tested with a simulated session. The CI includes a test with Samba. / El conector SMB solo se ha probado con una sesión simulada. La CI incluye una prueba con Samba.
