// '@amazon-devices/react-navigation__*' no simulador: uma pilha minima com a
// mesma superficie que o app usa (navigate, push, goBack, useRoute,
// useFocusEffect, container ref). Telas abaixo do topo continuam montadas,
// escondidas - como na pilha de verdade.
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { View } from 'react-native';

type Route = { key: string; name: string; params?: any };
type Api = {
  navigate: (name: string, params?: any) => void;
  push: (name: string, params?: any) => void;
  replace: (name: string, params?: any) => void;
  goBack: () => void;
  canGoBack: () => boolean;
  getCurrentRoute: () => Route | undefined;
};

const NavCtx = createContext<Api | null>(null);
const RouteCtx = createContext<{ route: Route; focused: boolean } | null>(null);
const ContainerCtx = createContext<{ current: Api | null } | null>(null);

export const useNavigation = () => useContext(NavCtx)!;
export const useRoute = () => useContext(RouteCtx)!.route;
export const useIsFocused = () => useContext(RouteCtx)?.focused ?? true;

export const useFocusEffect = (effect: () => void | (() => void)) => {
  const focused = useIsFocused();
  useEffect(() => {
    if (focused) return effect();
    return undefined;
  }, [focused, effect]);
};

export const createNavigationContainerRef = <_T,>() => {
  const holder: { current: Api | null } = { current: null };
  return Object.assign(holder, {
    isReady: () => holder.current != null,
    getCurrentRoute: () => holder.current?.getCurrentRoute(),
    canGoBack: () => holder.current?.canGoBack() ?? false,
    goBack: () => holder.current?.goBack(),
    navigate: (name: string, params?: any) => holder.current?.navigate(name, params),
  });
};

export const NavigationIndependentTree = ({ children }: { children: ReactNode }) => <>{children}</>;

export const NavigationContainer = ({ children, ref }: { children: ReactNode; ref?: any }) => {
  const holder = useMemo(() => ref ?? { current: null }, [ref]);
  return <ContainerCtx.Provider value={holder}>{children}</ContainerCtx.Provider>;
};

let seq = 0;

const Screen = (_props: { name: string; component?: any; children?: any }) => null;

const Navigator = ({ children }: { children: ReactNode; screenOptions?: any }) => {
  const screens = React.Children.toArray(children) as ReactElement<any>[];
  const first = screens[0]?.props.name;
  // Atalho de desenvolvimento do simulador: `#details=<id>` abre os Detalhes do
  // item por cima da Home (o app nao tem busca; rolar a grade ate um item e lento).
  const [stack, setStack] = useState<Route[]>(() => {
    const base: Route[] = [{ key: `r${seq++}`, name: first }];
    const m = /details=([0-9a-f]{32})/.exec(window.location.hash);
    if (m) base.push({ key: `r${seq++}`, name: 'Details', params: { id: m[1] } });
    // `#settings`: abre Configuracoes direto.
    if (/(^|[#&])settings\b/.test(window.location.hash)) base.push({ key: `r${seq++}`, name: 'Settings' });
    // `#ondemand=<imdb>[&serie][&hold]`: detalhes de um titulo fora da biblioteca.
    // `hold` para em "pronto" sem tocar (teste do pedido sem PlaybackInfo).
    const od = /ondemand=(tt\d+)/.exec(window.location.hash);
    if (od) {
      const h = window.location.hash;
      base.push({
        key: `r${seq++}`,
        name: 'OnDemand',
        params: { imdb: od[1], tipo: /[#&]serie\b/.test(h) ? 'serie' : undefined, hold: /[#&]hold\b/.test(h) },
      });
    }
    // `#player=<id>[&t=<segundos>][&autorun=<n>]`: toca direto, comecando perto do
    // trecho a conferir (pular introducao, cartao do proximo). So arquivo local!
    const pl = /player=([0-9a-f]{32})/.exec(window.location.hash);
    if (pl) {
      const h = window.location.hash;
      const t = /[#&]t=(\d+)/.exec(h);
      const run = /[#&]autorun=(\d+)/.exec(h);
      base.push({
        key: `r${seq++}`,
        name: 'Player',
        params: {
          id: pl[1],
          resume: false,
          startAt: t ? Number(t[1]) : undefined,
          autoRun: run ? Number(run[1]) : undefined,
        },
      });
    }
    return base;
  });
  const stackRef = useRef(stack);
  stackRef.current = stack;

  const push = useCallback((name: string, params?: any) => {
    setStack(s => [...s, { key: `r${seq++}`, name, params }]);
  }, []);
  const navigate = useCallback((name: string, params?: any) => {
    const top = stackRef.current[stackRef.current.length - 1];
    if (top.name === name && JSON.stringify(top.params) === JSON.stringify(params)) return;
    push(name, params);
  }, [push]);
  const goBack = useCallback(() => setStack(s => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const replace = useCallback((name: string, params?: any) => {
    setStack(s => [...s.slice(0, -1), { key: `r${seq++}`, name, params }]);
  }, []);

  const api = useMemo<Api>(
    () => ({
      navigate,
      push,
      replace,
      goBack,
      canGoBack: () => stackRef.current.length > 1,
      getCurrentRoute: () => stackRef.current[stackRef.current.length - 1],
    }),
    [navigate, push, replace, goBack],
  );

  const container = useContext(ContainerCtx);
  if (container) container.current = api;

  return (
    <NavCtx.Provider value={api}>
      {stack.map((route, i) => {
        const screen = screens.find(s => s.props.name === route.name);
        if (!screen) return null;
        const { component: Component, children: render } = screen.props;
        const focused = i === stack.length - 1;
        return (
          <RouteCtx.Provider key={route.key} value={{ route, focused }}>
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: focused ? 'flex' : 'none' }}>
              {Component ? <Component /> : render?.()}
            </View>
          </RouteCtx.Provider>
        );
      })}
    </NavCtx.Provider>
  );
};

export const createStackNavigator = <_T,>() => ({ Navigator, Screen });

export type StackNavigationProp<_T> = Api;
export type RouteProp<_T, _K> = Route;
