# Server

**English** | [Español](servidor.md)

## Docker on Windows

1. Check that virtualisation is on: **Task Manager > Performance > CPU**. If not, turn it on in the BIOS (Intel
   VT-x or AMD SVM).
2. Install WSL and [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/).
3. Let the devices on your network reach the port, from an administrator PowerShell:

   ```powershell
   New-NetFirewallRule -DisplayName 'Vault5' -Direction Inbound -Protocol TCP -LocalPort 8787 -RemoteAddress LocalSubnet -Action Allow
   New-NetFirewallRule -DisplayName 'Vault5 (discovery)' -Direction Inbound -Protocol UDP -LocalPort 8787 -RemoteAddress LocalSubnet -Action Allow
   ```

   The second rule lets the console find it by itself. Without it you have to type the address.

4. Start it as the README says and open `http://YOUR-PC-IP:8787` on your phone. If it loads there, the console
   will reach it too.

## Sources

| Type          | Scans | What it needs                                     |
| ------------- | ----- | ------------------------------------------------- |
| HTTP or HTTPS | No    | Base address and, if required, headers            |
| SMB or Samba  | Yes   | Server, share, username and password              |
| FTP or FTPS   | Yes   | Server, username, password and type of encryption |
| SFTP          | Yes   | Server, username, and password or private key     |
| Server folder | Yes   | Nothing: it uses the `VAULT5_LIBRARY_PATH` folder |

- **Game details.** When scanning, the title, ID, version and cover are read from the package itself for PS4.
  In other cases they are worked out from the file name and you can correct them in **Library**. A name like
  `PPSA01234 My game v01.05.pkg` gives the best result.
- **HTTP.** Headers aren't forwarded if the server redirects to another domain. If the source doesn't support
  ranges, interrupted downloads start over.
- **SFTP.** The first test shows the server fingerprint. Copy it into the source to detect impersonation.

### Integrity

**Verify** reads the whole file and calculates its SHA-256. It works for games, updates and DLC, but not for
folder games. If you set the reference hash, a file that doesn't match can't be installed. If the file changes
size, it has to be verified again.

### Images and folders

Besides `.pkg` packages, scanning finds games in two other formats. The console doesn't install them:
ShadowMount+ mounts them, so it has to be running on the PS5.

| Format | What it recognises                                      | Where the details come from                            |
| ------ | ------------------------------------------------------- | ------------------------------------------------------ |
| Image  | `.ffpkg`, `.exfat`, `.ffpfs` and `.ffpfsc`              | The name, for example `PPSA01234 My game v01.05.exfat` |
| Folder | One containing `eboot.bin` and `sce_sys`, with any name | `param.json` or `param.sfo`                            |

The console downloads the folder file by file. These two formats have no direct mode.

### Automatic scanning

Sources that can be scanned are checked every 6 hours. In **Sources > Scan automatically** you can choose
another interval, from 15 minutes to a day, or turn it off. Files that haven't changed size aren't opened
again.

- **Moved or renamed files.** They keep their info, images and DLC.
- **Missing files.** Consoles stop seeing them and **Library** tells you. The info is kept in case the file
  comes back; to delete it, select **Remove**.
- **Disconnected disk.** If the source looks empty and used to have packages, the scan fails and the catalogue
  doesn't change.

### If SMB doesn't connect

The connector speaks SMB 2 and 3 directly, with no special permissions in the container. It is the least tested
part: if it fails with your NAS, mount the share as a volume and use the **Server folder** type. Create
`docker-compose.override.yml`, which Compose loads by itself:

```yaml
services:
  vault5:
    volumes:
      - nas:/library/nas:ro

volumes:
  nas:
    driver: local
    driver_opts:
      type: cifs
      device: //192.168.1.10/games
      o: username=${NAS_USER},password=${NAS_PASSWORD},uid=1000,gid=1000,ro,vers=3.0
```

Set `NAS_USER` and `NAS_PASSWORD` in `.env`, and create an empty `nas` folder inside your library: as it is
read-only, Docker can't create it.

## Updates and DLC

When scanning, PS4 packages that are an update or DLC are linked to the game with the same ID. Those that don't
find their game appear in **Library** so that you can choose which one they belong to.

