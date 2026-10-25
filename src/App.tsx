import React, { useCallback, useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  NavigationContainer,
  NavigationIndependentTree,
  createNavigationContainerRef,
} from '@amazon-devices/react-navigation__native';
import { useKeplerBackHandler } from '@amazon-devices/react-native-kepler';
import { createStackNavigator } from '@amazon-devices/react-navigation__stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getUserApi } from '@jellyfin/sdk/lib/utils/api/user-api';

import { postCapabilities } from './api/auth';
import { buildApi, clearApi, getApi, setUnauthorizedHandler } from './api/client';
import { installGlobalErrorReporter, say } from './debug/log';
import { runBackInterceptor } from './hooks/backInterceptor';
import type { RootStackParamList } from './navigation';
import { Details } from './screens/Details';
import { Home } from './screens/Home';
import { Library } from './screens/Library';
import { Login } from './screens/Login';
import { OnDemand } from './screens/OnDemand';
import { Player } from './screens/Player';
import { ServerSetup } from './screens/ServerSetup';
import { Search } from './screens/Search';
import { Settings } from './screens/Settings';
import { images } from './assets';
import { usePlaybackPrefs } from './store/playbackPrefs';
import { useSession } from './store/session';
import { useSubtitleAppearance } from './store/subtitleAppearance';
import { colors } from './theme';

installGlobalErrorReporter();

const Stack = createStackNavigator<RootStackParamList>();
const navigationRef = createNavigationContainerRef<RootStackParamList>();

// staleTime alto de proposito: o Streamyfin usa 0, o que refaz rede a cada mount.
// Num Stick HD isso e caro, e o catalogo de um servidor domestico muda devagar.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 60 * 60 * 1000,
      retry: 2,
      refetchOnWindowFocus: false,
    },
  },
});

type Route = 'boot' | 'server' | 'login' | 'app';

export const App = () => {
  const { hydrated, serverUrl, accessToken, deviceId, hydrate, logout } = useSession();
  const [route, setRoute] = useState<Route>('boot');

  useEffect(() => {
    say('=== app iniciou ===');
    void hydrate();
    void useSubtitleAppearance.getState().hydrate();
    void usePlaybackPrefs.getState().hydrate();
  }, [hydrate]);

  const goLogin = useCallback(() => {
    clearApi();
    queryClient.clear();
    setRoute('login');
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void logout();
      goLogin();
    });
  }, [logout, goLogin]);

  useEffect(() => {
    if (!hydrated) return;

    if (!serverUrl) {
      setRoute('server');
      return;
    }
    if (!accessToken) {
      setRoute('login');
      return;
    }

    // Restauracao em dois estagios: entra autenticado ja, e valida em segundo
    // plano. Sem await - o axios do SDK pode pendurar se o servidor estiver fora.
    buildApi(serverUrl, deviceId, accessToken);
    setRoute('app');
    getUserApi(getApi())
      .getCurrentUser()
      .then(res => say(`sessao valida: ${res.data.Name}`))
      .catch(err => say(`validacao de sessao falhou: ${err?.message ?? err}`));
    // Roda tambem logo depois do login (o accessToken muda), entao cobre os dois.
    postCapabilities(getApi())
      .then(() => say('capacidades enviadas'))
      .catch(err => say(`capacidades falharam: ${err?.message ?? err}`));
  }, [hydrated, serverUrl, accessToken, deviceId]);

  // O React Navigation escuta o BackHandler de 'react-native', que e inerte no
  // Vega - por isso o botao Voltar nao fazia nada. A ponte correta e o
  // KeplerBackHandler.
  const keplerBack = useKeplerBackHandler();

  // UM unico handler, de proposito. Um toque no Voltar dispara os tres canais
  // ('hardwareBackPress', 'backPress' e o evento cru do controle); registrar mais
  // de um faz a pilha desempilhar varias telas de uma vez, e o ultimo a responder
  // `false` faz o SO fechar o app - era exatamente esse o bug de "o Voltar sai do
  // aplicativo em vez de voltar uma tela".
  useEffect(() => {
    const subscription = keplerBack.addEventListener('hardwareBackPress', () => {
      if (!navigationRef.isReady()) return false;

      // Uma tela com modo proprio (previa em tela cheia) fecha o modo primeiro.
      if (runBackInterceptor()) return true;

      // O Player trata o Voltar por conta propria: ele precisa destruir o
      // decoder e reportar a parada ANTES de desempilhar, e so entao chamar
      // goBack com o atraso de 700 ms. Se este handler tambem desempilhasse,
      // um unico toque pularia duas telas e o seguinte fecharia o app.
      if (navigationRef.getCurrentRoute()?.name === 'Player') {
        return true; // consumido pela tela
      }

      if (navigationRef.canGoBack()) {
        navigationRef.goBack();
        return true; // consumido: o SO nao encerra o app
      }
      return false; // na raiz o comportamento correto e sair mesmo
    });
    return () => subscription.remove();
  }, [keplerBack]);

  const handleLogout = useCallback(async () => {
    await logout();
    goLogin();
  }, [logout, goLogin]);

  if (route === 'boot') {
    return (
      <View style={styles.boot}>
        <Image source={images.logo} style={styles.bootLogo} resizeMode="contain" />
      </View>
    );
  }

  if (route === 'server') {
    return <ServerSetup onDone={() => setRoute('login')} />;
  }

  if (route === 'login') {
    return (
      <Login onAuthenticated={() => setRoute('app')} onChangeServer={() => setRoute('server')} />
    );
  }

  return (
    <GestureHandlerRootView style={styles.fill}>
      <QueryClientProvider client={queryClient}>
        <NavigationIndependentTree>
          <NavigationContainer ref={navigationRef}>
            <Stack.Navigator screenOptions={{ headerShown: false, animation: 'none' }}>
              <Stack.Screen name="Home">{() => <Home onLogout={handleLogout} />}</Stack.Screen>
              <Stack.Screen name="Library" component={Library} />
              <Stack.Screen name="Details" component={Details} />
              <Stack.Screen name="Player" component={Player} />
              <Stack.Screen name="Settings" component={Settings} />
              <Stack.Screen name="Search" component={Search} />
              <Stack.Screen name="OnDemand" component={OnDemand} />
            </Stack.Navigator>
          </NavigationContainer>
        </NavigationIndependentTree>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  boot: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bootLogo: { width: 240, height: 69 },
});
