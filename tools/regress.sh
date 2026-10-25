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

# Fecha um passo: guarda o log ate aqui em FULL e zera o atual, para o proximo
# passo conferir so o que ele mesmo produziu.
FULL=/tmp/regress-full.log
: > "$FULL"
step() { readlog >> "$FULL"; : > "$LOG"; }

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

echo "== Home -> linha Bibliotecas =="
# A linha "Bibliotecas" nao tem posicao fixa: "Continuar assistindo" e
# "Proximos episodios" so aparecem se tiverem itens. Desce ate a Home avisar no
# log que encaixou a linha das bibliotecas (home: encaixa linha views).
for _ in 1 2 3 4 5; do
  readlog | grep -qa "encaixa linha views" && break
  press KEY_DOWN
done
expect "foco chegou na linha Bibliotecas" "encaixa linha views"

echo "== Bibliotecas -> Biblioteca com itens =="
# Cada passo confere SO o log que ele mesmo gerou. Antes, um "ok" podia vir de
# uma linha antiga: a regressao chegou a passar abrindo um filme por acidente.
step
press KEY_ENTER 4
# Biblioteca vazia (no servidor de teste, "Colecoes" nao tem nenhuma): volta,
# confere que o foco VOLTOU para a linha das bibliotecas, e tenta a proxima.
for _ in 1 2 3; do
  readlog | grep -qa ": 0 itens carregados" || break
  step
  press KEY_BACK 3
  if readlog | grep -qa "encaixa linha resume\|encaixa linha nextUp"; then
    echo "  FALHA foco saiu da linha Bibliotecas ao voltar"
    FAILS=$((FAILS + 1))
  else
    echo "  ok   foco ficou na linha Bibliotecas ao voltar"
  fi
  step
  press KEY_RIGHT
  press KEY_ENTER 4
done
expect "navegou para a biblioteca" "Home -> Library"
expect "biblioteca carregou itens" "[1-9][0-9]* itens carregados"

echo "== Biblioteca -> Detalhes =="
step
press KEY_ENTER 4
expect "abriu a tela de detalhes" "tela Details"
expect "detalhes carregaram" "Details carregado"
if readlog | grep -qa "playback:"; then
  echo "  FALHA a reproducao comecou sem ser pedida"
  FAILS=$((FAILS + 1))
fi

echo "== Voltar 2x =="
step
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
step
if grep -qa "GLOBAL FATAL" "$FULL"; then
  echo "  FALHA houve erro fatal de JS"
  grep -a "GLOBAL" "$FULL" | head -3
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
