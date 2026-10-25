#!/bin/bash
# Acha a Fire TV na LAN e conecta.
#
# O IP muda a cada reboot do aparelho (ja foi .9 -> .8 -> .5), e o `vega device`
# so fala com quem esta conectado. Varrer a porta 5555 e mais confiavel do que
# guardar o IP.
#
# Uso: ~/connect-tv.sh  (imprime o IP e retorna 0, ou retorna 1 se nao achar)

set -u
source ~/vega/env

SUBNET="${SUBNET:-192.168.15}"
VDA="$(vega which vda 2>/dev/null)"

# Ja conectado? Entao nao ha o que fazer.
if timeout 30 vega device list 2>/dev/null | grep -qa ":5555"; then
  timeout 30 vega device list 2>/dev/null | grep -a ":5555" | awk '{print $1}'
  exit 0
fi

echo "procurando a TV em ${SUBNET}.0/24 ..." >&2
FOUND=""
SCAN=$(mktemp)
for i in $(seq 2 254); do
  (timeout 1 bash -c "cat < /dev/null > /dev/tcp/${SUBNET}.${i}/5555" 2>/dev/null \
     && echo "${SUBNET}.${i}" >> "$SCAN") &
done
wait

while read -r ip; do
  [ -z "$ip" ] && continue
  # O Jellyfin tambem escuta em portas altas; confirmar que e mesmo o VDA.
  if timeout 30 "$VDA" connect "${ip}:5555" 2>&1 | grep -qa "connected to"; then
    FOUND="$ip"
    break
  fi
done < "$SCAN"
rm -f "$SCAN"

if [ -z "$FOUND" ]; then
  echo "TV nao encontrada - ligada? conectada no Wi-Fi?" >&2
  exit 1
fi

echo "conectado em ${FOUND}:5555" >&2
echo "$FOUND"
