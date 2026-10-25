#!/bin/bash
# Bateria de testes praticos do Jellyfin Vega na TV: simula o uso de todas as funcoes
# pelo controle e mede o que da para medir de fora (tempos, heap, erros, pedidos).
#
# Uso:  tools/e2e/run.sh [cenario...]     (sem argumento: todos, exceto player)
#       PLAYER=1 tools/e2e/run.sh player  (so depois de conferir /Sessions livre!)
#
# Regras do servidor do Joao que a bateria respeita:
#  - play SO em "A Noite dos Mortos-Vivos" (55735f9e...) - o cenario confere o id
#    no log antes de apertar OK e desiste se nao for ele;
#  - nada de login; o botao "Sair" nunca recebe OK (header_to le o foco no log);
#  - as Configuracoes do Joao voltam como estavam (cada ajuste e desfeito).

HERE="$(cd "$(dirname "$0")" && pwd)"
REPORT=${REPORT:-/tmp/e2e-report.txt}
: > "$REPORT"
source "$HERE/lib.sh"

TEST_ITEM=55735f9ef2e0ecfdfe860a547458f66d   # A Noite dos Mortos-Vivos (dominio publico)

report "Bateria Jellyfin Vega - $(date -u '+%F %T') UTC - $(cd ~/work && git log --oneline -1)"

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
  local linhas=0
  for _ in 1 2 3 4 5 6; do
    keys KEY_RIGHT 14 1.2
    keys KEY_LEFT 14 1.2
    key KEY_DOWN 1.8
    linhas=$((linhas + 1))
  done
  expect_count "linhas encaixadas no topo ao descer" "home: encaixa linha" 3 8
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  expect_not "foco nunca se perdeu" "nao restaurou|falha ao medir"
  note "tempo do passo: $(elapsed_ms) ms"
  # volta ao topo para o proximo cenario
  keys KEY_UP 8 1.5
}

s_library() {
  scenario "Biblioteca Filmes: abrir, varrer a grade, ordenar, filtrar, buscar"
  restart_app
  wait_for "Home pronta" 40
  home_row views || note "linha Bibliotecas nao encontrada"
  keys KEY_LEFT 8 1
  mark
  # Bibliotecas: Colecoes, Esportes, Filmes, ...
  key KEY_RIGHT 1; key KEY_RIGHT 1; key KEY_ENTER 4
  expect "abriu Filmes" "Home -> Library: Filmes" 10
  expect "primeira pagina" "Library pagina 0 em" 15
  note "$(since_mark | grep -ao 'Library pagina 0 em [0-9]* ms' | head -1)"

  mark
  keys KEY_DOWN 40 3
  expect_count "paginas carregadas ao descer 40 linhas" "Library pagina [0-9]+ em" 5 12
  note "tempo para descer 40 linhas: $(elapsed_ms) ms"
  note "$(since_mark | grep -ao 'Library pagina [0-9]* em [0-9]* ms' | awk '{s+=$5; n++} END {if (n) printf "media por pagina: %d ms em %d paginas", s/n, n}')"
  note "heap: $(mem_lines | head -1) -> $(mem_lines | tail -1)"
  expect_not "nenhum erro de JS na varredura" "GLOBAL (FATAL|ERRO)"
  shot lib-varredura

  scenario "Biblioteca: filtros pelo controle"
  keys KEY_UP 45 2          # volta ao topo da grade
  key KEY_UP 1.5            # barra de controles (Buscar)
  key KEY_RIGHT 1; key KEY_ENTER 1.5; key KEY_DOWN 1; key KEY_ENTER 3
  expect "ordenou por Recentes" "ordem=added" 10
  key KEY_RIGHT 1; key KEY_ENTER 1.5; key KEY_DOWN 1; key KEY_ENTER 3
  expect "mostrar Nao assistidos" "mostrar=unplayed" 10
  key KEY_RIGHT 1; key KEY_ENTER 3; key KEY_DOWN 1; key KEY_DOWN 1; key KEY_ENTER 3
  expect "genero escolhido" "genero=[^t]" 10
  key KEY_LEFT 1; key KEY_LEFT 1; key KEY_LEFT 1; key KEY_ENTER 3
  type_text "o" 3
  key KEY_BACK 2.5
  expect "busca na categoria" "busca='o'" 10
  shot lib-filtros
  key KEY_RIGHT 1; key KEY_RIGHT 1; key KEY_RIGHT 1; key KEY_RIGHT 1; key KEY_ENTER 3
  expect "Limpar volta ao padrao" "ordem=name mostrar=all genero=todos busca=''" 10
  expect_not "nenhum erro de JS nos filtros" "GLOBAL (FATAL|ERRO)"
  expect_not "foco sempre devolvido" "nao devolveu o foco"
}

s_details_stress() {
  scenario "Estresse: abrir e fechar Detalhes 15x a partir da grade"
  restart_app
  wait_for "Home pronta" 40
  home_row views
  keys KEY_LEFT 8 1
  key KEY_RIGHT 1; key KEY_RIGHT 1; key KEY_ENTER 4
  wait_for "Library pagina 0" 15
  mark
  for i in $(seq 15); do
    key KEY_ENTER 2.5
    key KEY_BACK 1.8
    [ $((i % 5)) -eq 0 ] && key KEY_RIGHT 1
  done
  expect_count "Detalhes abertos" "tela Details" 15 15
  expect_count "Detalhes carregados" "Details carregado" 15 15
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  local heaps
  heaps=$(mem_lines | grep '^Details' | awk -F'heap=' '{print $2}' | awk '{print $1}' | tr '\n' ' ')
  note "heap de JS em cada abertura (MB): $heaps"
  note "tempo medio por ida e volta: $(( $(elapsed_ms) / 15 )) ms"
}

