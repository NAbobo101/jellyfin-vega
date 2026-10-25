#!/bin/bash
# Diagnostico do travamento na grade: abre Filmes, desce 40 linhas, sobe 45 e mostra
# a linha do tempo (linha da grade, pagina, pico de atraso de JS).
HERE="$(cd "$(dirname "$0")" && pwd)"
REPORT=${REPORT:-/tmp/e2e-diag.txt}
: > "$REPORT"
source "$HERE/lib.sh"

restart_app
wait_for "Home pronta" 40
home_row views || { echo "linha Bibliotecas nao encontrada"; exit 1; }
keys KEY_LEFT 8 1
key KEY_RIGHT 1; key KEY_RIGHT 1; enter 4
wait_for "Library pagina 0 em" 15 || { echo "nao abriu Filmes"; exit 1; }
sleep 2
mark
echo "== desce ${DOWN:-40}"
keys KEY_DOWN "${DOWN:-40}" 3
echo "== sobe ${UP:-45}"
keys KEY_UP "${UP:-45}" 4
seq=$(since_mark | grep -a 'grade linha' | awk '{print $NF}' | tr '\n' ' ')
echo "== linhas focadas: $seq"
echo "$seq" | awk '{s=0; for (i=2;i<=NF;i++){d=$i-$(i-1); if (d<0) d=-d; if (d>1) s++} print "== saltos (|delta| > 1): " s}'
since_mark | grep -aE 'jank: pico|nao ligou' | sed 's/^/  /'
