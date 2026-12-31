# Ramas, commits y versiones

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

## Trabajar en un cambio

`main` siempre está lista para publicarse. Cada cambio va en una rama corta que sale de ella:

```sh
git switch -c feat/filtro-por-region
git commit -m "feat(tienda): filtra el catálogo por región"
git push -u origin feat/filtro-por-region
```

Abre un pull request y fusiónalo sin aplastar los commits, o cuida el título si usas _squash_: ese
texto es el que decide la versión.

## Mensajes de commit

El formato es `tipo(ámbito): descripción`. Un hook de git lo comprueba al confirmar (lo instala
`npm install`) y la CI lo repite en cada pull request.

| Tipo                                       | Cuándo                     | Efecto en la versión |
| ------------------------------------------ | -------------------------- | -------------------- |
| `fix`                                      | Corrige un error           | 0.1.0 → 0.1.1        |
| `feat`                                     | Añade algo para el usuario | 0.1.0 → 0.2.0        |
| `feat!` o `BREAKING CHANGE:` en el cuerpo  | Rompe compatibilidad       | 0.1.0 → 0.2.0 (\*)   |
| `docs`, `test`, `refactor`, `chore`, `ci`… | El resto                   | Ninguno              |

(\*) A partir de la 1.0.0 sube la versión mayor. Ámbitos habituales: `backend`, `tienda`, `preview`.

## Publicar una versión

[release-please](https://github.com/googleapis/release-please) lo hace a partir de los commits:

1. Al llegar cambios a `main`, abre o actualiza un pull request con la versión nueva y el
   `CHANGELOG.md`.
2. Cuando quieras publicar, fusiónalo. Se crean el tag `vX.Y.Z` y la release de GitHub.
3. A los pocos minutos, GitHub Actions adjunta a la release el `.pkg` de la aplicación de PS5. A
   partir de ahí, los servidores la ofrecen a sus consolas, como mucho una hora después.

4. También se publica en Docker Hub la imagen del servidor para `amd64` y `arm64`, con la página de
   [docs/docker-hub.md](docs/docker-hub.md) y los cambios de cada versión. Si falla, repítelo en
   **Actions > Docker Hub > Run workflow**.

GitHub no lanza la CI en los pull requests creados con el token por defecto. Si `main` la exige, cierra
y vuelve a abrir ese pull request a mano para que se ejecute.

La versión del proyecto es la de `package.json` en la raíz. De ella salen la que muestra el backend y
la de la aplicación de PS5. Las de cada paquete interno no cambian.

## Añadir un tipo de origen

1. Crea `apps/backend/src/providers/<nombre>.ts` con una clase que implemente `SourceProvider`
   ([types.ts](apps/backend/src/providers/types.ts)) y su esquema de configuración.
2. Regístralo en [registry.ts](apps/backend/src/providers/registry.ts), indicando qué campos son
   secretos para que se guarden cifrados.
3. Añade su etiqueta y sus campos en `KINDS`, dentro de `apps/backend/panel/panel.js`.
4. Pruébalo con un servidor real del protocolo, como hacen los tests de `apps/backend/test`.
