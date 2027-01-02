# PS5 integration

**English** | [Español](integracion-ps5.md)

The store is written against the documented API of [ps5-react](https://github.com/JVK3R/ps5-react) 0.2.0.
Version 0.1.0 was tested on a console with **firmware 14.23, kstuff and ShadowMount+**: it starts, connects to
the server, and downloads and installs a small PS4 package. It has also been tested on the same console as an
installable package. This page explains how to install it, how to build it and what remains to be checked.

## Install on the console

The console needs an active homebrew environment with two things:

- **Support for native PS5 fpkg.** Tested with kstuff-ng 1.06 on firmware 14.23.
- **An ELF loader on port 9021.** The store uses it from startup to reach the network and the disk, and later
  to install.

1. If you had the store in a folder (0.3.0 or earlier), delete `/data/homebrew/PPSA99105` and remove its icon.
   Two copies of the same app must not coexist. You may have to connect it again.
2. Download the `.pkg` from the [latest version](https://github.com/niko22493/Vault5/releases/latest) and
   install it with your usual package installer.
3. Open **Vault5** and connect it to your server.

### Update

When there is a new version, **Update** appears in the header. The store checks when it opens and every half
hour, and if it couldn't, it says so in **Servers**. You can also check in **Servers > Check for
updates**. The store downloads the package from your server, checks its hash, closes and opens again already
updated. Your servers and favourites are kept.

It needs a server on 0.4.0 or later. If something fails, the store explains it when it opens and you stay on
the previous version; you can always install the `.pkg` by hand.

Internally, an app can't install itself: the store sends the loader
[store_updater.c](../apps/ps5-store/payloads/store_updater.c), which waits for it to close, installs the
package and opens it. That program has full permissions, so it only accepts a package with the store's ID at a
fixed path.

### Follow the install

ps5-react stops reporting when the game can already be opened, even if the console is still copying. To show
the progress to the end, the store sends the loader
[install_monitor.c](../apps/ps5-store/payloads/install_monitor.c), which reads the installer's status and
writes it to `/data/vault5/install`. If it doesn't start, the install finishes anyway and the store shows the
progress ps5-react gives.

### Direct mode (experimental)

In **Downloads** you can turn on **Direct mode**: the console downloads the package from your server and
installs it at the same time, without saving it first in `/data/vault5/packages` or deleting it afterwards. You
don't need room for two copies. It applies to what you add from then on, and needs a server on 0.8.0 or later.

It is off by default because it hasn't been tested on a console yet, and it has limits:

- The system does the download: you can't pause or cancel it from the store.
- The package hash isn't checked.
- If the console rejects the address, the store says so and downloads the package first, as usual.
- If it fails midway, **Try again** uses the normal mode.
- If you close the store the install goes on, and its progress is shown again when you open it.

Internally, the same `install_monitor.c` gives the system installer an address instead of a file. It only
accepts HTTP or HTTPS addresses ending in `.pkg`.

### Installed games

The store asks the local ShadowMount+ API (`127.0.0.1:10101`) which games there are and in which version, and
compares it with the newest on your server. Without ShadowMount+ it looks at the folder names in `/user/app`: it
knows what is installed, but it can't tell you about updates. The list is sent only to your server, to compare
it with the catalogue and show it in the panel.

### Play

The page of an installed game has a **Play** button. The console doesn't let an app open another while it is on
screen, so the store sends the loader [title_launcher.c](../apps/ps5-store/payloads/title_launcher.c) and
closes; that program waits for it to finish and opens the game. It only opens `CUSA` and `PPSA` titles. If the
console rejects it, it opens the store again, which shows the error code.

Downloads stop when the store closes, so it asks first if any are in progress.

### Firmware warning

PS5 games state the system they need in `param.json`. If it is newer than the console's, the store says so on
the game's page and asks before downloading. It doesn't prevent it, because an adapted game may still work.
Many fpkgs state none, and then there is no warning. Nor is there one for PS4 games: their numbering is
different.

The PS5 has two version numbers: its own and the one it shows to PS4 games, for example 14.23 and 14.09.
ps5-react reads the second, so [a patch](../scripts/ps5-react/firmware-de-ps5.patch) makes it read the PS5's own.

### Moving backgrounds

In Library and Downloads, the selected game's image drifts slowly behind the content. ps5-react would repaint the
whole screen on every frame; with [another patch](../scripts/ps5-react/capas-en-movimiento.patch), the GPU moves it
without repainting anything.

### Trailers

**Watch trailer**, on the game's page, opens it full screen with sound. Cross pauses and resumes, left and right
skip 10 seconds and Circle closes it. It is played by ps5-react's `<Video>`, with the console's video decoder
and [FFmpeg](https://ffmpeg.org) 7.1.5 to read the file. FFmpeg uses the LGPL 3 or later, and its notice is
inside the package.

Because of video, the store asks the console for 1 GiB of flexible memory instead of 448 MiB.

### Diagnostics

In **Servers > Diagnostics** the store checks the server and its access, the payload loader, ShadowMount+, the
space on each drive and whether it can write to it. It says what to do next to each failure. The result is also
kept in the panel, in **Consoles > View console**.

### Uninstall and see the space

**Downloads > Storage** shows the installed games, from largest to smallest, and the free space on each drive.
Choose one to uninstall it; you can also do it from its page.

It needs ShadowMount+ 1.7 or later. If the game is an image or a folder, its files are deleted too, because
otherwise ShadowMount+ would add it again; the store tells you first what will be deleted.

### Images and folders

`.ffpkg`, `.exfat` and folder games are downloaded in full to `vault5/packages` and, when finished, moved to
the `homebrew` folder on the same drive. ShadowMount+ finds them there and adds them to the console. If
ShadowMount+ isn't running, the store says so before downloading anything.

### Drive, speed and order

In **Downloads > Settings**:

- **Drive.** The internal one or a USB one. Packages are kept there only until they are installed, and the
  console decides where the game goes. Images and folders stay on the chosen drive. Use exFAT: FAT32 doesn't
  support files over 4 GB.
- **Speed limit.** From 2 to 50 MB/s, or no limit. It doesn't affect direct mode.

To change the order, move to a waiting download and press Triangle: it goes ahead of the previous one.

### Long downloads

While something is running, the store asks the console not to enter rest mode. Downloads stop when you close
the store and carry on by themselves when you open it. A paused download stays paused.

### Notifications

The store tells you, at the top right, about installs and uninstalls that finish, failures and their reason,
installs requested from the panel, new games on the server, updates, a drive with less than 20 GB free and a
server that stops responding for about a minute. If several finish in a row, it groups them.

The bell in the header keeps the last 40, even if you close the store. Cross opens the game's page and Square clears
the list.

These only show inside the store. To find out outside it too, turn on the console's in **Servers > Store settings >
Console notifications**: all, failures only or none, which is the default. The PS5 puts "Debug" in front of them,
and the store can't change that. ShadowMount+'s notifications are its own and stay the same.

### Language, sounds and vibration

In **Servers > Store settings**. The store uses the console's language if it is English, Spanish, French,
German, Italian or Portuguese, and English otherwise; you can choose another. Game descriptions appear in the
language your server saved them in.

## Build

GitHub Actions builds every version with the same script described here.

### Prepare ps5-react

You need Linux, macOS or WSL 2. These steps are for Ubuntu 24.04, the system ps5-react's CI uses. On Windows,
first install Ubuntu from an administrator PowerShell and restart:

```powershell
wsl --install -d Ubuntu-24.04
```

Then, from the Vault5 folder, this script does everything below and leaves the `Vault5.pkg` package, the app in
a folder and the ps5-react example in `dist/ps5`. It asks for your Linux password to install the Ubuntu
packages:

```powershell
wsl -d Ubuntu-24.04 -- bash scripts/compilar-ps5.sh
```

The script builds the version of Vault5 published on GitHub, not local changes you haven't pushed.

To do it by hand, inside Ubuntu, install [Node.js](https://nodejs.org) 24 or later (Ubuntu's own is older) and
the build tools:

```sh
sudo apt update
sudo apt install python3 python3-venv git cmake clang-18 lld-18 llvm-18 nasm zstd unzip zip \
  libsdl2-dev libcurl4-openssl-dev libarchive-dev libarchive-tools liblzma-dev libssl-dev zlib1g-dev
```

Clone Vault5 in your Linux folder (`~`), not in `/mnt/c`, where building is much slower:

```sh
export PATH="/usr/lib/llvm-18/bin:$PATH"   # ps5-react looks for clang++ without a suffix
git clone https://github.com/niko22493/Vault5.git ~/vault5
cd ~/vault5
npm ci
git clone https://github.com/JVK3R/ps5-react.git ../ps5-react
git -C ../ps5-react apply "$PWD"/scripts/ps5-react/*.patch
python3 -m venv ../ps5-react/.venv
source ../ps5-react/.venv/bin/activate
python3 -m pip install -r ../ps5-react/requirements.txt
npm ci --prefix ../ps5-react
npm run doctor --prefix ../ps5-react
```

Keep ps5-react outside the Vault5 folder: inside, it would find Vault5's `esbuild` and wouldn't build. The last
command tells you if anything is missing. In each new terminal, repeat the `export` and the `source` before
building. If ps5-react is in another folder, set it with `VAULT5_PS5_REACT_DIR`.

### Native preview

```sh
npm run native:preview -w @vault5/ps5-store
```

It draws with the same engine as the console. Use it to check type, accents and margins. Package installation
always fails in it; test that flow with `npm run preview`.

### Build for the console

```sh
npm run native:build -w @vault5/ps5-store
```

ps5-react downloads the pinned version of the PS5 Payload SDK and leaves the result in `../ps5-react/dist`: the
`PPSA99105` folder and a `PPSA99105.zip` with the same contents.

### Create the package

```sh
bash scripts/empaquetar-ps5.sh ../ps5-react/dist/PPSA99105 Vault5.pkg
```

It uses [LibProsperoPKG](https://github.com/SvenGDK/LibProsperoPKG) 3.0 and the .NET 10 SDK, which it downloads
if it can't find them, and checks the result. It applies a
[one-line change](../scripts/empaquetar/payloads-sin-firmar.patch) to the library: without it, the `.elf` files
would be signed too and the console's loader could no longer run them.

The console sees version 0.4.0 as `01.004.000`: installed apps start at 01.

### Firmware above 13.60

The 0.42 SDK that ps5-react downloads doesn't recognise firmware above 13.60: the components that give access
to the network, the disk and the installer would fail at startup. The script uses the SDK's `dfcd88c` revision,
which goes up to 14.42. If you build by hand, set the folder of a compatible SDK in `PS5_PAYLOAD_SDK`. The SDK
recognising a firmware doesn't guarantee that everything works on it.

## Try it on another console or firmware

If the package doesn't install or open, copy the `PPSA99105` folder to `/data/homebrew/PPSA99105/` instead and
register it as your loader requires (with ShadowMount+, copying it is enough). That tells you whether the
format is the problem. From a folder, the store can't update itself. Also try the ps5-react example,
`PPSA99053`: if it doesn't open either, the problem is in the console or the loader, not in Vault5.

Go in this order and stop at the first failure, which pins it down:

| Test                                  | What it confirms                   |
| ------------------------------------- | ---------------------------------- |
| It opens and accents look right       | Build, fonts and registration      |
| D-pad, buttons, L1, R1 and L2 respond | Controller and focus               |
| It finds the server and connects      | Network, keyboard and disk access  |
| Discover shows covers                 | API and images                     |
| It downloads a small package          | Writing to `/data/vault5/packages` |
| Close and open: the server is there   | Saved data                         |
| It installs that package              | `Packages.install` and the loader  |

ps5-react doesn't document where the app's logs go. Note the message on screen and look at the server's at the
same time with `docker compose logs -f vault5`: they show whether the console managed to connect.

## Change the game installer

The queue only knows `FpkgInstallerAdapter` ([types.ts](../apps/ps5-store/src/installer/types.ts)):

| Adapter                  | Where it's used | What it does                                                        |
| ------------------------ | --------------- | ------------------------------------------------------------------- |
| `NativePackageInstaller` | Console         | Calls ps5-react's `Packages.install`, or the payload in direct mode |
| `MockInstaller`          | Preview         | Simulates success, failure, a missing loader or playable            |

To use another payload, write a class that implements the interface and choose it in
[main.tsx](../apps/ps5-store/src/main.tsx). The adapter receives a complete, already verified package. It must
return `completed` only when the file can be deleted; when in doubt, `playable`. The `installLive` method, the
one for direct mode, is optional: without it, the mode isn't offered.

## Pending checks on hardware

Those that affect a specific file name it and have a `TODO(ps5)` there. When you test them, note the model,
firmware and loader.

- [x] The app starts, connects, downloads and installs a small PS4 package (0.1.0, firmware 14.23, kstuff and
      ShadowMount+). This also confirms `setTimeout` and writing to `/data/vault5/packages`.
- [x] An fpkg of the store installs, opens, connects and installs a game, and another version installs on top
      without losing the settings (firmware 14.23, kstuff-ng 1.06).
- [x] Updating from the store itself (`store_updater.c`), from 0.12.0 to 0.14.0 (firmware 14.23).
- [ ] The design (0.2.0 and 0.5.0): bold type, gradients, focus ring, carousels, full-screen screenshots and
      how smooth the animations are.
- [ ] How smoothly the game page scrolls with the fixed image behind the translucent panels (0.9.0).
- [ ] Finding servers on the network (`LocalNetwork.broadcast`) and the QR code (0.5.0).
- [ ] Install progress to the end (`install_monitor.c`). Only tested on a computer, with a simulated console.
- [ ] Direct mode (0.8.0): that the installer accepts the address, and that the install goes on when the store
      closes.
- [ ] Installed games (0.8.0): that ShadowMount+ answers with the fields in its documentation, and that
      `/user/app` can be read (`console-games.ts`).
- [ ] Uninstalling a game and seeing how much each one takes, with ShadowMount+ 1.7 (0.10.0).
- [ ] An image game and a folder game (0.10.0): that ShadowMount+ adds them when they are left in `homebrew`.
- [ ] Saving to a USB drive (0.10.0): that the store finds it at `/mnt/usb` or `/mnt/ext`, can write to it and
      installs from there (`disks.ts`).
- [ ] The speed limit on the console (0.10.0).
- [ ] **Play** (0.13.0): that `title_launcher.c` opens PS4 games, PS5 games and those mounted by ShadowMount+,
      and that the store opens again if the console rejects one. Only tested on a computer, with a simulated
      console.
- [ ] Trailers (0.14.0): that they play smoothly and with sound on firmware 14.23, that skipping works, and that
      the store still starts now that it asks for more memory. ps5-react has only tested video on 13.60.
- [ ] Images straight from PlayStation Store (0.14.0), and that they go through the server if the console can't
      reach it.
- [ ] The diagnostics (0.13.0), and that the firmware they show matches the one in the PS5's **Settings**. Up to
      0.14.0 they showed the PS4 one.
- [ ] The controller vibration (0.11.0) when navigating.
- [ ] That the store starts in the console's language (0.11.0).
- [ ] That the console doesn't enter rest mode during a download and that the console's notifications show when
      turned on (0.8.0).
- [ ] The store's notifications (0.16.0): that they slide in and out smoothly, also over a game page or a trailer,
      and that both of their sounds are heard.
- [ ] Installing an update and a DLC after their game.
- [ ] Large packages, of several GB.
- [ ] HTTPS accepts your domain's certificate.
- [ ] What `Downloads` returns when it fails because of the network, space or hash (`downloader.ts`).
- [ ] An interrupted download carries on where it was, also after closing the app.
- [ ] What error `Packages.install` gives without a loader at `127.0.0.1:9021` (`native.ts`).
- [ ] The package can be deleted when `completed` arrives.
- [ ] Which packages each firmware accepts. According to ps5-react, fake PS5 ones install but don't start above
      11.60.

An install the console has already accepted can't be cancelled: that is why the queue only offers **Pause** and
**Cancel** during the download.
