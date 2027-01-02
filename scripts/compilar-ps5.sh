#!/usr/bin/env bash
# Prepara Ubuntu 24.04 (o WSL 2) y compila dos aplicaciones para la PS5: el ejemplo de
# ps5-react, que sirve para saber si la consola lo admite, y Vault5. Se puede repetir.
#
#   bash scripts/compilar-ps5.sh [carpeta de salida]
#
# De Vault5 crea también el paquete instalable, Vault5.pkg.
#
# Descarga paquetes de Ubuntu, Node.js, ps5-react, sus dependencias (con FFmpeg, para los tráilers), el
# PS5 Payload SDK 0.42, el código de una revisión posterior del SDK, LibProsperoPKG y, si falta, el SDK
# de .NET 10.
# sudo solo se usa para los paquetes de Ubuntu.
set -euo pipefail

NODE_VERSION=v26.15.1
WORK="${VAULT5_WORK_DIR:-$HOME/vault5}"
REPO=https://github.com/niko22493/Vault5.git
# Fuera de la carpeta de Vault5: dentro, ps5-react encontraría el esbuild de Vault5 y no compilaría.
export VAULT5_PS5_REACT_DIR="${VAULT5_PS5_REACT_DIR:-$HOME/ps5-react}"
FRAMEWORK="$VAULT5_PS5_REACT_DIR"
OUT="$(realpath -m "${1:-$(dirname "$0")/../dist/ps5}")"

# La revisión de ps5-react con la que se ha probado Vault5.
FRAMEWORK_REVISION=c1572f6
# El SDK 0.42 que descarga ps5-react no reconoce firmwares posteriores al 13.60. Esta revisión, la
# que ps5-react fija como sdkSource, llega hasta el 14.42.
SDK_REVISION=dfcd88c5b30c6afd60a8ee771e46fef23e6a6aa0
SDK_SOURCE="$HOME/ps5-sdk-src"
SDK="$HOME/ps5-payload-sdk-${SDK_REVISION:0:7}"

step() { printf '\n== %s\n' "$1"; }

step '1/8 Paquetes de Ubuntu (pide tu contraseña de Linux)'
packages=(python3 python3-venv git curl xz-utils cmake clang-18 lld-18 llvm-18 nasm zstd unzip zip
  libsdl2-dev libcurl4-openssl-dev libarchive-dev libarchive-tools liblzma-dev libssl-dev zlib1g-dev)
if ! dpkg -s "${packages[@]}" >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install --yes "${packages[@]}"
fi

step "2/8 Node.js $NODE_VERSION en ~/.local"
node_dir="$HOME/.local/node-$NODE_VERSION-linux-x64"
if [ ! -x "$node_dir/bin/node" ]; then
  mkdir -p "$HOME/.local"
  tmp="$(mktemp -d)"
  file="node-$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSL -o "$tmp/$file" "https://nodejs.org/dist/$NODE_VERSION/$file"
  curl -fsSL -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
  (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum --check -)
  tar -xJf "$tmp/$file" -C "$HOME/.local"
  rm -r "$tmp"
fi
# Ubuntu instala clang con sufijo (clang++-18); ps5-react lo busca sin él.
export PATH="$node_dir/bin:/usr/lib/llvm-18/bin:$PATH"

step "3/8 Vault5 en $WORK"
if [ -d "$WORK/.git" ]; then
  # Con un tag o un commit concretos, como en GitHub Actions, no hay rama que actualizar.
  if git -C "$WORK" symbolic-ref --quiet HEAD >/dev/null; then git -C "$WORK" pull --ff-only; fi
else
  git clone "$REPO" "$WORK"
fi
(cd "$WORK" && npm ci --no-audit --no-fund)

step '4/8 ps5-react'
if [ ! -d "$FRAMEWORK/.git" ]; then
  git clone https://github.com/JVK3R/ps5-react.git "$FRAMEWORK"
  git -C "$FRAMEWORK" checkout --quiet "$FRAMEWORK_REVISION"
fi
git -C "$FRAMEWORK" log -1 --format='Versión: %h %cs %s'
# Correcciones que ps5-react todavía no tiene. Si ya están puestas, no se repiten.
apply_patches() {
  local patch
  for patch in "$WORK"/scripts/ps5-react/*.patch; do
    git -C "$FRAMEWORK" apply --check --reverse "$patch" 2>/dev/null ||
      git -C "$FRAMEWORK" apply "$patch" || return 1
  done
}
if ! apply_patches 2>/dev/null; then
  # Quedan los de una versión anterior de Vault5: se apartan con git stash y se ponen los de esta.
  git -C "$FRAMEWORK" -c user.name=vault5 -c user.email=vault5@localhost stash push --quiet \
    --include-untracked --message 'vault5: parches anteriores' -- native patches dependencies.lock.json
  apply_patches
fi
[ -d "$FRAMEWORK/.venv" ] || python3 -m venv "$FRAMEWORK/.venv"
# shellcheck disable=SC1091
source "$FRAMEWORK/.venv/bin/activate"
python3 -m pip install --quiet -r "$FRAMEWORK/requirements.txt"
(cd "$FRAMEWORK" && npm ci --no-audit --no-fund && npm run doctor)

step "5/8 PS5 Payload SDK ${SDK_REVISION:0:7}"
if [ ! -f "$SDK/.vault5-listo" ]; then
  # La base es el SDK 0.42, que trae libc++ compilada; esta revisión no la cambia.
  python3 - "$FRAMEWORK" <<'PY'
import sys, zipfile
sys.path.insert(0, f"{sys.argv[1]}/tools")
from common import DEPS, LOCK, fetch
target = DEPS / "sdk/ps5-payload-sdk"
if not (target / "bin/prospero-lld").exists():
    with zipfile.ZipFile(fetch(LOCK["sdk"]["url"], DEPS / "sdk.zip", LOCK["sdk"]["sha256"])) as archive:
        archive.extractall(DEPS / "sdk")
    for path in (target / "bin").iterdir():
        path.chmod(path.stat().st_mode | 0o111)
PY
  if [ ! -d "$SDK_SOURCE/.git" ]; then
    git init --quiet "$SDK_SOURCE"
    git -C "$SDK_SOURCE" remote add origin https://github.com/ps5-payload-dev/sdk.git
  fi
  git -C "$SDK_SOURCE" fetch --quiet --depth 1 origin "$SDK_REVISION"
  git -C "$SDK_SOURCE" checkout --quiet "$SDK_REVISION"
  mkdir -p "$SDK"
  cp -a "$FRAMEWORK/.deps/sdk/ps5-payload-sdk/." "$SDK/"
  make -C "$SDK_SOURCE" DESTDIR="$SDK" install >"$SDK/build.log"
  # Lo compilado con otro SDK no sirve.
  rm -rf "$FRAMEWORK/.build"
  touch "$SDK/.vault5-listo"
fi
export PS5_PAYLOAD_SDK="$SDK"

step '6/8 Compilar el ejemplo de ps5-react'
(cd "$FRAMEWORK" && npm run build)

step '7/8 Compilar Vault5'
(cd "$WORK" && npm run native:build -w @vault5/ps5-store)

mkdir -p "$OUT"
for item in "$FRAMEWORK"/dist/*; do
  rm -rf "${OUT:?}/$(basename "$item")"
  cp -r "$item" "$OUT/"
done

step '8/8 Crear el paquete instalable'
bash "$WORK/scripts/empaquetar-ps5.sh" "$OUT/PPSA99105" "$OUT/Vault5.pkg"
step "Terminado. Resultado en $OUT"
ls -1 "$OUT"