For PS5 ones it depends on the file name, if it includes words like “update” or “DLC”. If one comes in as a
game by mistake, open its page, select **It's an update or DLC** and choose the game. You can also add them by
path from the game's page, with **Add update or DLC**.

The console offers everything linked when you select **Install**, and installs it in order: first the game, then
the update and finally the DLC.

## Accounts

| Type          | Console                     | Web panel                                 |
| ------------- | --------------------------- | ----------------------------------------- |
| Administrator | See the library and install | Everything                                |
| User          | See the library and install | Only approve the QR code of their console |

They are managed in **Accounts**, and deleting one disconnects its consoles.

You can limit what each user sees, in **Accounts > Edit**. Administrators always see everything.

- **Age limit.** Only games suitable for that age appear. Those without a set age aren't shown either.
- **Hidden games.** The ones you mark appear nowhere on their console, and can't be downloaded.

The age is read from the package or PlayStation Store, and can be changed on each game's page. If your
catalogue is older than 0.10.0, scan the sources again to fill it in. Images don't include it: type it or look
it up with **Look up info**.

The first administrator comes from `VAULT5_ADMIN_USER` and `VAULT5_ADMIN_PASSWORD`. If you change the password
in the panel, it is respected. If you forget it, write another in `.env` and run `docker compose up -d`.

## Collections

In **Collections** you can group games under any name, such as “Family games”. Each one is a row in Discover,
in the order you choose. A game can be in several, and anyone with a limit or hidden games only sees the ones
they are allowed to.

When you create one you can choose the games yourself or set some rules: platform, genres, minimum score, years,
age rating and days since it was added. It includes the games that match everything you fill in; for genres, any
one is enough. The panel shows which games match as you change them. An automatic collection updates itself
whenever a game arrives or its info changes; games missing a value, such as the score, are left out.

## Editing several games

In **Library**, **Select several** turns each game into a checkbox. The selection is kept while you search,
filter or change page, and **Select all** adds every game in the current search. **Edit** then lets you:

- Add and remove genres. A game can have up to 10.
- Set the age rating, or clear it.
- Add them to collections made by hand, or take them out.
- Hide them from an account or show them again. The age limit of the account still applies.

Whatever you leave as **No change** stays as it was in each game. If something can't be done, no game changes.

## What's new and similar games

- **New since your last visit.** The first row in Discover shows the games, updates and DLC that have arrived
  since the store was last opened on that console. It counts as another visit after at least 4 hours.
- **Similar games.** At the end of each game's page. Your server chooses them, without asking anyone, by series,
  shared genres, developer and year. Only games in your catalogue that the account can see appear, and their info
  needs to include genres.

## Consoles

- **Network discovery.** The server answers on UDP port 8787 with its name, version and port. The console and
  the server must be on the same network, because routers don't forward that search. With
  `VAULT5_DISCOVERY=off` it doesn't answer.
- **Install remotely.** On a game's page, **Install on console** sends it to the PS5. The console picks it up in
  a few seconds if Vault5 is open; otherwise, when you open it. The progress is shown in **Consoles**. If the
  game needs a newer firmware than that console has, it warns you first.
- **View console.** Shows its firmware, the space on each drive, the installed games, which ones have a newer
  version and the last diagnostics. It is the last thing the console reported, so you can see it while the
  console is off. It needs the store on 0.13.0 or later.
- **History.** Shows what has been installed on the consoles: the game, the console and its account, when, and if it
  failed, why. You can see only the failures, or one console or account. It starts with 0.15.0, keeps the last
  5,000 installs and is emptied with **Clear history**. The time is when the console told the server, and what
  finishes while the server is stopped isn't recorded.
- **Minimum firmware.** Read from PS5 games when scanning. If your catalogue is older than 0.13.0, scan the
  sources again to fill it in. You can correct it on the game's page.
- **Favourites.** They belong to the account: all its consoles see the same ones and backups include them. Those
  already on a console are added the first time it connects with the store on 0.13.0.

## Phone notifications

In **Settings > Phone notifications** you choose what to be told about: new games found by a scan, finished
installs and failed installs.

