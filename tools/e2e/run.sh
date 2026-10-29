#!/bin/bash
# Bateria de testes praticos do Jellyfin Vega na TV: simula o uso de todas as funcoes
# pelo controle e mede o que da para medir de fora (tempos, heap, erros, pedidos).
#
# Uso:  tools/e2e/run.sh [cenario...]     (sem argumento: todos, exceto player)
#       PLAYER=1 tools/e2e/run.sh player segments audio  (so depois de conferir /Sessions livre!)
#
# Regras do servidor do Joao que a bateria respeita:
#  - play SO em "A Noite dos Mortos-Vivos" (TEST_ITEM em lib.sh) e em ARQUIVOS LOCAIS
#    listados em PLAY_OK. Todo OK passa por enter(), que RECUSA o OK em Detalhes de
#    qualquer outro item;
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
  # Primeiro as 3 de "Pular trechos" (Introducao, Resumo, Previa), no topo da lista.
  for _ in 1 2 3; do
    local antes
    antes=$(since_mark | grep -ac 'config: pular')
    key KEY_RIGHT 1
    if [ "$(since_mark | grep -ac 'config: pular')" -gt "$antes" ]; then
      key KEY_LEFT 1
    else
      key KEY_LEFT 1; key KEY_RIGHT 1
    fi
    key KEY_DOWN 1
  done
  expect_count "pular trechos: ajustes registrados (e desfeitos)" "config: pular" 6 6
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
  # Catalogo: sem trechos, e filme nao tem proximo episodio. Nada aparece, nada quebra.
  expect "sem trechos no item do catalogo" "segmentos: nenhum" 10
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
  STEP_MARK=$SCEN_MARK
  expect_not "nenhum botao de pular nem cartao" "segmento: botao|proximo:"
  mark
  key KEY_BACK 4
  expect "saiu do player" "mem Player saida" 10
  note "$(mem_lines | tail -1)"
}

