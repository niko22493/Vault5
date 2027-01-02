# Ramas, commits y versiones

[English](CONTRIBUTING.md) | **Español**

## Primera subida a GitHub

El repositorio local está listo, pero no tiene remoto. Crea un repositorio vacío en GitHub, sin README
ni licencia, y súbelo:

```sh
git remote add origin https://github.com/TU-USUARIO/vault5.git
git push -u origin main --follow-tags
```

Después, en la configuración del repositorio:

1. **Actions > General > Workflow permissions**: activa _Allow GitHub Actions to create and approve
   pull requests_. Sin esto, release-please no puede preparar versiones.
2. **Secrets and variables > Actions**: añade `DOCKERHUB_TOKEN` con un token de Docker Hub (**Account
   settings > Personal access tokens**, con permisos _Read, Write, Delete_). Sin él, la imagen no se
   publica y todo lo demás funciona. La cuenta y el nombre de la imagen están en
   [docker-hub.yml](.github/workflows/docker-hub.yml).
3. **Rules**: protege `main` exigiendo pull request y que pase la CI.

Crea también la rama `dev`, que es donde se trabaja: `git switch -c dev` y `git push -u origin dev`.

## Trabajar en un cambio

Hay dos ramas permanentes: `main` tiene lo publicado o a punto de publicarse, y `dev`, los cambios de la
próxima versión. Lo pequeño puede ir directo a `dev`. Lo demás va en una rama corta que sale de ella:

```sh
git switch dev
git switch -c feat/filtro-por-region
git commit -m "feat(store): filter the catalogue by region / filtra el catálogo por región"
git push -u origin feat/filtro-por-region
```

Abre un pull request hacia `dev` y fusiónalo sin aplastar los commits, o cuida el título si usas _squash_:
ese texto es el que decide la versión.

La CI se ejecuta con cada cambio de `dev`: las pruebas en Linux, Windows y macOS, un servidor Samba real, la
imagen de Docker y la aplicación de PS5. Para probar la aplicación antes de publicarla, descarga el artefacto
`ps5` de esa ejecución.

## Mensajes de commit

El formato es `tipo(ámbito): descripción en inglés / descripción en español`. Van en los dos idiomas porque de
estos mensajes salen el CHANGELOG, las notas de las versiones en GitHub y lo que enseña la tienda antes de
actualizarse: ahí cada consola ve solo el suyo. El separador `/`, con un espacio a cada lado, debe aparecer
una sola vez.

Si un commit trae varios cambios para el usuario, escribe cada uno en un párrafo del cuerpo, con el mismo
formato.

Un hook de git comprueba el formato al confirmar (lo instala `npm install`) y la CI lo repite en cada pull
request.

| Tipo                                       | Cuándo                     | Efecto en la versión |
| ------------------------------------------ | -------------------------- | -------------------- |
| `fix`                                      | Corrige un error           | 0.1.0 → 0.1.1        |
| `feat`                                     | Añade algo para el usuario | 0.1.0 → 0.2.0        |
| `feat!` o `BREAKING CHANGE:` en el cuerpo  | Rompe compatibilidad       | 0.1.0 → 0.2.0 (\*)   |
| `docs`, `test`, `refactor`, `chore`, `ci`… | El resto                   | Ninguno              |

(\*) A partir de la 1.0.0 sube la versión mayor. Ámbitos habituales: `server`, `store`, `preview`.

## Publicar una versión

[release-please](https://github.com/googleapis/release-please) lo hace a partir de los commits:

1. Abre un pull request de `dev` a `main` y fusiónalo con un **commit de fusión**, nunca con _squash_: el
   CHANGELOG sale de cada commit. La CI se repite en `main` y, si pasa, release-please abre o actualiza un
   pull request con la versión nueva y el `CHANGELOG.md`. Si falla, no se publica nada.
2. Cuando quieras publicar, fusiónalo. Se crean el tag `vX.Y.Z` y la release de GitHub.
3. A los pocos minutos, GitHub Actions adjunta a la release el `.pkg` de la aplicación de PS5. A
   partir de ahí, los servidores la ofrecen a sus consolas, como mucho una hora después.
4. También se publica en Docker Hub la imagen del servidor para `amd64` y `arm64`, con la página de
   [docs/docker-hub.md](docs/docker-hub.md) y los cambios de cada versión. Si falla, repítelo en
   **Actions > Docker Hub > Run workflow**.
5. Lleva la versión nueva a `dev`: `git switch dev`, `git pull origin main` y `git push`.

GitHub no lanza la CI en los pull requests creados con el token por defecto. Si `main` la exige, cierra
y vuelve a abrir ese pull request a mano para que se ejecute.

Si corriges el `CHANGELOG.md`, las notas de las versiones ya publicadas se actualizan con él.

La versión del proyecto es la de `package.json` en la raíz. De ella salen la que muestra el backend y
la de la aplicación de PS5. Las de cada paquete interno no cambian.

## Textos y traducciones

Los textos se escriben en español donde se usan, marcados con `t`:

```ts
t`Versión ${version}`;
```

Las traducciones tienen ese mismo texto como clave, con `{0}`, `{1}`… en el lugar de los valores:

| Parte     | Idiomas                                       | Fichero                               |
| --------- | --------------------------------------------- | ------------------------------------- |
| Tienda    | Inglés, francés, alemán, italiano y portugués | `apps/ps5-store/src/i18n/messages.ts` |
| Servidor  | Inglés                                        | `apps/backend/src/messages.ts`        |
| Panel web | Inglés                                        | `apps/backend/panel/english.js`       |

Si falta o sobra alguna, `npm test` dice cuál. En una constante de la tienda fuera de una función usa `msg` y
muéstrala con `tr`, porque el idioma puede cambiar mientras está en marcha.

La documentación también está en los dos idiomas: si cambias una página, cambia también la otra.

## Añadir un tipo de origen

1. Crea `apps/backend/src/providers/<nombre>.ts` con una clase que implemente `SourceProvider`
   ([types.ts](apps/backend/src/providers/types.ts)) y su esquema de configuración.
   Si el protocolo mantiene una conexión abierta, usa `Sessions`
   ([sessions.ts](apps/backend/src/providers/sessions.ts)) para que los escaneos la reutilicen.
2. Regístralo en [registry.ts](apps/backend/src/providers/registry.ts), indicando qué campos son
   secretos para que se guarden cifrados.
3. Añade su etiqueta y sus campos en `KINDS`, dentro de `apps/backend/panel/views/sources.js`.
4. Pruébalo con un servidor real del protocolo, como hacen los tests de `apps/backend/test`.