s_search() {
  scenario "Busca global"
  restart_app
  wait_for "Home pronta" 40
  if ! header_to Buscar; then report "  FALHA nao achou o botao Buscar no cabecalho"; FAILS=$((FAILS + 1)); return; fi
  key KEY_ENTER 3
  expect "abriu a busca" "tela Search" 10
  type_text "noite" 4
  key KEY_BACK 2.5
  expect "resultados" "Busca 'noite': [0-9]+ resultados" 15
  note "$(since_mark | grep -ao "Busca 'noite': [0-9]* resultados em [0-9]* ms" | tail -1)"
  expect_count "um pedido so para a palavra inteira" "Busca '" 1 2
  key KEY_DOWN 2
  key KEY_ENTER 4
  expect "resultado abre Detalhes" "Search -> Details" 10
  expect "Detalhes carregaram" "Details carregado" 15
  expect_not "nada tocou" "playback:"
  key KEY_BACK 2; key KEY_BACK 2
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
}

s_series() {
  scenario "Detalhes de serie: temporadas e episodios"
  restart_app
  wait_for "Home pronta" 40
  if ! header_to Buscar; then report "  FALHA nao achou o botao Buscar"; FAILS=$((FAILS + 1)); return; fi
  key KEY_ENTER 3
  type_text "terra" 4
  key KEY_BACK 2.5
  wait_for "Busca linhas:" 15
  # Linhas na ordem Filmes, Series, Episodios - so as que tem resultado. A das
  # series e a primeira ou a segunda, conforme houver filmes.
  local linhas
  linhas=$(since_mark | grep -a 'Busca linhas:' | tail -1)
  note "$linhas"
  if ! echo "$linhas" | grep -q 'Series='; then report "  FALHA nenhuma serie com 'terra'"; FAILS=$((FAILS + 1)); key KEY_BACK 2; return; fi
  key KEY_DOWN 2
  echo "$linhas" | grep -q 'Filmes=' && key KEY_DOWN 2
  key KEY_ENTER 4
  expect "abriu uma serie" "Details carregado: .* tipo=Series" 15
  keys KEY_DOWN 2 2
  keys KEY_RIGHT 10 2
  shot serie-episodios
  expect_not "episodios sem falha de medida" "falha ao medir os episodios"
  expect_not "nenhum erro de JS" "GLOBAL (FATAL|ERRO)"
  key KEY_BACK 2; key KEY_BACK 2; key KEY_BACK 2
}

s_settings() {
  scenario "Configuracoes: cada opcao ida e volta, tela cheia, voltar"
  restart_app
  wait_for "Home pronta" 40
  if ! header_to Configuracoes; then report "  FALHA nao achou Configuracoes"; FAILS=$((FAILS + 1)); return; fi
  key KEY_ENTER 3
  expect "abriu Configuracoes" "tela Settings" 10
  # Cada opcao ida e volta, sem mudar a escolha do Joao: -> e, se mudou, <-. Se a
  # opcao ja estava no limite (-> nao mudou nada), <- e depois ->.
  local mudou=0
  for _ in 1 2 3 4 5 6; do
    local antes
    antes=$(since_mark | grep -ac 'config: legenda')
    key KEY_RIGHT 1
    if [ "$(since_mark | grep -ac 'config: legenda')" -gt "$antes" ]; then
      key KEY_LEFT 1
    else
      key KEY_LEFT 1; key KEY_RIGHT 1
    fi
    mudou=$((mudou + 1))
    key KEY_DOWN 1
  done
  expect_count "ajustes registrados (e desfeitos)" "config: legenda" 12 12
  # Depois das 6 opcoes o foco esta em "Ver em tela cheia". NUNCA descer mais um:
  # a linha seguinte e "Restaurar padrao", que apagaria as escolhas do Joao.
  key KEY_ENTER 2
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
  if ! header_to Buscar; then report "  FALHA nao achou Buscar"; FAILS=$((FAILS + 1)); return; fi
  key KEY_ENTER 3
  type_text "mortos" 4
  key KEY_BACK 2.5
  wait_for "Busca 'mortos'" 15
  key KEY_DOWN 2
  local achou=0
  for _ in 1 2 3 4; do
    mark
    key KEY_ENTER 4
    if wait_for "tela Details: id=$TEST_ITEM" 6; then achou=1; break; fi
    key KEY_BACK 2; key KEY_RIGHT 1.2
  done
  if [ "$achou" != "1" ]; then report "  FALHA item de teste nao encontrado - nada foi tocado"; FAILS=$((FAILS + 1)); key KEY_BACK 2; return; fi
  wait_for "Details carregado" 10
  mark
  key KEY_ENTER 3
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
  key KEY_ENTER 2       # pausa
  key KEY_ENTER 2       # continua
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
  report ""
  report "RESULTADO: $((CHECKS - FAILS))/$CHECKS ok, $FAILS falha(s)"
}

if [ "$#" -eq 0 ]; then set -- boot home library details_stress search series settings player; fi
for s in "$@"; do "s_$s"; done
s_final
exit "$FAILS"
