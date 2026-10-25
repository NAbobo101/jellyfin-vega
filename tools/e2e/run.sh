#!/bin/bash
# Bateria de testes praticos do Jellyfin Vega na TV: simula o uso de todas as funcoes
# pelo controle e mede o que da para medir de fora (tempos, heap, erros, pedidos).
#
# Uso:  tools/e2e/run.sh [cenario...]     (sem argumento: todos, exceto player)
#       PLAYER=1 tools/e2e/run.sh player  (so depois de conferir /Sessions livre!)
#
# Regras do servidor do Joao que a bateria respeita:
#  - play SO em "A Noite dos Mortos-Vivos" (TEST_ITEM em lib.sh). Todo OK passa po
#    enter(), que RECUSA o OK em Detalhes de qualquer outro item;
#  - nada de login; o botao "Sair" nunca recebe OK (header_to le o foco no log);
#  - as Configuracoes do Joao voltam como estavam (cada ajuste e desfeito) e
#    "Restaurar padrao" nunca e alcancado.
#  - nenhum OK "as cegas": barra da biblioteca e menus sao navegados lendo o foco.

HERE="$(cd "$(dirname "$0")" && pwd)"
REPORT=${REPORT:-/tmp/e2e-report.txt}
: > "$REPORT"
source "$HERE/lib.sh"

report "Bateria Jellyfin Vega - $(date -u '+%F %T') UTC - $(cd ~/work && git log --oneline -1)"

open_filmes() {
  restart_app
  wait_for "Home pronta" 40
  home_row views || { fail "linha Bibliotecas nao encontrada"; return 1; }
  keys KEY_LEFT 8 1
  mark
  # Bibliotecas: Colecoes, Esportes, Filmes, ...
  key KEY_RIGHT 1; key KEY_RIGHT 1; enter 4
  wait_for "Home -> Library: Filmes" 10 || { fail "nao abriu Filmes"; return 1; }
  wait_for "Library pagina 0 em" 15
}

# --------------------------------------------------------------------------------------
s_boot() {
  scenario "Boot e sessao"
  restart_app
  expect "app iniciou" "app iniciou" 30
  expect "sessao restaurada" "sessao valida" 30
  expect "capacidades enviadas ao servidor" "capacidades enviadas" 30
  expect "Home pronta" "Home pronta em" 40
  note "$(since_mark | grep -ao 'Home pronta em [0-9]* ms' | tail -1)"
  note "$(mem_lines | tail -1)"
  expect_not "sem erro de JS" "GLOBAL (FATAL|ERRO)"
}

s_home() {
  scenario "Home: percorrer todas as linhas"
  for _ in 1 2 3 4 5 6; do
    keys KEY_RIGHT 14 1.2
    keys KEY_LEFT 14 1.2
    key KEY_DOWN 1.8
  done
  expect_count "linhas encaixadas no topo ao descer" "home: encaixa linha" 3 8
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  expect_not "foco nunca se perdeu" "nao restaurou|falha ao medir"
  note "tempo do passo: $(elapsed_ms) ms"
  keys KEY_UP 8 1.5
}