s_segments() {
  scenario "Pular introducao e proximo episodio (arquivos locais)"
  if [ "${PLAYER:-0}" != "1" ]; then note "pulado: rode com PLAYER=1 depois de conferir /Sessions"; return; fi
  local outro filme l1 l2 mb

  # (a) Succession T4E2: botao em ~2:44, OK -> ~4:12 com um seek, cartao em ~52:49,
  #     autoplay -> T4E3 (Stopped, assistido, e SO entao o PlaybackInfo de T4E3).
  restart_app
  wait_for "Home pronta" 40
  if ! open_by_search ensaio "$SUCC_T4E2" Epis; then fail "Succession T4E2 nao achado - nada tocado"; key KEY_BACK 2; return; fi
  mark
  enter 3
  expect "T4E2: primeiro quadro" "primeiro quadro apos" 90
  expect "T4E2: trechos do servidor" "segmentos: Intro 16[0-9]\.[0-9]-25[0-9]\.[0-9], Outro 31[0-9]{2}" 10
  expect "T4E2: proximo so com metadados" "proximo: S04E03 500e6475 \(so metadados\)" 10
  expect "T4E2: botao Pular introducao em ~2:44" "segmento: botao Intro em 16[3-9]\." 220
  # OK ja: o botao vive 8 s, e a captura de tela leva mais que isso para voltar.
  mark
  enter 4
  expect "T4E2: OK pula para ~4:12" "segmento: pulando Intro para 25[0-9]\.[0-9]s \(OK\)" 5
  expect_count "T4E2: um seek so" "player: seek para" 1 1
  expect "T4E2: segue tocando depois do pulo (OK nao pausou)" "player: pos=2[5-9][0-9]\.[0-9]s paused=false" 25
  expect_not "T4E2: nenhum segmento pedido de novo" "DE NOVO"
  # Voltar para antes da abertura rearma o botao - e e quando sai a captura.
  mark
  keys KEY_LEFT 12 1
  expect "T4E2: voltar antes da abertura rearma o botao" "segmento: botao Intro em 16[3-9]\." 60
  shot pular-introducao
  outro=$(since_scenario | grep -aoE 'Outro [0-9]+' | head -1 | awk '{print $2}')
  seek_near $(( ${outro:-3169} - 20 ))
  mark
  expect "T4E2: cartao do proximo no Outro (~52:49)" "proximo: cartao em 31[0-9]{2}\.[0-9]s \(Outro" 90
  shot proximo-episodio
  expect "T4E2: autoplay avancou sem tecla" "proximo: avancando \(autoplay\) -> 500e6475" 15
  expect "T4E2: Stopped do atual" "proximo: Stopped do atual enviado" 10
  expect "T4E2: marcado como assistido" "proximo: marcado como assistido" 10
  expect "T4E3: tela nova" "tela Player: id=$SUCC_T4E3 autoRun=1" 10
  expect "T4E3: PlaybackInfo novo" "pedindo PlaybackInfo \(item 500e6475\)" 10
  expect "T4E3: primeiro quadro" "primeiro quadro apos" 90
  l1=$(scen_line "pedindo PlaybackInfo \(item 500e6475\)")
  l2=$(scen_line "proximo: avancando")
  CHECKS=$((CHECKS + 1))
  if [ -n "$l1" ] && [ -n "$l2" ] && [ "$l1" -gt "$l2" ]; then
    report "  ok    nenhum PlaybackInfo do proximo antes da confirmacao (linha $l1 > $l2)"
  else
    report "  FALHA PlaybackInfo do proximo antes da confirmacao (linhas '$l1' e '$l2')"
    FAILS=$((FAILS + 1))
  fi
  key KEY_BACK 4
  expect "T4E3: saiu" "mem Player saida" 10

  # (b) The Boys T1E1: sem abertura (nenhum botao), cartao no Outro; Voltar fecha o
  #     cartao, os creditos seguem e o video acaba sem avancar.
  restart_app
  mb=$STEP_MARK
  wait_for "Home pronta" 40
  if ! open_by_search jogo "$BOYS_T1E1" Epis; then fail "The Boys T1E1 nao achado - nada tocado"; key KEY_BACK 2; return; fi
  mark
  enter 3
  expect "T1E1: primeiro quadro" "primeiro quadro apos" 90
  expect "T1E1: so Outro" "segmentos: Outro 35[0-9]{2}" 10
  outro=$(since_mark | grep -aoE 'segmentos: Outro [0-9]+' | head -1 | awk '{print $3}')
  seek_near $(( ${outro:-3577} - 20 ))
  mark
  expect "T1E1: cartao no Outro" "proximo: cartao em 35[0-9]{2}\.[0-9]s \(Outro" 90
  shot proximo-the-boys
  key KEY_BACK 2
  expect "T1E1: Voltar fecha o cartao" "proximo: cancelado \(Voltar\)" 5
  expect "T1E1: creditos ate o fim, e sai" "mem Player saida" 90
  STEP_MARK=$mb
  expect_not "T1E1: nenhum botao de abertura" "segmento: botao"
  expect_not "nenhum avanco sem confirmacao" "avancando \((autoplay|botao)\) -> 32bb7ea2"
  mark

  # (c) Ruptura T2E3: sem Outro -> cartao 30 s antes do fim; "Ver creditos" cancela.
  restart_app
  wait_for "Home pronta" 40
  if ! open_by_search viva "$RUPT_T2E3" Epis; then fail "Ruptura T2E3 nao achado - nada tocado"; key KEY_BACK 2; return; fi
  mark
  enter 3
  expect "T2E3: primeiro quadro" "primeiro quadro apos" 90
  filme=$(since_mark | grep -aoE 'filme=[0-9]+s' | head -1 | tr -dc 0-9)
  seek_near $(( ${filme:-3230} - 45 ))
  mark
  expect "T2E3: cartao 30 s antes do fim" "proximo: cartao em [0-9.]+s \(30 s do fim" 60
  shot proximo-30s
  key KEY_RIGHT 1.2
  enter 2
  expect "T2E3: Ver creditos cancela" "proximo: cancelado \(Ver creditos\)" 5
  expect "T2E3: creditos ate o fim, e sai" "mem Player saida" 60
  expect_not "T2E3: nao avancou" "proximo: avancando"

  # (d) Maquina de Guerra (filme): "Pular creditos" leva ao fim - Stopped, assistido, sai.
  restart_app
  wait_for "Home pronta" 40
  if ! open_by_search maquina "$MAQ_GUERRA" Filmes; then fail "Maquina de Guerra nao achado - nada tocado"; key KEY_BACK 2; return; fi
  mark
  enter 3
  expect "filme: primeiro quadro" "primeiro quadro apos" 90
  outro=$(since_mark | grep -aoE 'Outro [0-9]+' | head -1 | awk '{print $2}')
  [ -n "$outro" ] || { fail "filme sem Outro no log"; key KEY_BACK 4; return; }
  seek_near $(( outro - 12 ))
  mark
  expect "filme: botao Pular creditos" "segmento: botao Outro em" 60
  shot pular-creditos
  enter 3
  expect "filme: pula para o fim" "segmento: pulando creditos do filme" 5
  expect "filme: marcado como assistido" "segmento: filme marcado como assistido" 10
  expect "filme: saiu" "mem Player saida" 10
  STEP_MARK=$SCEN_MARK
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  expect_not "nenhum erro fatal do player" "fatal=true"
}

