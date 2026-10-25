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
| 🚧 | Passada de design (a interface atual é um esqueleto funcional) |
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
  components/          Focusable, Poster, Row, SubtitleMenu
  hooks/useFocusMemory.ts
  screens/             ServerSetup, Login, Home, Library, Details, Player
```

Toda chamada ao servidor passa por `src/api/`, então trocar a versão do SDK é uma mudança local.
