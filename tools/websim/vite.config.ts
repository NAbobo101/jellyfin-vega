import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const shim = (f: string) => path.resolve(__dirname, 'shims', f);

/**
 * O app carrega imagens com `require('./x.png')` (Metro). Vite e ESM puro:
 * troca cada require de imagem por um import.
 */
const requireImages = (): Plugin => ({
  name: 'require-images',
  enforce: 'pre',
  transform(code, id) {
    if (!/\/src\/.*\.(ts|tsx)$/.test(id.replace(/\\/g, '/')) || !code.includes('require(')) return null;
    const imports: string[] = [];
    const out = code.replace(/require\((['"])(\.[^'"]+\.(?:png|jpg))\1\)/g, (_m, _q, file) => {
      const name = `__img${imports.length}`;
      imports.push(`import ${name} from '${file}';`);
      return name;
    });
    return imports.length ? { code: imports.join('\n') + '\n' + out, map: null } : null;
  },
});

export default defineConfig({
  root: __dirname,
  plugins: [requireImages(), react()],
  resolve: {
    alias: [
      { find: /^react-native$/, replacement: shim('react-native.tsx') },
      { find: /^@amazon-devices\/react-native-kepler$/, replacement: shim('kepler.tsx') },
      { find: /^@amazon-devices\/react-navigation__(native|core|stack)$/, replacement: shim('navigation.tsx') },
      { find: /^@amazon-devices\/react-native-w3cmedia$/, replacement: shim('w3cmedia.tsx') },
      { find: /^@shopify\/flash-list$/, replacement: shim('misc.tsx') },
      { find: /^@react-native-async-storage\/async-storage$/, replacement: shim('misc.tsx') },
      { find: /^react-native-gesture-handler$/, replacement: shim('misc.tsx') },
      { find: /^\.\/hlsShim$/, replacement: shim('hlsShim.ts') },
    ],
    extensions: ['.web.tsx', '.web.ts', '.tsx', '.ts', '.web.js', '.js', '.jsx', '.json'],
  },
  define: {
    __DEV__: 'true',
    global: 'globalThis',
    'process.env.NODE_ENV': JSON.stringify('development'),
    // Nome proprio no servidor: com o mesmo "Fire TV Stick HD" da TV, os plays do
    // simulador (pela VPS) se confundiam com os da TV (pela LAN) nos logs.
    __JF_DEVICE_NAME__: JSON.stringify('Simulador (navegador)'),
    // A API sob demanda nao responde CORS (OPTIONS da 501): o navegador recusaria
    // o pedido com X-Emby-Token. O app chama este caminho relativo, e o proxy
    // abaixo o leva ao servidor - o mesmo da VPS em que o simulador entra.
    __JF_ONDEMAND_BASE__: JSON.stringify('/sobdemanda/api/'),
  },
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: [path.resolve(__dirname, '..')] },
    // Sem recarga automatica: com o Player aberto, cada arquivo salvo remontava a
    // tela e abria OUTRO play no mesmo ponto (medido no servidor: 8 ffmpeg com o
    // mesmo -ss em 40 s, 25/10 15:36 UTC). Recarregar a pagina e manual.
    hmr: false,
    proxy: {
      '/sobdemanda': { target: 'http://191.252.219.20:8096', changeOrigin: true },
    },
  },
  optimizeDeps: {
    esbuildOptions: { loader: { '.js': 'jsx' }, resolveExtensions: ['.web.js', '.js', '.ts', '.tsx'] },
  },
});