| Service         | What to enter as the address                                                             |
| --------------- | ---------------------------------------------------------------------------------------- |
| ntfy            | `https://ntfy.sh/your-topic`, or your own server's. Subscribe to it in the ntfy app      |
| Discord         | The URL of a channel webhook, created in **Integrations**                                |
| Another service | An address that accepts a `POST` with the fields `event`, `title` and `message`, in JSON |

- The service sees the titles of your games. In ntfy anyone who knows the topic can read it: choose a name that
  is hard to guess.
- `event` is `game`, `installed`, `failed` or `test`. It works, for example, with a Home Assistant webhook or
  with Gotify, using `https://your-gotify/message?token=…`.
- Installs are reported when the console tells the server: if the store is closed, when you open it again.
- If it can't be sent, it is tried again after 5 seconds and after a minute. The last failure is shown in **Settings**.
- The address is stored encrypted, and the panel only shows its domain.

## Statistics

**Statistics** shows how much each source takes, the most installed games and the duplicates.

- **Duplicates.** Games for the same console with the same ID or title, updates with the same version, and DLC
  with the same title. Vault5 deletes nothing: if you don't need a file, delete it in its source.
- **Most installed.** It counts the installs that finish on your consoles from 0.11.0 on. Updates and DLC don't
  count.

## Languages

The panel is available in English and Spanish. The first time it uses your browser's language, and you can
change it in **Settings**. Notifications and automatic scans use the language chosen there. Each console has its
own, among the store's six.

## Game info

The description, genres, developer, year, score and images can be written by hand on each game's page or looked
up in PlayStation Store, which requires no account or key.

**Looking up sends the ID and title of each game to PlayStation Store.** `VAULT5_GAME_INFO` decides when that
happens:

| Value    | Behaviour                                                       |
| -------- | --------------------------------------------------------------- |
| `manual` | Only when you select **Look up info** in the panel. The default |
| `auto`   | Also after each scan                                            |
| `off`    | Never                                                           |

- Descriptions and genres are saved in Spanish. For English, set `VAULT5_GAME_INFO_LANGUAGE=en` before looking
  them up; the ones already saved don't change by themselves.
- It searches first by the package ID (CUSA or PPSA) and, if there isn't one, by an identical title. It checks
  the stores of Spain, Mexico and the United States or, in English, those of the United Kingdom and the United
  States, besides the package's region.
- If a game isn't found, open its page, select **Look up info** and enter another title, its ID or the address of
  its store page. Games removed from the store may not be there.
- The score is the players' average, converted from 5 stars to 100 points. The developer is the company that
  publishes the game, and the year is that of its release on PlayStation Store.
- It uses the store's public website, which isn't a documented API. If Sony changes it, the lookup may stop
  working, but the saved info is kept.
- Images you upload aren't replaced when looking up. They must be PNG or JPEG, up to 4 MB and 5 megapixels, which
  is what the console supports.

### Images and trailers

Looking up a game saves the address of its images and trailer, not the files. The console and the panel request
them directly from PlayStation Store, so Sony sees the IP address they are opened from. The trailer is only
downloaded when you select **Watch trailer**.

- **Saving them on the server.** In the panel's **Settings**, tick **Save images and trailers on this server**. It
  downloads the missing ones and, from then on, those of every new game too. That way they can be seen without
  Internet and only the server connects to Sony. Each trailer takes between 30 and 100 MB, in `trailers` inside
  the data folder.
- **If the console can't reach Sony.** That connection is often blocked. The store notices, requests images and
  trailers through your server, which passes them on without saving them, and remembers it.
- **Turning the setting off** doesn't delete anything already saved.
- **Game info from before 0.14.0.** Select **Look up info** to add the trailers. Until then the games keep their
  images, which were already on the server.

## Store updates

The server checks GitHub for a new version of the console app. If there is one, it downloads the `.pkg`, checks
that its SHA-256 is the one GitHub publishes, saves it and offers it to the connected consoles. That way the
PS5 doesn't need to reach the Internet.

- It looks for each version and downloads it by itself, once an hour. It also checks when a console opens the
  store, if 10 minutes have passed. Nothing from the catalogue is sent to GitHub; it only sees the server's IP
  address.