s_library() {
  scenario "Biblioteca Filmes: abrir e varrer a grade"
  open_filmes || return
  note "$(since_mark | grep -ao 'Library pagina 0 em [0-9]* ms' | head -1)"
  mark
  keys KEY_DOWN 40 3
  expect_count "paginas carregadas ao descer 40 linhas" "Library pagina [0-9]+ em" 5 12
  note "tempo para descer 40 linhas: $(elapsed_ms) ms"
  note "$(since_mark | grep -ao 'Library pagina [0-9]* em [0-9]* ms' | awk '{s+=$5; n++} END {if (n) printf "media por pagina: %d ms em %d paginas", s/n, n}')"
  note "heap: $(mem_lines | head -1) -> $(mem_lines | tail -1)"
  expect_not "nenhum erro de JS na varredura" "GLOBAL (FATAL|ERRO)"
  expect_not "nenhuma tela aberta sem querer" "tela Details|playback:"
  keys KEY_UP 45 2

  scenario "Biblioteca: ordenar, mostrar, genero, buscar, limpar (lendo o foco)"
  if lib_bar_to Ordem && enter 1.5 && menu_pick "Ordenar" "Adicionados recentemente"; then
    expect "ordenou por Recentes" "ordem=added" 10
    expect "foco voltou ao botao Ordem" "library: foco Ordem" 5
  else fail "nao chegou ao menu Ordenar"; fi
  if lib_bar_to Mostrar && enter 1.5 && menu_pick "Mostrar" "Não assistidos"; then
    expect "mostrar Nao assistidos" "mostrar=unplayed" 10
  else fail "nao chegou ao menu Mostrar"; fi
  if lib_bar_to Genero && enter 2 && menu_pick "Gênero" "Animação"; then
    expect "genero Animacao" "genero=Animação" 10
  else fail "nao chegou ao menu Genero"; fi
  if lib_bar_to Buscar && enter 3; then
    expect "campo de busca focado" "library: foco campo de busca" 5
    type_text "o" 3
    key KEY_BACK 2.5
    expect "busca na categoria" "busca='o'" 10
  else fail "nao chegou ao Buscar"; fi
  shot lib-filtros
  if lib_bar_to Limpar && enter 3; then
    expect "Limpar volta ao padrao" "ordem=name mostrar=all genero=todos busca=''" 10
  else fail "nao chegou ao Limpar"; fi
  expect_not "nenhum erro de JS nos filtros" "GLOBAL (FATAL|ERRO)"
  expect_not "foco sempre devolvido" "nao devolveu o foco"
  expect_not "nenhuma tela aberta sem querer" "tela Details|playback:"
}

s_details_stress() {
  local n="${STRESS_N:-15}"
  scenario "Estresse: abrir e fechar Detalhes ${n}x a partir da grade"
  open_filmes || return
  mark
  for i in $(seq "$n"); do
    enter 2.5
    key KEY_BACK 1.8
    [ $((i % 5)) -eq 0 ] && key KEY_RIGHT 1
  done
  expect_count "Detalhes abertos" "tela Details" "$n" "$n"
  expect_count "Detalhes carregados" "Details carregado" "$n" "$n"
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  expect_not "nada tocou" "playback:"
  # vivo = bytes alocados no heap, inclusive lixo ainda nao coletado: o que diz se
  # ha vazamento e o vivo LOGO DEPOIS de cada coleta (gcs subiu).
  note "vivo/gcs em cada abertura: $(mem_lines | grep '^Details' | sed -E 's/.*vivo=([0-9.]+) gcs=([0-9]+)/\1@\2/' | tr '\n' ' ')"
  note "vivo logo apos coleta: $(mem_lines | grep '^Details' | awk '{split($3,v,"="); split($4,g,"="); if (g[2] != last) {printf "%s ", v[2]; last = g[2]}}')"
  note "tempo medio por ida e volta: $(( $(elapsed_ms) / n )) ms"
}

s_search() {
  scenario "Busca global"
  restart_app
  wait_for "Home pronta" 40
  if ! header_to Buscar; then fail "nao achou o botao Buscar no cabecalho"; return; fi
  enter 3
  expect "abriu a busca" "tela Search" 10
  type_text "noite" 4
  key KEY_BACK 2.5
  expect "resultados" "Busca 'noite': [0-9]+ resultados" 15
  note "$(since_mark | grep -ao "Busca 'noite': [0-9]* resultados em [0-9]* ms" | tail -1)"
  expect_count "um pedido so para a palavra inteira" "Busca 'noite'" 1 1
  key KEY_DOWN 2
  enter 4
  expect "resultado abre Detalhes" "Search -> Details" 10
  expect "Detalhes carregaram" "Details carregado" 15
  expect_not "nada tocou" "playback:"
  key KEY_BACK 2; key KEY_BACK 2
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
}

