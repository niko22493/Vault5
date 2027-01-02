# Branches, commits and versions

**English** | [Español](CONTRIBUTING.es.md)

## First push to GitHub

The local repository is ready, but it has no remote. Create an empty repository on GitHub, without a README or
license, and push it:

```sh
git remote add origin https://github.com/YOUR-USER/vault5.git
git push -u origin main --follow-tags
```

Then, in the repository settings:

1. **Actions > General > Workflow permissions**: turn on _Allow GitHub Actions to create and approve pull
   requests_. Without it, release-please can't prepare versions.
2. **Secrets and variables > Actions**: add `DOCKERHUB_TOKEN` with a Docker Hub token (**Account settings >
   Personal access tokens**, with _Read, Write, Delete_ permissions). Without it, the image is not published
   and everything else works. The account and image name are in
   [docker-hub.yml](.github/workflows/docker-hub.yml).
3. **Rules**: protect `main` by requiring a pull request and a passing CI.

Create the `dev` branch too, which is where the work goes: `git switch -c dev` and `git push -u origin dev`.

## Work on a change

There are two permanent branches: `main` has what is published or about to be, and `dev`, the changes for the
next version. Small changes can go straight to `dev`. Bigger ones go in a short branch that starts from it:

```sh
git switch dev
git switch -c feat/filter-by-region
git commit -m "feat(store): filter the catalogue by region / filtra el catálogo por región"
git push -u origin feat/filter-by-region
```

Open a pull request against `dev` and merge it without squashing the commits, or take care with the title if you
use _squash_: that text is what decides the version.

The CI runs on every push to `dev`: tests on Linux, Windows and macOS, a real Samba server, the Docker image and
the PS5 app. To try the app before publishing, download the `ps5` artifact from that run.

## Commit messages

The format is `type(scope): English description / descripción en español`. Both languages are used because
these messages become the changelog, the GitHub release notes and what the store shows before updating: there,
each console sees only its own language. The `/` separator, with a space on each side, must appear only
once.

If a commit has several changes for the user, write each one as its own paragraph in the body, with the same
format.

A git hook checks the format when you commit (`npm install` sets it up) and the CI repeats it on every pull
request.

| Type                                       | When                     | Effect on the version |
| ------------------------------------------ | ------------------------ | --------------------- |
| `fix`                                      | Fixes a bug              | 0.1.0 → 0.1.1         |
| `feat`                                     | Adds something for users | 0.1.0 → 0.2.0         |
| `feat!` or `BREAKING CHANGE:` in the body  | Breaks compatibility     | 0.1.0 → 0.2.0 (\*)    |
| `docs`, `test`, `refactor`, `chore`, `ci`… | Everything else          | None                  |

(\*) From 1.0.0 on it bumps the major version. Usual scopes: `server`, `store`, `preview`.

## Publish a version

[release-please](https://github.com/googleapis/release-please) does it from the commits:

1. Open a pull request from `dev` to `main` and merge it with a **merge commit**, never with _squash_: the
   changelog comes from each commit. The CI runs again on `main` and, if it passes, release-please opens or updates
   a pull request with the new version and `CHANGELOG.md`. If it fails, nothing is published.
2. When you want to publish, merge it. The `vX.Y.Z` tag and the GitHub release are created.
3. A few minutes later, GitHub Actions attaches the PS5 app `.pkg` to the release. From then on, servers offer
   it to their consoles, within an hour at most.
4. The server image is also published on Docker Hub for `amd64` and `arm64`, with the page in
   [docs/docker-hub.md](docs/docker-hub.md) and the changes in each version. If it fails, repeat it in
   **Actions > Docker Hub > Run workflow**.
5. Bring the new version back to `dev`: `git switch dev`, `git pull origin main` and `git push`.

GitHub doesn't run the CI on pull requests created with the default token. If `main` requires it, close and
reopen that pull request by hand so that it runs.

If you correct `CHANGELOG.md`, the notes of the releases already published are updated with it.

The project version is the one in the root `package.json`. The backend and the PS5 app take theirs from it.
The versions of the internal packages don't change.

## Texts and translations

Texts are written in Spanish where they are used, marked with `t`:

```ts
t`Versión ${version}`;
```

The translations use that same text as their key, with `{0}`, `{1}`… in place of the values:

| Part      | Languages                                    | File                                  |
| --------- | -------------------------------------------- | ------------------------------------- |
| Store     | English, French, German, Italian, Portuguese | `apps/ps5-store/src/i18n/messages.ts` |
| Server    | English                                      | `apps/backend/src/messages.ts`        |
| Web panel | English                                      | `apps/backend/panel/english.js`       |

If one is missing or left over, `npm test` says which. In a module-level constant of the store use `msg` and
show it with `tr`, because the language can change while it is running.

The documentation is also in both languages: if you change a page, change its other version too.

## Add a type of source

1. Create `apps/backend/src/providers/<name>.ts` with a class that implements `SourceProvider`
   ([types.ts](apps/backend/src/providers/types.ts)) and its configuration schema.
   If the protocol keeps a connection open, use `Sessions`
   ([sessions.ts](apps/backend/src/providers/sessions.ts)) so that scans reuse it.
2. Register it in [registry.ts](apps/backend/src/providers/registry.ts), stating which fields are secret so
   that they are stored encrypted.
3. Add its label and fields to `KINDS`, in `apps/backend/panel/views/sources.js`.
4. Test it with a real server for the protocol, as the tests in `apps/backend/test` do.
