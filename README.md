# Vault5

**English** | [Español](README.es.md)

Self-hosted catalogue for your PS4 and PS5 packages, with a homebrew app for the console. The server runs
in Docker and gathers the files you keep on your NAS, an FTP server or the web. The PS5 downloads and
installs them with the controller.

> **Status: in development.** It has been tested on a PS5 with firmware 14.23, kstuff-ng and ShadowMount+: it
> installs as a package, connects to the server, and downloads and installs games. The newest features have
> not been tested on the console yet: see the list in [docs/ps5-integration.md](docs/ps5-integration.md).

Use it with copies of games you have the right to use. Vault5 includes no content and no links to any.

## What it offers

- **Discover:** featured games, what's new since your last visit, your collections, top rated and rows by
  genre.
- **Library:** cover grid with results as you type, sorting, and filters by platform and genre.
- **Game pages:** description, genre, year, score, trailer, full-screen screenshots and similar games.
- **Favourites and downloads:** a queue with pause, resume, hash check and free space. It carries on by
  itself when you reopen the store and notifies you when it finishes. You can change the order, limit the
  speed and choose the drive, including a USB one.
- **Packages, images and folders:** besides `.pkg`, it supports `.ffpkg`, `.exfat` and games in folders,
  which ShadowMount+ mounts.
- **Installed games:** marks the ones already on the console and those with a newer version on your server,
  and opens them with **Play**. With ShadowMount+, it shows how much space they take and uninstalls them.
- **Firmware warning:** tells you if a PS5 game needs a newer system than the console has, before downloading
  it.
- **Diagnostics:** checks the server, the loader, ShadowMount+ and the drives in one go, and explains what to
  do if something fails.
- **Direct mode, experimental:** the console installs while downloading, without saving the package first.
- **Updates and DLC:** linked to each game, so you choose which ones to install.
- **Six languages:** the store is available in English, Spanish, French, German, Italian and Portuguese, and
  the web panel in English and Spanish.
- **Connects without typing addresses:** the console finds the server on your network and you sign in with a
  QR code or with a username and password.
- **Web panel:** sources, collections, game editing, one by one or several at once, with optional lookup in
  PlayStation Store, and remote installs. For each console you see its installed games, free space and last
  diagnostics.
- **Install history:** who installed what, on which console and when, and why it failed if it did.
- **In-store notifications:** what was installed, what failed and why, and which games are new, with a list of the
  latest ones.
- **Phone notifications:** when a new game arrives or an install finishes, through ntfy, Discord or your own
  service.
- **Automatic collections:** you set the rules, such as “PS5, role-playing, score of 80 or more”, and games
  join by themselves.
- **Statistics:** space per source, duplicate files and most installed games.
- **Accounts with permissions:** an age limit and hidden games for each one. Favourites belong to the account
  and are shared between its consoles.
- **Backups:** by hand or scheduled, restored from the panel.
- **Automatic scanning:** new packages enter the catalogue by themselves, and it tells you which are gone.
- **Updates from the console:** the store announces each new version, downloads it and installs it.

## Architecture

```mermaid
flowchart LR
  subgraph sources [Your sources]
    HTTP[HTTP / HTTPS]
    SMB[SMB / Samba]
    FTP[FTP / FTPS / SFTP]
    LOCAL[Local folder]
  end
  sources --> BACKEND[Backend in Docker<br/>API, catalogue and web panel]
  BROWSER[Your browser] -- manage --> BACKEND
  BACKEND -- "catalogue and downloads<br/>IP:port or HTTPS" --> STORE[Store on the PS5]
  STORE --> INSTALLER[Replaceable installer]
```

| Folder                   | Contents                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------- |
| `apps/backend`           | REST API with Fastify and SQLite, source connectors and web panel                                       |
| `apps/ps5-store`         | PS5 app, written in React on top of `ps5-react`                                                         |
| `apps/preview`           | Browser preview, with a simulated server and a test panel                                               |
| `packages/contracts`     | Types and validation shared by the backend and the store                                                |
| `packages/ps5-react-web` | Browser version of the part of `@ps5-react/core` the store uses                                         |
| `docs`                   | [Server](docs/server.md), [PS5](docs/ps5-integration.md) and [ps5-react audit](docs/ps5-react-audit.md) |

The console never sees the credentials of your sources: it always downloads through the backend.

## Start the server with Docker

