// Polyfill de URL e URLSearchParams.
//
// Por que existe: o @jellyfin/sdk monta a query string assim (generated-client/common.js):
//
//   const searchParams = new URLSearchParams(url.search);
//   setFlattenedQueryParams(searchParams, objects);
//   url.search = searchParams.toString();
//
// O URL/URLSearchParams que o React Native traz e incompleto, e esse `url.search = ...`
// simplesmente nao tem efeito. Resultado: TODA requisicao do SDK saia sem parametros -
// `GET /Items` em vez de `GET /Items?parentId=...&includeItemTypes=Movie`, o que fazia o
// servidor devolver os filhos da raiz (as bibliotecas) em vez do conteudo da biblioteca.
//
// O pacote recomendado pelo README do SDK, `react-native-url-polyfill`, NAO serve aqui:
// ele toca a bridge legada (__fbBatchedBridgeConfig), que nao existe na New Architecture
// do Vega, e derruba o app com SIGABRT em build Release.
//
// Esta implementacao e pura JS, sem dependencia nativa. Cobre o que o SDK usa.

type Pair = [string, string];

const encode = (value: string) => encodeURIComponent(value).replace(/%20/g, '+');
const decode = (value: string) => decodeURIComponent(value.replace(/\+/g, ' '));

class SearchParams {
  private pairs: Pair[] = [];

  constructor(init?: string | SearchParams | Record<string, unknown> | Pair[]) {
    if (!init) return;

    if (typeof init === 'string') {
      const query = init.startsWith('?') ? init.slice(1) : init;
      for (const chunk of query.split('&')) {
        if (!chunk) continue;
        const eq = chunk.indexOf('=');
        if (eq === -1) this.pairs.push([decode(chunk), '']);
        else this.pairs.push([decode(chunk.slice(0, eq)), decode(chunk.slice(eq + 1))]);
      }
    } else if (init instanceof SearchParams) {
      this.pairs = init.pairs.map(([k, v]) => [k, v] as Pair);
    } else if (Array.isArray(init)) {
      this.pairs = init.map(([k, v]) => [String(k), String(v)] as Pair);
    } else {
      for (const [k, v] of Object.entries(init)) this.pairs.push([k, String(v)]);
    }
  }

  append(key: string, value: unknown) {
    this.pairs.push([String(key), String(value)]);
  }

  set(key: string, value: unknown) {
    const k = String(key);
    const index = this.pairs.findIndex(p => p[0] === k);
    if (index === -1) {
      this.pairs.push([k, String(value)]);
      return;
    }
    this.pairs[index] = [k, String(value)];
    this.pairs = this.pairs.filter((p, i) => i === index || p[0] !== k);
  }

  get(key: string): string | null {
    const found = this.pairs.find(p => p[0] === String(key));
    return found ? found[1] : null;
  }

  getAll(key: string): string[] {
    return this.pairs.filter(p => p[0] === String(key)).map(p => p[1]);
  }

  has(key: string): boolean {
    return this.pairs.some(p => p[0] === String(key));
  }

  delete(key: string) {
    this.pairs = this.pairs.filter(p => p[0] !== String(key));
  }

