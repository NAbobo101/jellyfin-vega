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
SCEN_MARK=0
since_scenario() { log_lines | tail -n +$((SCEN_MARK + 1)); }
# Atraso da thread de JS durante o cenario inteiro (monitor do app, so no desenvolvimento).
note_jank() {
  local n pio
  n=$(since_scenario | grep -ac 'jank:')
  pior=$(since_scenario | grep -aoE 'travou [0-9]+ ms' | awk '{print $2}' | sort -n | tail -1)
  note "atraso de JS: $n janela(s) de 10 s acima de 150 ms${pior:+, pior $pior ms}"
}
scenario() {
  [ "$SCEN_MARK" -gt 0 ] && note_jank
  report ""
  report "== $1  ($(date -u +%T) UTC)"
  mark
  SCEN_MARK=$STEP_MARK
}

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

# --- OK protegido ----------------------------------------------------------------------
# O unico item que pode tocar: "A Noite dos Mortos-Vivos" (dominio publico). Os outros
# do catalogo baixam de tracker privado - um PlaybackInfo num deles ja dispara o
# download sob demanda no servidor (aconteceu na primeira rodada desta bateria, com
# um OK dado "as cegas" depois de o foco ir parar noutro lugar).
TEST_ITEM=55735f9ef2e0ecfdfe860a547458f66d
# Alem dele, so ARQUIVOS LOCAIS do servidor (nada do catalogo), usados pelo cenario
# "segments": Succession T4E2 (Intro e Outro), The Boys T1E1 (so Outro), Ruptura
# T2E3 (sem Outro: cartao 30 s antes do fim) e o filme Maquina de Guerra (Outro).
SUCC_T4E2=0930a8677f2ead56e3d348b967c2baf2
SUCC_T4E3=500e64755543129a35ae38403a4c4d1d
BOYS_T1E1=4d89e8e4ac442466541ed535fb8144ee
RUPT_T2E3=f56ef934fe6098b93a7face66c479791
MAQ_GUERRA=6bd9064d4d6ec99281291d3509a1f2fb
PLAY_OK="$TEST_ITEM $SUCC_T4E2 $BOYS_T1E1 $RUPT_T2E3 $MAQ_GUERRA"
play_ok() { case " $PLAY_OK " in *" $1 "*) return 0 ;; esac; return 1; }

# Onde o app esta agora: a ultima linha do log inteiro que marca uma tela.
current_screen() {
  log_lines | grep -aoE 'tela (Details: id=[0-9a-f]+|OnDemand: imdb=tt[0-9]+|Library|Search|Settings)|Home pronta|foco: (home|biblioteca|busca|detalhes|sobdemanda) restaurando|player: primeiro quadro|playback: PlaybackInfo|mem Player saida' | tail -1
}

# Todo OK da bateria passa por aqui. Em Detalhes o botao focado ao abrir e
# "Assistir"/"Continuar": em Detalhes de qualquer item que nao seja o de teste, o OK
# e RECUSADO, conta como falha e a bateria volta uma tela.
enter() {
  sleep 0.6   # o log da tela recem-aberta chega uns 100-500 ms depois da tecla
  local scr last_details
  scr=$(current_screen)
  case "$scr" in
    # Detalhes sob demanda: o unico botao e o pedido, que termina em play. Nunca.
    "tela OnDemand"*|"foco: sobdemanda restaurando")
      report "  BLOQUEADO OK em Detalhes sob demanda (${scr#tela OnDemand: }) - nada pedido, voltando"
      FAILS=$((FAILS + 1))
      key KEY_BACK 2
      return 1
      ;;
    "tela Details"*|"foco: detalhes restaurando")
      last_details=$(log_lines | grep -aoE 'tela Details: id=[0-9a-f]+' | tail -1)
      if ! play_ok "${last_details#tela Details: id=}"; then
        report "  BLOQUEADO OK em Detalhes de outro item (${last_details#tela Details: }) - nada tocado, voltando"
        FAILS=$((FAILS + 1))
        key KEY_BACK 2
        return 1
      fi
      ;;
  esac
  key KEY_ENTER "${1:-1.2}"
}

fail() { report "  FALHA $*"; FAILS=$((FAILS + 1)); CHECKS=$((CHECKS + 1)); }

# --- barra da biblioteca e menus (pelo foco no log) ------------------------------------
lib_focus() { since_mark | grep -aoE 'library: foco (Buscar|Ordem|Mostrar|Genero|Limpar|campo de busca)' | tail -1 | sed 's/library: foco //'; }
lib_index() { case "$1" in Buscar | "campo de busca") echo 0 ;; Ordem) echo 1 ;; Mostrar) echo 2 ;; Genero) echo 3 ;; Limpar) echo 4 ;; *) echo -1 ;; esac; }

