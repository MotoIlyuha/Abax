#!/usr/bin/env bash
set -euo pipefail

target=.preview-models/rnnoise.wasm
hash=c2b6449c5f3d3136c9819dd23211907233b6cfd2b2195082463ba26c879e1910
matches_hash() {
  printf '%s  %s\n' "$hash" "$1" | sha256sum --check --status
}

if [[ -f "$target" ]] && matches_hash "$target"; then
  exit 0
fi
mkdir -p "$(dirname "$target")"
tmp=$(mktemp "$(dirname "$target")/.rnnoise.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT

for base in https://cdn.katana.video/carrot/denoise/v/0.0.5 https://cdn.longpipe.dev/models/v/0.0.5; do
  if curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
    --max-time 40 --max-filesize 150000 "$base/rnnoise.wasm" -o "$tmp" &&
    matches_hash "$tmp"; then
    mv -- "$tmp" "$target"
    exit 0
  fi
done
echo 'Не удалось скачать RNNoise WASM с ожидаемой контрольной суммой' >&2
exit 1
