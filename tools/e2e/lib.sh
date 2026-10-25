#!/bin/bash
# Biblioteca da bateria de testes praticos do app na TV (tools/e2e).
#
# Dirige o controle pelo inputd-cli, le o que o app reporta ao coleto
# (/tmp/collector.log, via port forwarding 8099) e anota ok/FALHA, tempos e
# memoria num relatorio. Cada cenario confere SO o log que ele mesmo produziu
# (marca de linha no inicio do passo): um "ok" nunca vem de linha antiga.
#
# Enquanto roda, /tmp/e2e.lock pausa o keep-alive da TV (um toque solto no
# meio de um passo quebraria a expectativa dele).

set -u
source ~/vega/env

APP=com.jmiguel.jellyfin.main
LOG=/tmp/collector.log
REPORT=${REPORT:-/tmp/e2e-report.txt}
FAILS=0
CHECKS=0
STEP_MARK=0
STEP_T0=$(date +%s%N)

touch /tmp/e2e.lock
trap 'rm -f /tmp/e2e.lock' EXIT

# --- log -------------------------------------------------------------------------
log_lines() { tr -d '\000' < "$LOG" | grep -a -v 'HTTP '; }
mark() { STEP_MARK=$(log_lines | wc -l); STEP_T0=$(date +%s%N); }
since_mark() { log_lines | tail -n +$((STEP_MARK + 1)); }
report() { echo "$*" | tee -a "$REPORT"; }
elapsed_ms() { echo $(( ($(date +%s%N) - STEP_T0) / 1000000 )); }

# --- controle ----------------------------------------------------------------------
key() { timeout 60 vega device run-cmd --command "inputd-cli button_press $1" >/dev/null 2>&1; sleep "${2:-1.2}"; }
# N toques em laco NO APARELHO: ~0,3 s entre toques, como alguem apertando rapido.
keys() {
  timeout 300 vega device run-cmd --command \
    "i=0; while [ \$i -lt $2 ]; do inputd-cli button_press $1; i=\$((i+1)); done" >/dev/null 2>&1
  sleep "${3:-1.5}"
}
# Segurar: o aparelho repete a tecla sozinho enquanto ela esta apertada.
hold() { timeout 120 vega device run-cmd --command "inputd-cli button_press $1 --holdDuration $2" >/dev/null 2>&1; sleep "${3:-1.5}"; }
type_text() { timeout 60 vega device run-cmd --command "inputd-cli send_text $1" >/dev/null 2>&1; sleep "${2:-2}"; }
shot() { ~/work/tools/shot.sh "e2e-$1" >/dev/null 2>&1; }

restart_app() {
  timeout 60 vega device terminate-app --appName "$APP" >/dev/null 2>&1
  sleep 2
  mark
  timeout 100 vega device launch-app --appName "$APP" >/dev/null 2>&1
}

# --- expectativas -------------------------------------------------------------------
# Espera ate o padrao aparecer no log do passo (ou o tempo acabar).
wait_for() {
  local pat="$1" limit="${2:-20}" i=0
  while [ "$i" -lt $((limit * 2)) ]; do
    since_mark | grep -qaE "$pat" && return 0
    sleep 0.5
    i=$((i + 1))
  done
  return 1
}
expect() { # expect "descricao" "regex" [segundos]
  CHECKS=$((CHECKS + 1))
  if wait_for "$2" "${3:-15}"; then
    report "  ok    $1"
  else
    report "  FALHA $1  (esperava /$2/)"
    FAILS=$((FAILS + 1))
  fi
}
expect_not() { # expect_not "descricao" "regex" - olha o passo inteiro, sem espera
  CHECKS=$((CHECKS + 1))
  local hit
  hit=$(since_mark | grep -aE "$2" | head -1 | cut -c1-140)
  if [ -n "$hit" ]; then
    report "  FALHA $1  (apareceu: $hit)"
    FAILS=$((FAILS + 1))
  else
    report "  ok    $1"
  fi
}
expect_count() { # expect_count "descricao" "regex" min max
  CHECKS=$((CHECKS + 1))
  local n
  n=$(since_mark | grep -acE "$2")
  if [ "$n" -ge "$3" ] && [ "$n" -le "$4" ]; then
    report "  ok    $1 ($n)"
  else
    report "  FALHA $1  (contou $n, esperava $3..$4)"
    FAILS=$((FAILS + 1))
  fi
}
note() { report "  ..    $*"; }
scenario() { report ""; report "== $1  ($(date -u +%T) UTC)"; mark; }

# --- navegacao segura ---------------------------------------------------------------
# Cabecalho da Home, da esquerda para a direita: Buscar, Configuracoes, Sair.
header_index() { case "$1" in Buscar) echo 0 ;; Configuracoes) echo 1 ;; Sair) echo 2 ;; *) echo -1 ;; esac; }
focused_header() { since_mark | grep -ao 'foco no cabecalho [A-Za-z]*' | tail -1 | awk '{print $4}'; }

# Sobe ate o cabecalho e anda ate o botao pedido, lendo no log QUAL esta focado.
# Nunca aperta OK aqui: quem chama so aperta depois do retorno 0. "Sair" desloga.
header_to() {
  local alvo="$1" n=0 foco=""
  mark
  while [ "$n" -lt 8 ] && [ -z "$foco" ]; do
    key KEY_UP 1.3
    foco=$(focused_header)
    n=$((n + 1))
  done
  [ -z "$foco" ] && return 1
  n=0
  while [ "$foco" != "$alvo" ] && [ "$n" -lt 4 ]; do
    if [ "$(header_index "$foco")" -gt "$(header_index "$alvo")" ]; then key KEY_LEFT 1.2; else key KEY_RIGHT 1.2; fi
    foco=$(focused_header)
    n=$((n + 1))
  done
  [ "$foco" = "$alvo" ]
}

# Desce na Home ate o log dizer que a linha pedida encaixou (resume, nextUp, views...).
home_row() {
  local linha="$1" n=0
  mark
  while [ "$n" -lt 8 ]; do
    since_mark | grep -qa "encaixa linha $linha" && return 0
    key KEY_DOWN 1.5
    n=$((n + 1))
  done
  since_mark | grep -qa "encaixa linha $linha"
}

# --- memoria -------------------------------------------------------------------------
# Lista "tag heap" das linhas "mem ..." do passo.
mem_lines() { since_mark | grep -a 'mem ' | sed -E 's/^.*mem (.*): heap=([0-9.]+)MB vivo=([0-9.]+)MB.*/\1 heap=\2 vivo=\3/'; }