s_ondemand() {
  scenario "Busca fora da biblioteca: secao, detalhes de filme e de serie, Voltar (nada e pedido)"
  restart_app
  wait_for "Home pronta" 40
  if ! header_to Buscar; then fail "nao achou o botao Buscar no cabecalho"; return; fi
  enter 3
  expect "abriu a busca" "tela Search" 10
  type_text "tropa" 4
  key KEY_BACK 2.5
  expect "secao sob demanda" "Busca sob demanda: [0-9]+ cartoes" 30
  local linhas sd n
  linhas=$(since_mark | grep -a 'Busca linhas:' | tail -1)
  sd=$(since_mark | grep -a 'Busca sob demanda:' | tail -1)
  note "${linhas#*Busca }"
  note "${sd#*Busca }"
  note "$(since_mark | grep -ao "sobdemanda: buscar 'tropa' [0-9]* cartoes em [0-9]* ms" | tail -1)"
  shot sobdemanda-busca
  # Uma descida por linha da biblioteca e mais uma para a secao.
  n=$(echo "$linhas" | grep -o '=[0-9]*' | wc -l)
  mark
  for _ in $(seq 0 "$n"); do key KEY_DOWN 1.5; done
  expect "foco no 1o cartao da secao" "busca: foco sob demanda 0 " 5
  enter 4
  expect "abriu detalhes sob demanda" "tela OnDemand: imdb=tt[0-9]+" 10
  expect "detalhes carregaram" "OnDemand carregado" 20
  sleep 2
  shot sobdemanda-detalhes
  expect_not "nada foi pedido" "sobdemanda: pedir"
  expect_not "nada tocou" "playback:"
  mark
  key KEY_BACK 2
  expect "Voltar fecha os detalhes" "foco: busca restaurando|busca: foco sob demanda" 6
  if echo "$sd" | grep -q 'series=[1-9]'; then
    local achou=0
    for _ in $(seq 1 24); do
      mark
      key KEY_RIGHT 1.3
      if since_mark | grep -aq 'busca: foco sob demanda [0-9]* serie'; then achou=1; break; fi
    done
    if [ "$achou" = 1 ]; then
      mark
      enter 4
      expect "abriu serie sob demanda" "tela OnDemand: imdb=tt[0-9]+ tipo=serie" 10
      expect "temporadas e episodios" "OnDemand carregado: .* temporadas=[0-9]+ episodios=[0-9]+" 20
      sleep 2
      shot sobdemanda-serie
      expect_not "nada foi pedido" "sobdemanda: pedir"
      key KEY_BACK 2
    else
      fail "nao achou o cartao da serie"
    fi
  fi
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  key KEY_BACK 2
}

s_series() {
  scenario "Detalhes de serie: temporadas e episodios"
  restart_app
  wait_for "Home pronta" 40
  if ! header_to Buscar; then fail "nao achou o botao Buscar"; return; fi
  enter 3
  type_text "terra" 4
  key KEY_BACK 2.5
  wait_for "Busca linhas:" 15
  # Linhas na ordem Filmes, Series, Episodios - so as que tem resultado.
  local linhas
  linhas=$(since_mark | grep -a 'Busca linhas:' | tail -1)
  note "${linhas#*Busca }"
  if ! echo "$linhas" | grep -q 'Series='; then fail "nenhuma serie com 'terra'"; key KEY_BACK 2; return; fi
  key KEY_DOWN 2
  echo "$linhas" | grep -q 'Filmes=' && key KEY_DOWN 2
  enter 4
  expect "abriu uma serie" "Details carregado: .* tipo=Series" 15
  sleep 3
  # Toda serie aberta pede ao servidor sob demanda o que falta - UMA vez por abertura.
  expect_count "completar chamado uma vez" "completar: (422|202|HTTP)" 1 1
  note "$(since_mark | grep -ao 'completar: [^,]*' | head -1)"
  keys KEY_DOWN 2 2
  keys KEY_RIGHT 10 2
  shot serie-episodios
  expect_not "episodios sem falha de medida" "falha ao medir os episodios"
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  expect_not "nada tocou" "playback:"
  key KEY_BACK 2; key KEY_BACK 2; key KEY_BACK 2
}

