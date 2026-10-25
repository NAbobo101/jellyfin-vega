#!/bin/bash
# Captura a tela da TV e imprime o caminho do PNG no conteiner.
#
# Dois detalhes que custaram tempo (descobertos no projeto MyCloudGaming):
#  - a captura TEM de ir para /data: /tmp no aparelho e um tmpfs onde a alocacao
#    do buffer de 1920x1080x4 falha ("creating a buffer file ... Permission denied");
#  - `vega device copy-from` nao le /data, entao o aparelho empurra o arquivo por
#    curl, pelo tunel do coletor (tools/collector.js, rota POST /shot).
#
# Precisa do coletor de pe e de `vega device start-port-forwarding -p 8099 -f false`.
# Uso: tools/shot.sh [nome]
# Para trazer ao Windows: docker cp ubuntu-dev:<caminho impresso> <destino>

set -u
source ~/vega/env

NAME="${1:-tela}"
BEFORE=$(ls -t /tmp/jf-shots/*.png 2>/dev/null | head -1)

timeout 60 vega device run-cmd --command \
  "gwsi-tool-screenshooter /data/jf.png >/dev/null 2>&1; curl -s -X POST --data-binary @/data/jf.png http://127.0.0.1:8099/shot?n=${NAME}; rm -f /data/jf.png" \
  >/dev/null 2>&1

AFTER=$(ls -t /tmp/jf-shots/*.png 2>/dev/null | head -1)
if [ -z "$AFTER" ] || [ "$AFTER" = "$BEFORE" ]; then
  echo "nenhuma captura nova chegou ao coletor (coletor e port forwarding de pe?)" >&2
  exit 1
fi
echo "$AFTER"