  sort() {
    this.pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  forEach(callback: (value: string, key: string, parent: SearchParams) => void, thisArg?: unknown) {
    for (const [k, v] of this.pairs) callback.call(thisArg, v, k, this);
  }

  keys() {
    return this.pairs.map(p => p[0])[Symbol.iterator]();
  }

  values() {
    return this.pairs.map(p => p[1])[Symbol.iterator]();
  }

  entries() {
    return this.pairs.map(p => [p[0], p[1]] as Pair)[Symbol.iterator]();
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  toString(): string {
    return this.pairs.map(([k, v]) => `${encode(k)}=${encode(v)}`).join('&');
  }
}

const ABSOLUTE = /^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/;

class UrlPolyfill {
  protocol = '';
  username = '';
  password = '';
  hostname = '';
  port = '';
  pathname = '/';
  search = '';
  hash = '';

  constructor(input: string, base?: string | UrlPolyfill) {
    const raw = String(input);

    if (ABSOLUTE.test(raw)) {
      this.parseAbsolute(raw);
      return;
    }

    if (!base) throw new TypeError(`URL invalida: ${raw}`);

    const parsedBase = base instanceof UrlPolyfill ? base : new UrlPolyfill(String(base));
    this.protocol = parsedBase.protocol;
    this.username = parsedBase.username;
    this.password = parsedBase.password;
    this.hostname = parsedBase.hostname;
    this.port = parsedBase.port;

    const [beforeHash, ...hashRest] = raw.split('#');
    const [path, ...queryRest] = beforeHash.split('?');
    this.hash = hashRest.length ? `#${hashRest.join('#')}` : '';
    this.search = queryRest.length ? `?${queryRest.join('?')}` : '';

    if (path.startsWith('/')) {
      this.pathname = path;
    } else if (path) {
      const dir = parsedBase.pathname.replace(/[^/]*$/, '');
      this.pathname = `${dir}${path}`;
    } else {
      this.pathname = parsedBase.pathname;
    }
  }

  private parseAbsolute(raw: string) {
    const match = ABSOLUTE.exec(raw)!;
    const [, protocol, authority, pathname, search, hash] = match;
    this.protocol = protocol;

    let host = authority;
    const at = host.lastIndexOf('@');
    if (at !== -1) {
      const credentials = host.slice(0, at);
      host = host.slice(at + 1);
      const colon = credentials.indexOf(':');
      if (colon === -1) {
        this.username = credentials;
      } else {
        this.username = credentials.slice(0, colon);
        this.password = credentials.slice(colon + 1);
      }
    }

    const portColon = host.lastIndexOf(':');
    if (portColon !== -1 && /^\d*$/.test(host.slice(portColon + 1))) {
      this.hostname = host.slice(0, portColon);
      this.port = host.slice(portColon + 1);
    } else {
      this.hostname = host;
    }

    this.pathname = pathname || '/';
    this.search = search ?? '';
    this.hash = hash ?? '';
  }

  get host(): string {
    return this.port ? `${this.hostname}:${this.port}` : this.hostname;
  }

  get origin(): string {
    return `${this.protocol}//${this.host}`;
  }

  get searchParams(): SearchParams {
    return new SearchParams(this.search);
  }

  toString(): string {
    const credentials = this.username
      ? `${this.username}${this.password ? `:${this.password}` : ''}@`
      : '';
    return `${this.protocol}//${credentials}${this.host}${this.pathname}${this.search}${this.hash}`;
  }

  toJSON(): string {
    return this.toString();
  }
}

// `search` precisa sempre comecar com '?' porque o SDK monta a URL final como
// pathname + search + hash. Sem a interrogacao sairia "/Itemsa=1".
Object.defineProperty(UrlPolyfill.prototype, 'search', {
  get(this: { _search?: string }) {
    return this._search ?? '';
  },
  set(this: { _search?: string }, value: string) {
    const raw = value == null ? '' : String(value);
    if (!raw) {
      this._search = '';
      return;
    }
    this._search = raw.startsWith('?') ? raw : `?${raw}`;
  },
  enumerable: true,
  configurable: true,
});

/**
 * Instala incondicionalmente. Suporte parcial do runtime seria pior que nenhum:
 * daria bugs sutis so em alguns endpoints, exatamente como aconteceu antes.
 */
export const installUrlPolyfill = () => {
  const g = globalThis as any;
  const NativeURL = g.URL;

  // Trocar o objeto URL inteiro apagaria os estaticos do runtime. `createObjectURL`
  // e `revokeObjectURL` sao exatamente o que um player MSE usa para anexar um
  // MediaSource - perder isso quebraria a reproducao de forma dificil de rastrear.
  if (NativeURL) {
    for (const method of ['createObjectURL', 'revokeObjectURL'] as const) {
      if (typeof NativeURL[method] === 'function') {
        (UrlPolyfill as any)[method] = NativeURL[method].bind(NativeURL);
      }
    }
  }

  g.URL = UrlPolyfill;
  g.URLSearchParams = SearchParams;
};

export { SearchParams as URLSearchParamsPolyfill, UrlPolyfill };

// Instala ao ser importado: o SDK precisa disto antes do primeiro import dele.
installUrlPolyfill();
