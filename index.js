// Primeiro de tudo: o polyfill de URL/URLSearchParams precisa estar instalado
// antes de qualquer import do @jellyfin/sdk, senao o SDK captura as versoes
// incompletas do React Native e envia toda requisicao sem query string.
import './src/polyfills/url';

// VTTCue precisa existir no global antes de qualquer legenda ser construida.
import './src/polyfills/w3cmedia';

import { AppRegistry, LogBox } from 'react-native';
import { App } from './src/App';
import { name as appName } from './app.json';

// Temporary workaround for problem with nested text
// not working currently.
LogBox.ignoreAllLogs();

AppRegistry.registerComponent(appName, () => App);