You need Docker with Compose. The image is on [Docker Hub](https://hub.docker.com/r/niko22493/vault5):
[docs/docker-hub.md](docs/docker-hub.md) has the `docker-compose.yml` to use it without cloning anything, and
every variable.

To build it from this repository:

1. Copy the example configuration:

   ```sh
   cp .env.example .env
   ```

2. In `.env`, write the administrator password in `VAULT5_ADMIN_PASSWORD` and, in `VAULT5_SECRET_KEY`, a
   random value like the one this command prints:

   ```sh
   docker run --rm node:26-slim node -p "crypto.randomBytes(32).toString('hex')"
   ```

3. Start it:

   ```sh
   docker compose up -d --build
   ```

4. Open `http://SERVER-IP:8787` and sign in with the user `admin` and that password.
5. In **Sources**, add one, select **Test** and then **Scan**. The games will appear in **Library**. HTTP
   sources can't be scanned, so there you add each game by its path.
6. Select **Look up info** in **Library** to fill in descriptions, genres and screenshots. It sends the IDs
   and titles to PlayStation Store: [more details](docs/server.md#game-info).

[docs/server.md](docs/server.md) covers each type of source, accounts, DLC, notifications, backups, updates
and security.

## Install the app on the PS5

Download `Vault5-PS5-vX.Y.Z.pkg` from the
[latest version](https://github.com/niko22493/Vault5/releases/latest) and install it like any other package.
It is a native PS5 fpkg for firmware up to 14.42 and needs a homebrew environment that supports them, such as
kstuff-ng 1.06 or later.

You only do this once: after that, the store itself announces new versions and installs them. If you used the
`PPSA99105` folder from 0.3.0 or earlier, delete it first. All of this is explained in
[docs/ps5-integration.md](docs/ps5-integration.md#install-on-the-console).

## Connect the PS5

When you open the store, the servers on your network appear. Choose yours and sign in one of two ways:

- **QR code:** scan it with your phone, sign in and select **Connect**. You can also type the code in
  **Consoles > Connect console**, in the web panel.
- **Username and password:** type them with the controller.

If it doesn't appear, or if it is behind a domain, choose **Enter the address**:

| Where the server is   | What to enter        | Requirements                                       |
| --------------------- | -------------------- | -------------------------------------------------- |
| On your local network | `192.168.1.20:8787`  | Same network. Best to reserve the IP on the router |
| Behind a domain       | `vault.mydomain.com` | HTTPS through a reverse proxy                      |

Outside the local network only HTTPS is allowed. You can save several servers and switch between them. If you
lose a console, disconnect it in the **Consoles** section of the panel.

To use a domain, point its DNS to the server, set `VAULT5_DOMAIN` in `.env` and start it with Caddy, which
gets the certificate:

```sh
docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --build
```

## Preview on Windows, Linux and macOS

Lets you develop and try the store without a console. You only need [Node.js](https://nodejs.org) 24 or later,
and the steps are the same on all three systems:

```sh
npm ci
npm run preview
```

Open <http://localhost:5173>. Code changes show up when you save. On the right there is a panel to simulate
network drops, latency, download errors, wrong hashes, lack of space, already installed games and installer
failures.

| Controller | Keyboard  | Controller | Keyboard |
| ---------- | --------- | ---------- | -------- |
| D-pad      | Arrows    | L1 / R1    | Q / E    |
| Cross      | Enter     | L2 / R2    | Z / C    |
| Circle     | Backspace | Options    | O        |
| Square     | F         | Triangle   | T        |

You can also connect a DualSense by USB or Bluetooth and press any button.

To test against your own server instead of the simulated one, add
`VAULT5_CORS_ORIGINS=http://localhost:5173` to its `.env`, restart it and connect from **Servers**.

This preview draws with the browser, so there may be differences from the console. The native one in
`ps5-react` uses the real engine and works on macOS, Linux and Windows with WSL 2:
[how to use it](docs/ps5-integration.md#native-preview).

## Development

```sh
npm run backend    # Backend without Docker, with reload. Reads .env
npm test           # Tests
npm run check      # Lint, types, tests and build
```

Commits follow Conventional Commits, in English and Spanish, and versions follow SemVer: `fix:` bumps the
patch and `feat:` the minor version. `CHANGELOG.md` and the `vX.Y.Z` tags are automatic. The full guide,
including how to translate, is in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[GPL-3.0-or-later](LICENSE), the same as `ps5-react`, which the app is combined with. If you redistribute the
compiled app, keep this attribution: “PS5 React — created by half144 and PS5 React contributors”. The Inter
typeface uses the [SIL Open Font License](apps/ps5-store/src/assets/OFL.txt).

PlayStation, PS4, PS5 and their logos are trademarks of Sony Interactive Entertainment and are not covered by
this license. They are only used to show each game's console. Vault5 has no relationship with Sony.
