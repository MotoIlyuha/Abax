#!/usr/bin/env bash
set -euo pipefail

if [[ ! "$1" =~ ^[0-9a-f]{40}$ || "$(git rev-parse HEAD)" != "$1" ]]; then
  echo 'Коммит рабочей копии не совпадает с выбранным SHA' >&2
  exit 1
fi

export ABAX_PREVIEW_BUILD=1 DOSKA_API_URL=https://preview.abaxboard.ru DOSKA_RELAY_URL=''
export LIVEKIT_URL=wss://calls.abaxboard.ru ELECTRON_SKIP_BINARY_DOWNLOAD=1
npm ci --no-audit --no-fund
bash "$(dirname "$0")/prepare-rnnoise.sh"
npm run build
npm run server:build
for path in dist/labs/{calls,audio}/index.html dist/preview-models/rnnoise.wasm dist-server/index.mjs; do
  test -s "$path"
done
test -s src/audio-lab/LICENSE-AUDIO-DENOISERS.txt
cp src/audio-lab/LICENSE-AUDIO-DENOISERS.txt dist/preview-models/LICENSE-AUDIO-DENOISERS.txt
node -e 'const { version } = require("./package.json");
  const [commit, ref] = process.argv.slice(1);
  process.stdout.write(JSON.stringify({version, commit, ref}) + "\n")' "$1" "$2" > dist/preview-version.json

release=$(mktemp -d)
trap 'rm -rf -- "$release"' EXIT
mv dist dist-server "$release"
mkdir "$release/node_modules"
cp -R node_modules/{better-sqlite3,bindings,file-uri-to-path,ws} "$release/node_modules/"
node --input-type=module - "$release" <<'NODE'
import { createRequire } from 'node:module';
import { join } from 'node:path';
const require = createRequire(join(process.argv[2], 'dist-server/index.mjs'));
new (require('better-sqlite3'))(':memory:').close();
require('ws');
NODE
tar -C "$release" -czf "$3" dist dist-server node_modules
