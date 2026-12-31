# `ps5-react` audit

**English** | [Español](auditoria-ps5-react.md)

Review done on 30 December 2026 by reading the code and documentation of
[JVK3R/ps5-react](https://github.com/JVK3R/ps5-react) (`main` branch, version 0.2.0). That repository
continues half144's original, which is no longer available. Nothing was run on a console.

## How its preview works

- It is a native C++20 program (`native/desktop/`) that opens a window with **SDL2** and draws with
  **OpenGL 4.1**. React is rasterised on the CPU with the same engine the console uses.
- **It doesn't depend on macOS only**: it also works on Linux. On Windows it is only supported inside
  **WSL 2** (Ubuntu 24.04), not natively.
- `npm run dev` rebuilds and **restarts** the window when you save. It keeps `useState` values with simple
  data and the focus, but it isn't React hot reload.
- It needs clang, cmake, SDL2, libcurl, libarchive, OpenSSL and Python 3.12 with Pillow.
- Package installation always fails in the preview, so that flow can't be tested.

## What the Vault5 preview adds

| Need                                  | Native preview | Vault5 preview            |
| ------------------------------------- | -------------- | ------------------------- |
| Windows without WSL                   | No             | Yes                       |
| Requirements                          | C++ toolchain  | Node                      |
| Changes on save                       | Restarts       | Fast Refresh              |
| Simulate network, errors and installs | No             | Yes                       |
| Same drawing engine as the console    | Yes            | **No** (uses the browser) |

They complement each other: the web one is for iterating and the native one for checking the final look. The
web one implements the subset of `@ps5-react/core` the store uses (`packages/ps5-react-web`).

## Runtime limits that shape the code

- There is no `fetch`, `AbortController`, `Proxy`, `ArrayBuffer`, typed arrays or `Date` objects
  (`Date.now()` does exist). `URL`, `Intl` and `crypto` aren't documented either. ESLint forbids them in
  `apps/ps5-store/src` and `packages/contracts/src`.
- There are no shadows, filters or CSS Grid. The preview warns in the console if an unsupported style is used.
- The font size must be a **literal**: fonts are converted to bitmaps at build time.
- Only ASCII characters are included, unless `assets.config.js` adds more. Without that, accented letters
  would be drawn as `?`.
- `<Image>` documents no headers, so covers use signed paths that expire.
- There is no secure credential storage, only files in the app's space.
- HTTP responses are limited to 4 MiB (1 MiB by default), hence the pagination.
- Downloads stop when you leave the app. They resume if queued again with the same destination.

## Native integration: what is documented and what remains to be tested

`Packages.install({ path, name })` accepts `.pkg` and `.fpkg` in `/data`, `/mnt/usb*` and `/mnt/ext*`.
According to its documentation:

- it needs a payload loader listening on `127.0.0.1:9021`;
- fake packages need a kernel that accepts them;
- with firmware above 11.60, fake PS5 packages install but don't start;
- `cancel()` only stops reporting: the console finishes an install it has already accepted.

The project itself states that this feature isn't validated on hardware. Vault5 keeps it isolated behind
`FpkgInstallerAdapter`, with the open points marked as `TODO(ps5)`.

## License

`ps5-react` is GPL-3.0-or-later with an attribution clause. The store is distributed combined with it, so
Vault5 uses the same license. Anyone who redistributes the compiled app must keep the attribution: “PS5
React — created by half144 and PS5 React contributors.”