# --------------------------------------------------------------------------------------
# Novidades de 29/10 (comparacao com o web oficial): Esportes, favoritos, assistido e
# troca de audio. Locale C no conteiner: letra acentuada no regex vai como .{1,2}.

# Nos Detalhes ja abertos: direita ate o log dizer que o foco esta no botao pedido
# (Assistido ou Favorito). Devolve o estado lido: sim/nao.
details_to() { # details_to Assistido|Favorito
  local alvo="$1" n=0 estado=""
  while [ "$n" -lt 4 ]; do
    mark
    key KEY_RIGHT 1.5
    estado=$(since_mark | grep -aoE "details: foco $alvo \((sim|nao)\)" | tail -1 | sed -E 's/.*\((sim|nao)\)/\1/')
    [ -n "$estado" ] && { echo "$estado"; return 0; }
    n=$((n + 1))
  done
  return 1
}

# Le de novo o estado do botao focado (esquerda e direita de volta), antes de outro OK.
details_reread() { # details_reread Assistido|Favorito
  mark
  key KEY_LEFT 1.3
  key KEY_RIGHT 1.5
  since_mark | grep -aoE "details: foco $1 \((sim|nao)\)" | tail -1 | sed -E 's/.*\((sim|nao)\)/\1/'
}

s_novidades() {
  scenario "Novidades: Favoritos e Esportes na Home, grade de Esportes, Videos na busca, assistido e favorito"
  restart_app
  wait_for "Home pronta" 40
  if home_row favorites; then
    report "  ok    linha Favoritos na Home"; CHECKS=$((CHECKS + 1))
    shot novidades-favoritos
  else
    fail "linha Favoritos nao encontrada"
  fi

  # Bibliotecas: Colecoes, Esportes, Filmes, ... -> Esportes e a segunda.
  home_row views || { fail "linha Bibliotecas nao encontrada"; return; }
  keys KEY_LEFT 8 1
  mark
  key KEY_RIGHT 1
  enter 4
  expect "abriu Esportes" "Home -> Library: Esportes" 10
  expect "biblioteca homevideos" "tela Library: Esportes .* tipo=homevideos" 10
  # Sem contagem fixa: o acervo de Esportes muda (em 29/10 caiu de 14 para 9 durante os testes).
  expect "grade carregou os videos" "Library Esportes: [1-9][0-9]* itens carregados" 20
  note "$(since_mark | grep -aoE 'Library Esportes: [0-9]+ itens carregados' | tail -1)"
  sleep 2
  shot novidades-esportes
  expect_not "nenhuma tela aberta sem querer" "tela Details"
  key KEY_BACK 2.5

  # Busca: os jogos aparecem no grupo Videos.
  if ! header_to Buscar; then fail "nao achou Buscar"; return; fi
  enter 3
  type_text "ufc" 4
  key KEY_BACK 2.5
  expect "busca com o grupo Videos" "Busca linhas: .*V.{1,2}deos=[0-9]+" 15
  note "$(since_mark | grep -a 'Busca linhas:' | tail -1 | sed 's/.*Busca linhas: //')"
  shot novidades-busca-videos
  key KEY_BACK 2; key KEY_BACK 2

  # Favorito em Maquina de Guerra: liga e desliga, lendo o foco antes de cada OK.
  restart_app
  wait_for "Home pronta" 40
  local estado
  # "maquina": com "guerra" ele vem em 28o de 39 filmes e o open_by_search tenta 8.
  if open_by_search maquina "$MAQ_GUERRA" Filmes; then
    estado=$(details_to Assistido)
    if [ -n "$estado" ]; then
      report "  ok    foco no botao Assistido ($estado)"; CHECKS=$((CHECKS + 1))
      shot novidades-assistido-rotulo
    else
      fail "foco nao chegou ao botao Assistido"
    fi
    mark
    key KEY_RIGHT 1.5
    estado=$(since_mark | grep -aoE "details: foco Favorito \((sim|nao)\)" | tail -1 | sed -E 's/.*\((sim|nao)\)/\1/')
    if [ "$estado" = "nao" ]; then
      shot novidades-favorito-rotulo
      mark
      enter 2.5
      expect "favorito ligado" "userdata: $MAQ_GUERRA favorito=true" 10
      if [ "$(details_reread Favorito)" = "sim" ]; then
        mark
        enter 2.5
        expect "favorito desligado (volta ao original)" "userdata: $MAQ_GUERRA favorito=false" 10
      else
        fail "foco saiu do Favorito depois do OK - segundo OK nao dado (Maquina de Guerra ficou favorita)"
      fi
    else
      fail "Favorito de Maquina de Guerra nao estava desligado ('$estado') - nada mudado"
    fi
    key KEY_BACK 2; key KEY_BACK 2
  else
    fail "Maquina de Guerra nao achado"; key KEY_BACK 2
  fi

  # Assistido em Succession T4E2: termina DESMARCADO, que e o estado da tabela de
  # restauracao (o autoplay do cenario segments o marca).
  restart_app
  wait_for "Home pronta" 40
  if open_by_search ensaio "$SUCC_T4E2" Epis; then
    estado=$(details_to Assistido)
    local n=0
    while [ -n "$estado" ] && [ "$n" -lt 3 ]; do
      mark
      enter 2.5
      if [ "$estado" = "sim" ]; then
        expect "T4E2 desmarcado" "userdata: $SUCC_T4E2 assistido=false" 10
      else
        expect "T4E2 marcado" "userdata: $SUCC_T4E2 assistido=true" 10
      fi
      estado=$(details_reread Assistido)
      n=$((n + 1))
      # Uma ida e volta feita e o item ja desmarcado: para.
      [ "$n" -ge 2 ] && [ "$estado" = "nao" ] && break
    done
    if [ "$estado" = "nao" ]; then
      report "  ok    T4E2 termina desmarcado"; CHECKS=$((CHECKS + 1))
    else
      fail "T4E2 nao terminou desmarcado ('$estado')"
    fi
    key KEY_BACK 2; key KEY_BACK 2
  else
    fail "Succession T4E2 nao achado"; key KEY_BACK 2
  fi
  STEP_MARK=$SCEN_MARK
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  expect_not "nada tocou" "playback:"
}