s_settings() {
  scenario "Configuracoes: cada opcao ida e volta, tela cheia, voltar"
  restart_app
  wait_for "Home pronta" 40
  if ! header_to Configuracoes; then fail "nao achou Configuracoes"; return; fi
  enter 3
  expect "abriu Configuracoes" "tela Settings" 10
  # Cada opcao ida e volta, sem mudar a escolha do Joao: -> e, se mudou, <-. Se a
  # opcao ja estava no limite (-> nao mudou nada), <- e depois ->.
  for _ in 1 2 3 4 5 6; do
    local antes
    antes=$(since_mark | grep -ac 'config: legenda')
    key KEY_RIGHT 1
    if [ "$(since_mark | grep -ac 'config: legenda')" -gt "$antes" ]; then
      key KEY_LEFT 1
    else
      key KEY_LEFT 1; key KEY_RIGHT 1
    fi
    key KEY_DOWN 1
  done
  expect_count "ajustes registrados (e desfeitos)" "config: legenda" 12 12
  # Depois das 6 opcoes o foco esta em "Ver em tela cheia". NUNCA descer mais um:
  # a linha seguinte e "Restaurar padrao", que apagaria as escolhas do Joao.
  enter 2
  expect "abriu a tela cheia" "previa em tela cheia" 10
  expect_not "nada foi restaurado ao padrao" "restaurada ao padrao"
  mark
  key KEY_BACK 2
  expect_not "Voltar na tela cheia NAO sai de Configuracoes" "foco: home restaurando"
  key KEY_BACK 2
  expect "segundo Voltar volta a Home" "foco: home restaurando" 10
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
}

s_player() {
  scenario "Player (A Noite dos Mortos-Vivos): retomar, seek, legendas, pausa, sair"
  if [ "${PLAYER:-0}" != "1" ]; then note "pulado: rode com PLAYER=1 depois de conferir /Sessions"; return; fi
  restart_app
  wait_for "Home pronta" 40
  if ! header_to Buscar; then fail "nao achou Buscar"; return; fi
  enter 3
  type_text "mortos" 4
  key KEY_BACK 2.5
  wait_for "Busca 'mortos'" 15
  key KEY_DOWN 2
  local achou=0
  for _ in 1 2 3 4 5 6; do
    mark
    enter 4
    if wait_for "tela Details: id=$TEST_ITEM" 6; then achou=1; break; fi
    key KEY_BACK 2; key KEY_RIGHT 1.2
  done
  if [ "$achou" != "1" ]; then fail "item de teste nao encontrado - nada foi tocado"; key KEY_BACK 2; return; fi
  wait_for "Details carregado" 10
  mark
  enter 3
  expect "primeiro quadro" "primeiro quadro apos" 90
  note "$(since_mark | grep -ao 'primeiro quadro apos [0-9]* s' | tail -1) · $(since_mark | grep -ao 'PlaybackInfo respondeu em [0-9]* ms' | tail -1)"
  sleep 4
  mark
  hold KEY_REWIND 5000 4
  expect_count "segurar voltar 5 s -> um seek" "seek para" 1 1
  keys KEY_FASTFORWARD 12 4
  expect_count "12x avancar -> mais um seek" "seek para" 2 2
  expect_not "nenhum segmento pedido de novo" "DE NOVO"
  key KEY_UP 2          # menu de legendas
  shot player-legendas
  key KEY_BACK 2        # fecha o menu
  enter 2               # pausa
  enter 2               # continua
  expect_not "nenhum erro fatal do player" "fatal=true|GLOBAL (FATAL|ERRO)"
  mark
  key KEY_BACK 4
  expect "saiu do player" "mem Player saida" 10
  note "$(mem_lines | tail -1)"
}

s_final() {
  scenario "Resumo"
  STEP_MARK=0
  note "erros de JS no log inteiro: $(log_lines | grep -acE 'GLOBAL (FATAL|ERRO)')"
  note "respostas 401: $(log_lines | grep -acE 'HTTP 401|sessao expirada')"
  note "teclas nao tratadas: $(log_lines | grep -ac 'tecla nao tratada')"
  note "erros de hls: $(log_lines | grep -ac 'hls: ERRO') (fatais: $(log_lines | grep -ac 'fatal=true'))"
  note "pedidos sob demanda (POST pedir): $(log_lines | grep -ac 'sobdemanda: pedir')"
  note "PlaybackInfo pedidos: $(log_lines | grep -ac 'PlaybackInfo respondeu') (itens: $(log_lines | grep -aoE 'tela Details: id=[0-9a-f]+' | sort -u | wc -l) Detalhes distintos abertos)"
  report ""
  report "RESULTADO: $((CHECKS - FAILS))/$CHECKS ok, $FAILS falha(s)"
}

if [ "$#" -eq 0 ]; then set -- boot home library details_stress search ondemand series settings player; fi
for s in "$@"; do "s_$s"; done
s_final
exit "$FAILS"
