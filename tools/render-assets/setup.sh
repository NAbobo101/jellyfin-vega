#!/bin/bash
# Regenera os PNGs do app (icone do launcher, logotipo, icones, degrades) a partir
# de SVG. O renderizador (@resvg/resvg-js) e instalado em /tmp/render, FORA do
# projeto, para nao virar dependencia do app.
#
# Uso: tools/render-assets/setup.sh
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

mkdir -p /tmp/render
cp "$HERE/render.js" "$HERE/wordmark.path" /tmp/render/
cd /tmp/render
[ -d node_modules/@resvg ] || npm install --silent --no-audit --no-fund @resvg/resvg-js@2.6.2
node render.js "$ROOT"
