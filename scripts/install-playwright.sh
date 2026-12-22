#!/usr/bin/env bash
# Instala Chromium y, en la imagen Debian 12 del wrapper Node, bibliotecas locales sin sudo.
set -euo pipefail
export PLAYWRIGHT_BROWSERS_PATH=0
playwright install chromium

browser=(node_modules/playwright-core/.local-browsers/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell)
if [[ ! -f "${browser[0]}" ]] || ! command -v ldd >/dev/null; then
  exit 0
fi

libs="$PWD/node_modules/.cache/fluxtable-chromium"
export LD_LIBRARY_PATH="$libs/usr/lib/x86_64-linux-gnu:$libs/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
if ! ldd "${browser[0]}" | grep 'not found'; then
  exit 0
fi

# El wrapper nd utiliza Node 22 sobre Debian bookworm (amd64) y un usuario sin privilegios.
source /etc/os-release
if [[ "$ID" != debian || "$VERSION_ID" != 12 || "$(uname -m)" != x86_64 ]]; then
  echo 'Instala las dependencias de sistema de Chromium para tu plataforma.' >&2
  exit 1
fi

apt_dir=$(mktemp -d)
trap 'rm -rf "$apt_dir"' EXIT
mkdir -p "$apt_dir/lists/partial" "$apt_dir/cache/archives/partial" "$libs"
apt_options=(-o "Dir::State::lists=$apt_dir/lists" -o "Dir::Cache=$apt_dir/cache" -o Debug::NoLocking=true)
apt-get "${apt_options[@]}" update
# APT resuelve también las dependencias transitivas ausentes en la imagen.
apt-get "${apt_options[@]}" --download-only --no-install-recommends -y install \
  libnspr4 libnss3 libatk1.0-0 libatk-bridge2.0-0 libdbus-1-3 libxcomposite1 \
  libxdamage1 libxfixes3 libxrandr2 libgbm1 libxkbcommon0 libasound2 libatspi2.0-0
for package in "$apt_dir"/cache/archives/*.deb; do
  dpkg-deb -x "$package" "$libs"
done
if ldd "${browser[0]}" | grep 'not found'; then
  echo 'Faltan bibliotecas de Chromium.' >&2
  exit 1
fi
