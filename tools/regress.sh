#!/bin/bash
# Regressao de navegacao, dirigida por software.
#
# `inputd-cli` injeta eventos do controle no aparelho, e o app reporta para o
# coletor HTTP. Junto, isso permite verificar a navegacao sem ninguem na frente
# da TV. Uso: ./regress.sh
#
# Sai com codigo != 0 se qualquer expectativa falhar.

set -u
source ~/vega/env

APP=com.jmiguel.jellyfin.main
PKG=com.jmiguel.jellyfin
LOG=/tmp/collector.log
FAILS=0

press() {
  timeout 40 vega device run-cmd --command "inputd-cli button_press $1" >/dev/null 2>&1
  sleep "${2:-1.4}"
}

# Le o log sem os bytes nulos que o stream do device injeta.
readlog() { grep -a -v "HTTP " "$LOG" 2>/dev/null | tr -d '\0'; }

expect() { # expect <descricao> <padrao>
  if readlog | grep -qa "$2"; then
    echo "  ok   $1"
  else
    echo "  FALHA $1  (esperava /$2/)"
    FAILS=$((FAILS + 1))
  fi
}

echo "== garantindo coletor e port forwarding =="
pgrep -f collector.js >/dev/null || (nohup node ~/work/tools/collector.js >/tmp/collector.out 2>&1 & sleep 2)
timeout 90 vega device start-port-forwarding --port 8099 --forward false >/dev/null 2>&1

echo "== reiniciando o app =="
timeout 60 vega device terminate-app --appName "$APP" >/dev/null 2>&1
sleep 2
: > "$LOG"
timeout 100 vega device launch-app --appName "$APP" >/dev/null 2>&1
sleep 11

expect "app iniciou" "app iniciou"
expect "sessao restaurada" "sessao valida"

echo "== Home -> Biblioteca =="
for _ in 1 2 3 4; do press KEY_DOWN; done
press KEY_ENTER 4
expect "navegou para a biblioteca" "Home -> Library"
expect "biblioteca carregou itens" "itens carregados"

echo "== Biblioteca -> Detalhes =="
press KEY_ENTER 4
expect "abriu a tela de detalhes" "tela Details"
expect "detalhes carregaram" "Details carregado"

echo "== Voltar 2x =="
press KEY_BACK 3
press KEY_BACK 3

echo "== app sobreviveu aos backs? =="
if timeout 40 vega device is-app-running --appName "$APP" 2>&1 | grep -qa "is running"; then
  echo "  ok   app continua rodando"
else
  echo "  FALHA app fechou ao voltar"
  FAILS=$((FAILS + 1))
fi

echo "== nenhum erro fatal de JS? =="
if readlog | grep -qa "GLOBAL FATAL"; then
  echo "  FALHA houve erro fatal de JS"
  readlog | grep -a "GLOBAL" | head -3
  FAILS=$((FAILS + 1))
else
  echo "  ok   sem erro fatal de JS"
fi

echo
if [ "$FAILS" -eq 0 ]; then
  echo "REGRESSAO OK"
else
  echo "REGRESSAO COM $FAILS FALHA(S)"
fi
exit "$FAILS"