- If GitHub doesn't answer, it keeps offering the last version it knew about. A version without its `.pkg` isn't
  offered until it has finished publishing.
- The console always goes straight to the latest one, even if it skipped several.
- Only one package is kept, that of the latest version, in `store-update` inside the data folder.
- With `VAULT5_STORE_UPDATES=off` nothing is checked.

This updates the console app, not the server: for that, see [Maintenance](#maintenance).

## Domain and reverse proxy

`docker-compose.proxy.yml` includes Caddy, which gets and renews the certificate. It needs the domain to point
to your server, and ports 80 and 443 to reach it.

If you already have a proxy, set `VAULT5_TRUST_PROXY=true` and turn off its buffering, so that it doesn't copy
every game to disk. With nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

## Security

- **Local network.** Traffic goes over HTTP, unencrypted. That is fine for a trusted network. Don't open port
  8787 on the router: for the Internet, always use a domain with HTTPS.
- **Panel.** An administrator account gives full control. If you don't need to manage it from outside, block
  `/api/v1/admin` on the proxy. `/admin` is needed to approve QR codes.
- **Passwords.** They are stored with scrypt. After several failed attempts you have to wait.
- **Consoles.** Each one receives its own token, which only allows reading the catalogue, downloading,
  changing its account's favourites and reporting what it has and installs. The QR code works once, expires after
  10 minutes and is only valid when someone approves it.
- **Direct mode.** The console's installer can't send the token, so it receives a signed address that only works
  for one package and one console. It expires after 7 to 14 days, or as soon as you disconnect the console or its
  account can no longer see the game. It doesn't appear in the logs.
- **Source credentials.** They are stored encrypted with `VAULT5_SECRET_KEY` and the API never returns them. If
  you change the key, each affected source says so in **Sources** until you enter them again.
- **PlayStation Store.** The console and the panel connect to the Sony servers that hold the images and trailers,
  unless you choose to [save them](#images-and-trailers). They don't send your account or the token. The server
  only accepts addresses on those servers.
- **On the PS5** the token is stored in an unencrypted file, because `ps5-react` documents no secure storage. If
  you lose the console, disconnect it in the panel.

## Maintenance

Update:

```sh
git pull
docker compose up -d --build
```

With the Docker Hub image: `docker compose pull` and `docker compose up -d`.

**From 0.4.0 or earlier to 0.5.0:** before updating, replace `VAULT5_ADMIN_TOKEN` in `.env` with
`VAULT5_ADMIN_USER` and `VAULT5_ADMIN_PASSWORD`. The catalogue is kept and the consoles stay connected.

See what is happening: `docker compose logs -f vault5`. With `LOG_LEVEL=debug` there is more detail. The log is
in Spanish.

### Backups

The server makes a backup every week and keeps the last 7. In **Backups** you can choose another interval, make
one right away, download it, upload it and restore it.

- **What they include.** Catalogue, images, collections, accounts, favourites, consoles, history, sources and settings. Not
  the games, nor the saved trailers: those are downloaded again.
- **Where they are.** In `backups`, inside the data folder. If that disk breaks they are lost with it, so
  download one from time to time.
- **When you restore.** Everything goes back to how it was on the day of the backup, passwords included. You
  have to sign in again, and so do consoles connected since. A backup of the current state is saved first, in
  case you want to undo it.
- **On another server.** Use the same `VAULT5_SECRET_KEY` and the same or a later version of Vault5. With another
  key you would have to enter the source credentials and the notification address again.

Treat the file like a password: it contains the accounts and the encrypted source credentials.

## API

Errors always have the form `{ "error": { "code": "…", "message": "…" } }`. The message comes in Spanish or
English according to `Accept-Language`, and in the server's language without it. Console routes require
`Authorization: Bearer <console token>` and admin ones, the token `POST /api/v1/login` returns to an
administrator.

| Method and route                                   | Access  | Use                                                                                           |
| -------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------- |
| `GET /api/v1/health`                               | Public  | Status, name and version                                                                      |
| `POST /api/v1/login`                               | Public  | Signs in to the panel with username and password                                              |
| `GET`, `DELETE /api/v1/session`                    | Session | Who is signed in, and signing out                                                             |
| `POST /api/v1/console/login`                       | Public  | Token for a console, with username and password                                               |
| `POST /api/v1/console/login-requests`              | Public  | Requests a QR code. With `/claim`, collects the token once approved                           |
| `GET`, `POST /api/v1/login-requests/:code`         | Session | Which console is asking, and approving or rejecting it                                        |
| `POST /api/v1/console/sync`                        | Console | Reports its installs and collects those requested in the panel. With `info`, says what it has |
| `POST /api/v1/console/report`                      | Console | Stores its diagnostics                                                                        |
| `POST /api/v1/favorites`                           | Console | Adds and removes favourites of its account (`add`, `remove`) and returns them all             |
| `GET /api/v1/discover`                             | Console | Featured games and Discover rows                                                              |
| `GET /api/v1/genres`                               | Console | Genres and how many games each one has                                                        |
| `GET /api/v1/games`                                | Console | Catalogue: `q`, `platform`, `genre`, `ids`, `titleIds`, `sort`, `page`, `pageSize`            |
| `GET /api/v1/games/:id`                            | Console | Game page                                                                                     |
| `GET`, `HEAD /api/v1/games/:id/download`           | Console | Package or image, with `Range`, `If-Range` and `ETag`                                         |
| `GET /api/v1/games/:id/files`                      | Console | Files of a folder game. With `/<path>`, downloads one                                         |
| `GET`, `HEAD /api/v1/addons/:id/download`          | Console | Update or DLC                                                                                 |
| `GET`, `HEAD /api/v1/live/:exp/:device/:sig/:file` | Signed  | Package for direct mode, with `Range`                                                         |
| `GET /api/v1/games/:id/cover`                      | Signed  | Cover, with the signed address the catalogue gives                                            |
| `GET /api/v1/games/:id/media/:mediaId`             | Signed  | Background or screenshot                                                                      |
| `GET`, `HEAD /api/v1/games/:id/trailer`            | Signed  | Trailer. With `via=server` the server passes it on instead of redirecting                     |
| `GET /api/v1/games/:id/similar`                    | Console | Similar games                                                                                 |
| `GET /api/v1/store/update`                         | Console | Latest version of the store. `refresh=true` checks again                                      |
| `GET`, `HEAD /api/v1/store/package/:version`       | Console | Its package, with `Range`, `If-Range` and `ETag`                                              |
| `/api/v1/admin/sources`, `games`, `addons`         | Admin   | Sources, games, updates and DLC. With `/:id/verify`, checks a file                            |
| `PATCH /api/v1/admin/games`                        | Admin   | Edits several games at once. `GET /games/ids` gives those in a search                         |
| `GET`, `DELETE /api/v1/admin/missing`              | Admin   | Packages no longer in their source, and removing them                                         |
| `GET`, `PATCH /api/v1/admin/settings`              | Admin   | Language, how often to scan and back up, and whether to save images and trailers              |
| `GET`, `PUT /api/v1/admin/notifications`           | Admin   | Phone notifications. With `/test`, sends a test                                               |
| `GET /api/v1/admin/stats`                          | Admin   | Space per source, duplicates and most installed                                               |
| `/api/v1/admin/collections`                        | Admin   | Collections and their order. With `/preview`, the games that match some rules                 |
| `/api/v1/admin/backups`                            | Admin   | Backups: create, download, upload (`/upload`), restore and delete                             |
| `/api/v1/admin/devices`, `users`                   | Admin   | Consoles and accounts                                                                         |
| `GET`, `DELETE /api/v1/admin/activity`             | Admin   | Install history: `result=failed`, `device`, `user`, `page`, `pageSize`                        |
| `POST /api/v1/admin/devices/:id/installs`          | Admin   | Installs a game on a console                                                                  |
| `GET`, `POST /api/v1/admin/info`                   | Admin   | Games without info and lookup in PlayStation Store                                            |
| `/api/v1/admin/jobs`, `events`                     | Admin   | Jobs and their live progress (SSE)                                                            |

The types are in [`packages/contracts/src/types.ts`](../packages/contracts/src/types.ts).
