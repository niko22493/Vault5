# Cambios

A partir de la 0.1.0, release-please escribe este fichero con los commits `feat:`, `fix:` y `perf:`.

## [0.4.0](https://github.com/niko22493/Vault5/compare/v0.3.0...v0.4.0) (2026-12-31)


### Novedades

* **backend:** busca versiones nuevas de la tienda en GitHub y las sirve a la consola ([da5b456](https://github.com/niko22493/Vault5/commit/da5b456c3349febb4184016be2738273b136c560))
* **tienda:** se actualiza desde la propia consola ([e75bba0](https://github.com/niko22493/Vault5/commit/e75bba0aeddf96501fe1c8c1d6a149d06093716b))
* **tienda:** se publica como paquete instalable (.pkg) en lugar de un ZIP ([25338b4](https://github.com/niko22493/Vault5/commit/25338b4dcefb3f983f4745563c7df84ffce7c733))


### Correcciones

* **tienda:** borra también el recibo que deja cada descarga ([7affdce](https://github.com/niko22493/Vault5/commit/7affdce5a00f19c654d34c0ccda22acf3069ed37))

## [0.3.0](https://github.com/niko22493/Vault5/compare/v0.2.0...v0.3.0) (2026-12-30)


### Novedades

* **backend:** fichas de PlayStation Store en lugar de Steam, buscadas por el ID del paquete ([66c38c7](https://github.com/niko22493/Vault5/commit/66c38c731dec0fbe43291c322547d6fc0704c2cd))


### Correcciones

* **tienda:** la ficha muestra la compañía en lugar del desarrollador ([b170482](https://github.com/niko22493/Vault5/commit/b17048207e853eb0ed8fbee338e1d5d76b913ed3))

## [0.2.0](https://github.com/niko22493/Vault5/compare/v0.1.0...v0.2.0) (2026-12-30)


### Novedades

* **backend:** fichas con descripción, géneros y capturas, y sección Descubrir ([db1d404](https://github.com/niko22493/Vault5/commit/db1d40493bd1e238326328825e65a52ce6925290))
* **backend:** panel web rediseñado, con carátulas y una página por juego ([af7b4b3](https://github.com/niko22493/Vault5/commit/af7b4b38f62dfbaf62ce2c3db53089760599a8eb))
* **tienda:** rediseño completo con Descubrir, favoritos, filtros y carrusel de capturas ([45ced39](https://github.com/niko22493/Vault5/commit/45ced39e5af5dc594c8ee86386b17420b622d713))


### Correcciones

* **backend:** lista carpetas SMB en servidores Samba ([8904d00](https://github.com/niko22493/Vault5/commit/8904d0049cdf8631fb5e1ced5826a98441f38240))
* **tienda:** cuadrícula y filas horizontales con las medidas que usa la consola ([b553f2e](https://github.com/niko22493/Vault5/commit/b553f2e829397ccb9d9f6d5e33f22ffcf81cb48a))
* **tienda:** la ficha se abre con el foco en Descargar ([da7f73b](https://github.com/niko22493/Vault5/commit/da7f73b9adfbd40370e8be492eabf31786fb5742))

## 0.1.0 (2026-12-30)

### Novedades

- **backend:** catálogo en SQLite, descargas por rangos, emparejado de consolas y panel web.
- **backend:** conectores HTTP/HTTPS, SMB, FTP/FTPS, SFTP y carpeta local.
- **tienda:** catálogo con búsqueda y filtros, ficha, cola de instalación y varios servidores.
- **preview:** vista previa en el navegador para Windows, Linux y macOS, con servidor simulado.

### Limitaciones conocidas

- La instalación en la consola sigue la documentación de ps5-react, pero no se ha probado en una PS5.
- El conector SMB solo se ha probado con una sesión simulada. La CI incluye una prueba con Samba.
