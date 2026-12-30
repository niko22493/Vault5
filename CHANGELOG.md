# Cambios

A partir de la 0.1.0, release-please escribe este fichero con los commits `feat:`, `fix:` y `perf:`.

## 0.1.0 (2026-12-30)

### Novedades

- **backend:** catálogo en SQLite, descargas por rangos, emparejado de consolas y panel web.
- **backend:** conectores HTTP/HTTPS, SMB, FTP/FTPS, SFTP y carpeta local.
- **tienda:** catálogo con búsqueda y filtros, ficha, cola de instalación y varios servidores.
- **preview:** vista previa en el navegador para Windows, Linux y macOS, con servidor simulado.

### Limitaciones conocidas

- La instalación en la consola sigue la documentación de ps5-react, pero no se ha probado en una PS5.
- El conector SMB solo se ha probado con una sesión simulada. La CI incluye una prueba con Samba.
