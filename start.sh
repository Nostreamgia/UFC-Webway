#!/usr/bin/env bash
# Upload start.sh, webchat.js and webchat.html to the Nayra-MD folder, then run: bash start.sh
set -e
cd "$(dirname "$0")"
[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ] && . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
if command -v nvm >/dev/null; then nvm install 24; fi
node -e 'process.exit(process.versions.node.split(".")[0] >= 24 ? 0 : 1)' || { echo "Node 24 or newer is needed."; exit 1; }
for f in webchat.js webchat.html; do
  if [ -f "$f" ]; then mv "$f" src/; fi
done
if [ ! -d node_modules ]; then
  npm ci --ignore-scripts
  npm rebuild ffmpeg-static --ignore-scripts=false
fi
if [ ! -f .env ]; then npm run setup; fi
exec node src/webchat.js
