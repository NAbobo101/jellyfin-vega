// Coletor de logs do app rodando no Fire TV.
//
// Escreve DIRETO no arquivo com fs, sem depender de redirecionamento do shell:
// uma instancia antiga ficou segurando a porta escrevendo noutro arquivo, as
// novas morriam sem conseguir abrir a porta, e eu passei um bom tempo lendo o
// arquivo errado achando que o app estava mudo.
//
// Uso: docker exec -d -u dev ubuntu-dev node /home/dev/work/tools/collector.js
// O app alcanca isto via: vega device start-port-forwarding -p 8099 -f false
//
// Rotas:
//   GET  /?m=<texto>   registra uma linha (o say() do app)
//   POST /shot?n=nome  recebe um PNG do aparelho e salva em /tmp/jf-shots/ (ver tools/shot.sh)

const http = require('http');
const fs = require('fs');
const path = require('path');

const LOG = '/tmp/collector.log';
const SHOTS = '/tmp/jf-shots';
const PORT = 8099;

const write = line => {
  const stamp = new Date().toISOString().slice(11, 19);
  try {
    fs.appendFileSync(LOG, `${stamp}  ${line}\n`);
  } catch (err) {
    // se nem o arquivo der, ao menos deixa rastro no stdout
    console.error('falha ao escrever no log:', err.message);
  }
};

// Captura de tela vinda do aparelho.
//
// `vega device copy-from` NAO consegue ler /data (drwxrwx--- pkgmgr:app_user, e o
// usuario do vda nao esta no grupo; o erro aparece como "No such file", nao como
// falta de permissao). Entao o proprio aparelho empurra o PNG pelo tunel da 8099.
const receiveShot = (req, res, url) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const name = (url.searchParams.get('n') || 'tela').replace(/[^A-Za-z0-9_.-]/g, '');
  const dest = path.join(SHOTS, `${Date.now()}-${name}.png`);
  req.pipe(fs.createWriteStream(dest));
  req.on('end', () => {
    write(`captura recebida: ${dest} (${fs.statSync(dest).size} bytes)`);
    res.writeHead(200);
    res.end(dest);
  });
  req.on('error', err => {
    write(`falha ao receber captura: ${err.message}`);
    res.writeHead(500);
    res.end('erro');
  });
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'POST' && url.pathname === '/shot') {
    receiveShot(req, res, url);
    return;
  }

  let msg = req.url;
  try {
    msg = decodeURIComponent(url.searchParams.get('m') || req.url);
  } catch {
    // querystring malformada: registra crua
  }
  write(msg);
  res.writeHead(200, { 'Access-Control-Allow-Origin': '*' });
  res.end('ok');
});

server.on('error', err => {
  write(`COLETOR NAO SUBIU: ${err.message}`);
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => write(`coletor iniciado na porta ${PORT}`));