s_audio() {
  scenario "Troca de audio no player e idioma levado ao proximo episodio (Succession T4E2 -> T4E3)"
  if [ "${PLAYER:-0}" != "1" ]; then note "pulado: rode com PLAYER=1 depois de conferir /Sessions"; return; fi
  local atual alvo nome l1 l2 n foco
  restart_app
  wait_for "Home pronta" 40
  if ! open_by_search ensaio "$SUCC_T4E2" Epis; then fail "Succession T4E2 nao achado - nada tocado"; key KEY_BACK 2; return; fi
  mark
  enter 3
  expect "T4E2: primeiro quadro" "primeiro quadro apos" 90
  atual=$(since_mark | grep -aoE 'playback: audio=[0-9]+' | tail -1 | sed 's/.*=//')
  note "faixa de abertura: ${atual:-?} ($(since_mark | grep -aoE 'playback: audio=[^·]*' | tail -1))"
  # A outra faixa: 1 = Turco (padrao do arquivo), 2 = Ingles.
  if [ "$atual" = "1" ]; then alvo=2; nome=English; else alvo=1; nome=Turkish; fi
  sleep 3

  # Menu do ↑: sobe ate a linha Audio, lendo o foco.
  mark
  key KEY_UP 2
  n=0
  until since_mark | grep -aqE 'faixas: foco .{1,2}udio' || [ "$n" -ge 4 ]; do key KEY_UP 1.2; n=$((n + 1)); done
  if ! since_mark | grep -aqE 'faixas: foco .{1,2}udio'; then fail "linha Audio nao apareceu no menu"; key KEY_BACK 2; key KEY_BACK 4; return; fi
  report "  ok    linha Audio no menu"; CHECKS=$((CHECKS + 1))
  shot audio-menu
  mark
  enter 2
  expect "lista de audio abriu" "faixas: foco (Turkish|English)" 5
  shot audio-lista
  # Ate a faixa alvo, lendo o foco.
  n=0
  foco=$(since_mark | grep -aoE 'faixas: foco (Turkish|English)' | tail -1)
  until [ "$foco" = "faixas: foco $nome" ] || [ "$n" -ge 3 ]; do
    if [ "$alvo" = "2" ]; then key KEY_DOWN 1.2; else key KEY_UP 1.2; fi
    foco=$(since_mark | grep -aoE 'faixas: foco (Turkish|English)' | tail -1)
    n=$((n + 1))
  done
  if [ "$foco" != "faixas: foco $nome" ]; then fail "foco nao chegou a $nome"; key KEY_BACK 2; key KEY_BACK 4; return; fi
  mark
  enter 3
  expect "troca pedida" "player: audio $alvo \([a-z]+\), recarregando" 5
  expect "PlaybackInfo com a faixa (MediaSourceId)" "playback: audio=$alvo \(pedido $alvo\)" 30
  expect "primeiro quadro depois da troca" "primeiro quadro apos" 60
  expect "audio e video em buffers separados (TS)" "hls: buffers=audio,video" 30
  expect_count "um PlaybackInfo pela troca" "pedindo PlaybackInfo" 1 1
  sleep 4
  shot audio-trocado

  # Idioma levado ao proximo: creditos, autoplay, T4E3 ja na faixa escolhida.
  seek_near 3149
  mark
  expect "T4E2: cartao do proximo" "proximo: cartao em 31[0-9]{2}\.[0-9]s" 90
  expect "T4E2: autoplay" "proximo: avancando \(autoplay\) -> 500e6475" 20
  expect "T4E3: idioma do anterior" "audio: idioma do episodio anterior '[a-z]+' -> faixa $alvo" 20
  expect "T4E3: PlaybackInfo ja com a faixa" "playback: audio=$alvo \(pedido $alvo\)" 30
  expect "T4E3: primeiro quadro" "primeiro quadro apos" 90
  l1=$(scen_line "pedindo PlaybackInfo \(item 500e6475\)")
  l2=$(scen_line "proximo: avancando")
  CHECKS=$((CHECKS + 1))
  if [ -n "$l1" ] && [ -n "$l2" ] && [ "$l1" -gt "$l2" ]; then
    report "  ok    nenhum PlaybackInfo do T4E3 antes da confirmacao (linha $l1 > $l2)"
  else
    report "  FALHA PlaybackInfo do T4E3 antes da confirmacao (linhas '$l1' e '$l2')"
    FAILS=$((FAILS + 1))
  fi
  sleep 3
  shot audio-proximo
  mark
  key KEY_BACK 4
  expect "T4E3: saiu" "mem Player saida" 10
  STEP_MARK=$SCEN_MARK
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  expect_not "nenhum erro fatal do player" "fatal=true"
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

if [ "$#" -eq 0 ]; then set -- boot home library details_stress search ondemand series settings novidades player segments audio; fi
for s in "$@"; do "s_$s"; done
s_final
exit "$FAILS"
