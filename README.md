# Jellyfin para Vega OS

Cliente [Jellyfin](https://jellyfin.org) nativo para **Fire TV com Vega OS**, escrito em React Native e
empacotado como `.vpkg`.

O Fire TV Stick HD (2ª geração) roda **Vega OS**, não Fire OS. Não há app oficial do Jellyfin para ele,
e o navegador do aparelho é lento e mal adaptado ao controle remoto. Este projeto resolve isso.

## Por que não é um porte do app Android

O Vega OS **não é Android**: é um sistema baseado em Linux onde os apps são **React Native 0.83 /
React 19.2**. Não existe runtime Android. O `jellyfin-androidtv` (Kotlin, Leanback, ExoPlayer) não
roda aqui, e nenhuma linha da interface ou do player dele é aproveitável.

O que foi aproveitado dele é **comportamento**: quais endpoints chamar e em que ordem, a cadeia de
fallback de imagens, a matriz de entrega de legendas, o formato dos reportes de progresso. O
servidor não muda nada.

## Estado

| | |
|---|---|
| ✅ | Login por **Quick Connect**, ou usuário e senha |
| ✅ | Home (continuar assistindo, próximos episódios, bibliotecas), grade de biblioteca paginada pelo foco |
| ✅ | Detalhes, temporadas e episódios |
| ✅ | Reprodução **HLS via hls.js sobre MSE**, com áudio |
| ✅ | **Legendas** SRT/WebVTT desenhadas em JavaScript, com seletor rolável |
| ✅ | Pausa, avançar e retroceder pelo controle; retomada de posição |
| ✅ | Interface com a identidade do Jellyfin, pensada para o controle remoto |
| ⏳ | Menu de faixa de áudio |
| — | Música e Live TV estão fora da v1 |

## Aparelho de referência

**`AFTCL001`**, Fire TV Stick HD 2ª geração: MediaTek MT8698D, 4× Cortex-A55, **997 MB de RAM**,
armv7 32-bit, Vega OS 1.2.

> A tela reporta **960 dp de largura**, não 1920. O aparelho sai em 1080p, mas o Vega desenha em
> escala 2×. Todo layout parte disso.

Servidor testado: Jellyfin **10.11.6**, com transcodificação por hardware.

## Ambiente de desenvolvimento

O build roda num contêiner Ubuntu 22.04 com Vega CLI 1.3.4, SDK 0.24.9914, Node 22 e JDK 21. O
`vega` precisa de `dbus-x11` e `gnome-keyring` para salvar o token de login.

### Subir o ambiente

```bash
docker start ubuntu-dev
docker exec -u dev ubuntu-dev bash -lc 'source ~/vega/env; ~/work/tools/connect-tv.sh'   # o IP da TV muda
docker exec -d -u dev ubuntu-dev node /home/dev/work/tools/collector.js                    # recebe os logs do app
```

### Ciclo de trabalho

```bash
cd /home/dev/work
npx tsc --noEmit                                     # sempre antes de compilar
npx react-native build-vega --build-type Release
ls -l build/armv7-release/*.vpkg                     # confira o horário: um build "aprovado" pode deixar o pacote antigo
vega device install-app --packagePath build/armv7-release/jellyfinvega_armv7.vpkg
vega device start-port-forwarding -p 8099 -f false   # o app manda log para o coletor
vega device launch-app --appName com.jmiguel.jellyfin.main
```

### Dirigir o controle por software

```bash
vega device run-cmd --command "inputd-cli button_press KEY_DOWN"
# KEY_UP / KEY_DOWN / KEY_LEFT / KEY_RIGHT / KEY_ENTER / KEY_BACK / KEY_FASTFORWARD / KEY_REWIND
```

### Simulador no navegador

Para mexer na interface sem a TV (ou com a TV ocupada), o mesmo app roda no Chrome do
Windows, com o servidor de verdade:

```powershell
docker cp ubuntu-dev:/home/dev/work/tools/websim/run-windows.ps1 $env:TEMP\
& $env:TEMP\run-windows.ps1        # abre http://127.0.0.1:5173
```

É o código de `src/` sem alteração. O Vite + react-native-web troca só os módulos do Vega,
por shims em `tools/websim/shims/`:

- **Foco**: `TVFocusGuideView`, `FocusManager`, `hasTVPreferredFocus`.
- **Navegação**: uma pilha mínima com a mesma API.
- **Listas e armazenamento**: FlashList vira FlatList, AsyncStorage vira localStorage.
- **Vídeo**: o `VideoPlayer` do Vega vira um `<video>`, e o hls.js toca sobre o MSE do Chrome.

O teclado faz as vezes do controle:

| Tecla | Botão do controle |
|---|---|
| Setas | Direcional |
| Enter | OK |
| Esc | Voltar |
| Espaço | Play/pause |
| f / r | Avançar / retroceder |

O direcional do simulador (`tools/websim/dpad.ts`) busca o próximo elemento por geometria,
como o motor de foco do Vega, inclusive fora da tela.

O simulador não substitui a TV. Ele não reproduz o desempenho do Stick, os codecs do aparelho
(§ descobertas 1–3), o motor de foco nativo nem as fontes. Serve para layout e fluxo de
navegação; desempenho e mídia se confirmam no aparelho.

### Ver a tela sem estar na frente da TV

```bash
tools/shot.sh home          # imprime /tmp/jf-shots/<data>-home.png
tools/regress.sh            # Home → Biblioteca → Detalhes → Voltar, conferido pelo log
```

A captura vai para `/data` no aparelho (o `/tmp` dele é um tmpfs onde o buffer de 1920×1080 não
cabe). Depois o próprio aparelho envia o arquivo por `curl` ao coletor, porque o
`vega device copy-from` não lê `/data`.

### Logs

- **`/tmp/collector.log`**: tudo o que o app manda com `say()` (`src/debug/log.ts`). `console.log`
  **não** chega ao log do aparelho.
- **`vega device start-log-stream`**: logs nativos (`W3CMEDIA:`, `ignite::media::`). É o primeiro
  lugar para olhar em problemas de mídia.
- Erro de JS em Release vira SIGABRT sem stack. Quem torna isso visível é o
  `ErrorUtils.setGlobalHandler` em `src/debug/log.ts`.
- Se o app não abre, não há crash e o log está vazio, a TV parou no **seletor de perfis**
  (`exclusion mode` no log). Só alguém com o controle desbloqueia.

## Descobertas medidas no aparelho

Tudo abaixo contradiz a documentação oficial ou não está documentado em lugar nenhum. Foi medido, não
deduzido.

1. **A tabela de codecs da Amazon está errada para este modelo.** Com `decodingInfo()`:
   - H.264 funciona até 1080p.
   - **HEVC não é suportado**, embora a documentação diga Main 10.
   - **AV1 é suportado.**
   - AC-3/E-AC-3 funcionam.

   Por isso quase toda biblioteca HEVC transcodifica.
2. **`MediaSource.isTypeSupported()` mente**: responde `true` para tudo, porque é uma tabela
   estática. Use `decodingInfo()`.
3. **Direct play não funciona**: 9 tentativas, 9 recusas (`MEDIA_ERR_SRC_NOT_SUPPORTED`), inclusive
   com mp4 H.264+AAC e com `master.m3u8` no modo URL. **MSE é a única via**. Por isso os
   `DirectPlayProfiles` não têm entrada de vídeo.
4. **O `URL`/`URLSearchParams` do React Native é incompleto**: `url.search = ...` não tem efeito, e
   todas as requisições do `@jellyfin/sdk` saíam sem parâmetros. `src/polyfills/url.ts` é uma
   implementação própria; o `react-native-url-polyfill` derruba o app em Release. O polyfill
   precisa **preservar `URL.createObjectURL`**, senão o hls.js não anexa o MediaSource.
5. **hls.js roda no Vega** com o shim de `src/player/hlsShim.ts`. A armadilha: o RN **lança
   exceção** em `clearTimeout` com handle inválido, e o hls.js depende de o navegador ignorar isso.
   A config usa `enableWorker: false`, `progressive: false` e `FetchLoader`.
6. **Segmentos TS antes de fMP4**, senão o filme roda **sem som**. Com fMP4 muxado, o hls.js cria um
   único SourceBuffer `audiovideo`, e o pipeline do Vega descarta o áudio dele.
7. **Virtualização e foco de TV brigam**: o foco não passa por item desmontado. Daí, em
   `Row.tsx`, o `removeClippedSubviews={false}` e o `drawDistance` generoso.
8. **Legendas nativas são inviáveis**: dependem de um flag de sistema que o app não tem permissão
   para ligar, e o WebVTT do Jellyfin (BOM, `Region:`) faz o parser nativo abortar em silêncio. As
   legendas são buscadas, parseadas e desenhadas em JS (`src/player/subtitles.ts`).
9. **Extrair legenda embutida custa ~23 s** no servidor na primeira vez. Abrir o seletor pausa o
   filme até a extração terminar, e há cache de cues no cliente.
10. **Tempo de stream ≠ tempo de filme**: com `StartTimeTicks`, o transcode recomeça do zero. O
    offset é somado em `onTime` para progresso e legenda ficarem certos.
11. **Nomes de tecla reais**: `kpenter` (botão central), `play`, `forward`, `rewind`. Tecla
    desconhecida é registrada no log como `tecla nao tratada`.
12. **O Voltar** precisa do `KeplerBackHandler`, com **um único** handler: o `BackHandler` do RN é
    inerte no Vega, e registrar mais de um desempilha várias telas ou fecha o app.

## Arquitetura

```
manifest.toml · app.json · package.json · index.js
tools/
  connect-tv.sh        acha a TV na LAN (porta 5555) e conecta
  collector.js         coletor HTTP dos logs do app e das capturas de tela (porta 8099)
  shot.sh              captura a tela da TV
  regress.sh           regressão de navegação dirigida pelo inputd-cli
  render-assets/       gera os PNGs (ícone do launcher, logotipo, ícones) a partir de SVG
  websim/              simulador no navegador (Vite + react-native-web + shims do Vega)
assets/image/
  app_icon.png         ícone do launcher (512×512), declarado no manifest.toml
test/
  subtitles.node.js    testes do parser de legendas (npm run test:node)
src/
  polyfills/url.ts     URL/URLSearchParams próprios
  debug/log.ts         say() → coletor + handler global de erro
  store/session.ts     zustand + AsyncStorage
  api/                 camada fina sobre o @jellyfin/sdk
    client.ts          instância do SDK, timeout do axios, interceptor 401
    auth.ts            checkServer, Quick Connect, login por senha
    library.ts         views, items, resume, nextUp, temporadas, episódios
    images.ts          URLs de imagem com fallback item → série → backdrop
    deviceProfile.ts   perfil de codecs construído por medição
    playback.ts        PlaybackInfo, escolha de stream, legendas, reportes
  player/
    VideoHandler.ts    ciclo de vida do VideoPlayer + hls.js
    hlsShim.ts         ambiente mínimo que o hls.js espera
    subtitles.ts       parser SRT/VTT puro
    timeBus.ts         pub/sub do currentTime
    SubtitleOverlay.tsx
  components/          Focusable, Poster (cartão 2:3 ou 16:9), Row, Backdrop, Fade, AuthLayout, SubtitleMenu
  hooks/               useFocusMemory, useFocusScale, focusBus (item focado sem re-render da tela)
  assets/              logotipo e ícones (PNGs; ícones brancos, pintados com tintColor)
  theme.ts             cores, espaçamento e tipografia em dp
  screens/             ServerSetup, Login, Home, Library, Details, Player
```

Toda chamada ao servidor passa por `src/api/`, então trocar a versão do SDK é uma mudança local.

## Interface

- **Identidade do Jellyfin**: fundo `#101010`, acento azul `#00A4DC`, roxo `#AA5CC3` no logotipo.
- **Foco**: o elemento focado fica branco e cresce 5–7%. É o mesmo sinal em toda tela e se lê
  sobre qualquer imagem.
- **Ícones são PNGs brancos** gerados por `tools/render-assets/setup.sh` e pintados com
  `tintColor`. Assim não dependemos de fonte de ícones nem de SVG no Vega.
- **Degradês são faixas de cor sólida** (`components/Fade.tsx`), com as bordas alinhadas ao
  pixel físico. Foi a terceira tentativa, todas medidas na TV:
  1. PNG de degradê esticado: não aparece no Vega.
  2. Faixas com `flex: 1`: deixam frestas de subpixel por onde a imagem vaza em linhas claras.
  3. Camadas sobrepostas: geram sobredesenho demais para a GPU do Stick.
- **Memória de foco** (`hooks/useFocusMemory.ts`): ao voltar para uma tela, o foco volta ao
  elemento de onde se saiu. Cada botão ou cartão avisa quando ganha foco, e a restauração é
  conferida. A versão que amostrava `FocusManager.getFocused()` deixava a tela sem foco ao
  voltar, e o primeiro aperto do direcional se perdia.
- O destaque da Home e a sinopse do episódio seguem o foco por um canal próprio
  (`hooks/focusBus.ts`), com espera de ~350 ms: varrer uma linha no direcional não baixa um
  backdrop por cartão nem re-renderiza a tela.

O logotipo e o ícone vêm dos vetores oficiais do Jellyfin (arte sob CC BY-SA 4.0).
