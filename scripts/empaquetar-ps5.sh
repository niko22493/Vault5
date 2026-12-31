#!/usr/bin/env bash
# Convierte la carpeta de la aplicación, ya compilada, en un paquete instalable (fpkg).
#
#   bash scripts/empaquetar-ps5.sh <carpeta de la aplicación> <paquete de salida>
#
# Descarga LibProsperoPKG y, si no está el SDK de .NET 10, también el SDK. No usa sudo.
set -euo pipefail

APP="$(realpath "$1")"
OUTPUT="$(realpath -m "$2")"
HERE="$(realpath "$(dirname "$0")")"

LIBRARY="${VAULT5_LIBPROSPEROPKG_DIR:-$HOME/libprosperopkg}"
# Versión 3.0, la que se ha probado en una consola.
LIBRARY_REVISION=3da91e0cbd7dfb37c6dcdf676409cc85c04f1265
DOTNET_VERSION=10.0.405
DOTNET_SHA512=04194d97c08e371b9a91fa0617ad23dc6b228d3f7c776201c01af1433d569f95f3f30c88c6617c3bbc70f54eb8b4c4333a8b02bdb3ec80fb684dce54e2a37da5
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1

if ! dotnet --list-sdks 2>/dev/null | grep -q '^10\.'; then
  dotnet_dir="$HOME/.local/dotnet-$DOTNET_VERSION"
  if [ ! -x "$dotnet_dir/dotnet" ]; then
    tmp="$(mktemp -d)"
    file="dotnet-sdk-$DOTNET_VERSION-linux-x64.tar.gz"
    curl -fsSL -o "$tmp/$file" "https://builds.dotnet.microsoft.com/dotnet/Sdk/$DOTNET_VERSION/$file"
    echo "$DOTNET_SHA512  $tmp/$file" | sha512sum --check --quiet -
    mkdir -p "$dotnet_dir"
    tar -xzf "$tmp/$file" -C "$dotnet_dir"
    rm -r "$tmp"
  fi
  export DOTNET_ROOT="$dotnet_dir" PATH="$dotnet_dir:$PATH"
fi

if [ ! -d "$LIBRARY/.git" ]; then
  git init --quiet "$LIBRARY"
  git -C "$LIBRARY" remote add origin https://github.com/SvenGDK/LibProsperoPKG.git
fi
if ! git -C "$LIBRARY" cat-file -e "$LIBRARY_REVISION^{commit}" 2>/dev/null; then
  git -C "$LIBRARY" fetch --quiet --depth 1 origin "$LIBRARY_REVISION"
fi
git -C "$LIBRARY" checkout --quiet --force "$LIBRARY_REVISION"
# Firmar un payload lo inutiliza: el cargador de la consola espera el .elf tal como se compiló.
git -C "$LIBRARY" apply "$HERE/empaquetar/payloads-sin-firmar.patch"

# Se compila en una copia para no dejar bin/ y obj/ en el repositorio.
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
cp "$HERE"/empaquetar/{Program.cs,empaquetar.csproj} "$build/"
dotnet build "$build/empaquetar.csproj" -c Release -v quiet -nowarn:CS1591 \
  "-p:LibProsperoPkgDir=$LIBRARY" -o "$build/bin"
mkdir -p "$(dirname "$OUTPUT")"
dotnet "$build/bin/empaquetar.dll" "$APP" "$OUTPUT"