# Leva o foco ate um botao da barra (Buscar, Ordem, Mostrar, Genero, Limpar).
lib_bar_to() {
  local alvo="$1" n=0 foco=""
  mark
  # Se o foco ja esta na barra, cima nao muda nada e nao gera log: entao tenta
  # tambem direita e esquerda (na barra, sempre geram "library: foco ...").
  while [ -z "$foco" ] && [ "$n" -lt 3 ]; do
    for k in KEY_UP KEY_RIGHT KEY_LEFT; do
      key "$k" 1.3
      foco=$(lib_focus)
      [ -n "$foco" ] && break
    done
    n=$((n + 1))
  done
  [ -z "$foco" ] && return 1
  n=0
  while [ "$foco" != "$alvo" ] && [ "$n" -lt 6 ]; do
    if [ "$(lib_index "$foco")" -gt "$(lib_index "$alvo")" ]; then key KEY_LEFT 1.2; else key KEY_RIGHT 1.2; fi
    foco=$(lib_focus)
    n=$((n + 1))
  done
  [ "$foco" = "$alvo" ]
}

# Num menu que acabou de abrir: espera ele abrir, desce ate a opcao e da OK.
menu_pick() { # menu_pick "Titulo do menu" "Rotulo da opcao"
  local titulo="$1" alvo="$2" n=0
  wait_for "menu: $titulo aberto" 12 || return 1
  menu_focus() { since_mark | grep -aoE 'menu: foco .*' | tail -1; }
  while [ "$(menu_focus)" != "menu: foco $alvo" ] && [ "$n" -lt 25 ]; do
    key KEY_DOWN 0.9
    n=$((n + 1))
  done
  [ "$(menu_focus)" = "menu: foco $alvo" ] || return 1
  enter 2.5
}

# --- memoria -------------------------------------------------------------------------
# Lista "tag heap" das linhas "mem ..." do passo.
mem_lines() { since_mark | grep -a 'mem ' | sed -E 's/^.*mem (.*): heap=([0-9.]+)MB vivo=([0-9.]+)MB gcs=([0-9]+).*/\1 heap=\2 vivo=\3 gcs=\4/'; }

# --- player: abrir um item pela busca e andar no tempo -----------------------------------
# Busca <termo>, desce ate a linha <Filmes|Series|Epis> e abre cartao por cartao ate os
# Detalhes do <id>. OK so no Buscar e nos cartoes da busca (que so abrem Detalhes);
# Detalhes errados voltam sem OK. Devolve 0 com os Detalhes do <id> na tela.
open_by_search() {
  local termo="$1" id="$2" tipo="$3" linhas desce n
  header_to Buscar || return 1
  enter 3
  # Sem a tela da busca, digitar e o Voltar seguinte fecham o app (medido na TV em 29/10:
  # o OK em Buscar se perdeu e o Voltar levou a TV para a tela inicial do Fire TV).
  wait_for "tela Search" 8 || return 1
  type_text "$termo" 4
  key KEY_BACK 2.5
  wait_for "Busca linhas:" 15 || return 1
  linhas=$(since_mark | grep -a 'Busca linhas:' | tail -1 | sed 's/.*Busca linhas: //')
  desce=$(echo "$linhas" | tr ' ' '\n' | grep -n "^$tipo" | cut -d: -f1)
  [ -n "$desce" ] || return 1
  keys KEY_DOWN "$desce" 2
  for n in 1 2 3 4 5 6 7 8; do
    mark
    enter 4
    if wait_for "tela Details: id=$id" 6; then wait_for "Details carregado" 10; return 0; fi
    key KEY_BACK 2; key KEY_RIGHT 1.2
  done
  return 1
}

# Leva o player para perto de <alvo> segundos: N toques de 10 s em laco no aparelho
# (~0,3 s entre eles, menos que os 700 ms do debounce: o app manda UM seek so).
#
# A posicao e a do item ATUAL: so conta o que veio depois da ultima "tela Player".
# Medido na TV em 29/10: lendo a ultima posicao do log inteiro, The Boys T1E1 recebeu
# 38 toques (ate 380 s) em vez de 355, porque a ultima era a do T4E2 (3177 s), e o
# Ruptura T2E3 foi parar em 2711 s pelo mesmo motivo. Espera ate 15 s pela primeira.
current_pos() {
  log_lines | awk '/tela Player: id=/ { p = "" }
    /player: pos=/ { if (match($0, /pos=[0-9]+/)) p = substr($0, RSTART + 4, RLENGTH - 4) }
    END { print p }'
}
seek_near() {
  local alvo=$1 pos n i=0
  pos=$(current_pos)
  while [ -z "$pos" ] && [ "$i" -lt 30 ]; do sleep 0.5; pos=$(current_pos); i=$((i + 1)); done
  n=$(( (alvo - ${pos:-0}) / 10 ))
  [ "$n" -gt 0 ] || return 0
  mark
  keys KEY_RIGHT "$n" 3
  wait_for "player: seek para" 15
  note "seek ate ~${alvo}s: $n toques -> $(since_mark | grep -ao 'seek para [0-9.]*s' | tr '\n' ' ')"
}

# Numero da primeira linha do cenario que casa com o padrao (vazio se nenhuma).
scen_line() { since_scenario | grep -naE "$1" | head -1 | cut -d: -f1; }
