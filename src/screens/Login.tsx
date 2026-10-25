import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TextInput } from '@amazon-devices/react-native-kepler';
import type { AuthenticationResult } from '@jellyfin/sdk/lib/generated-client/models';

import {
  fetchLoginDisclaimer,
  loginWithPassword,
  quickConnectAuthenticate,
  quickConnectCheck,
  quickConnectEnabled,
  quickConnectInitiate,
} from '../api/auth';
import { buildApi } from '../api/client';
import { AuthLayout, authStyles } from '../components/AuthLayout';
import { Focusable } from '../components/Focusable';
import { say } from '../debug/log';
import { useSession } from '../store/session';
import { colors, font, spacing } from '../theme';

type Mode = 'quick' | 'password';
type Props = { onAuthenticated: () => void; onChangeServer: () => void };

const POLL_INTERVAL_MS = 3000;

export const Login = ({ onAuthenticated, onChangeServer }: Props) => {
  const serverUrl = useSession(s => s.serverUrl)!;
  const deviceId = useSession(s => s.deviceId);
  const setAuth = useSession(s => s.setAuth);

  const [mode, setMode] = useState<Mode>('quick');
  const [disclaimer, setDisclaimer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [code, setCode] = useState<string | null>(null);
  const secretRef = useRef<string | null>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const passwordRef = useRef<any>(null);

  const finish = useCallback(
    async (auth: AuthenticationResult) => {
      await setAuth({
        accessToken: auth.AccessToken!,
        userId: auth.User!.Id!,
        userName: auth.User!.Name ?? '',
      });
      // Recria o Api ja com token: `accessToken` e propriedade simples e os
      // sub-APIs leem a configuracao no momento em que sao construidos.
      buildApi(serverUrl, deviceId, auth.AccessToken);
      say(`autenticado como ${auth.User?.Name}`);
      onAuthenticated();
    },
    [serverUrl, deviceId, setAuth, onAuthenticated],
  );

  useEffect(() => {
    void fetchLoginDisclaimer(serverUrl).then(setDisclaimer);
  }, [serverUrl]);

  // --- Quick Connect: inicia e fica pesquisando ate o usuario aprovar ---------
  const startQuickConnect = useCallback(async () => {
    setError(null);
    setCode(null);
    secretRef.current = null;
    try {
      const api = buildApi(serverUrl, deviceId);
      if (!(await quickConnectEnabled(serverUrl))) {
        say('quick connect desligado no servidor, caindo para senha');
        setMode('password');
        return;
      }
      const started = await quickConnectInitiate(api, deviceId);
      secretRef.current = started.secret;
      setCode(started.code);
      say(`quick connect iniciado, codigo ${started.code}`);
    } catch (err: any) {
      const msg = String(err?.message ?? err);
      say(`quick connect falhou: ${msg}`);
      setError(msg);
      setMode('password');
    }
  }, [serverUrl, deviceId]);

  useEffect(() => {
    if (mode === 'quick') void startQuickConnect();
  }, [mode, startQuickConnect]);

  useEffect(() => {
    if (mode !== 'quick' || !code || !secretRef.current) return;

    let cancelled = false;
    const timer = setInterval(async () => {
      const secret = secretRef.current;
      if (!secret || cancelled) return;
      try {
        const api = buildApi(serverUrl, deviceId);
        if (await quickConnectCheck(api, secret)) {
          clearInterval(timer);
          if (cancelled) return;
          const auth = await quickConnectAuthenticate(api, secret, deviceId);
          await finish(auth);
        }
      } catch (err: any) {
        clearInterval(timer);
        if (!cancelled) setError(String(err?.message ?? err));
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [mode, code, serverUrl, deviceId, finish]);

  // --- Login por senha --------------------------------------------------------
  const submitPassword = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const api = buildApi(serverUrl, deviceId);
      const auth = await loginWithPassword(api, username.trim(), password);
      await finish(auth);
    } catch (err: any) {
      const status = err?.response?.status;
      const msg =
        status === 401
          ? 'usuário ou senha inválidos'
          : String(err?.message ?? err);
      say(`login por senha falhou: ${msg}`);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }, [serverUrl, deviceId, username, password, finish]);

  return (
    <AuthLayout title="Entrar" subtitle={serverUrl}>
      {disclaimer ? <Text style={styles.disclaimer}>{disclaimer}</Text> : null}

      {mode === 'quick' ? (
        <View>
          <Text style={styles.heading}>Quick Connect</Text>
          <View style={styles.codeBox}>
            {code ? (
              <Text style={styles.code}>{code.split('').join(' ')}</Text>
            ) : (
              <Text style={authStyles.hint}>Gerando código…</Text>
            )}
          </View>
          <Text style={authStyles.hint}>
            1. No celular ou no navegador, abra o Jellyfin já logado.{'\n'}
            2. Vá em Configurações → Quick Connect.{'\n'}
            3. Digite o código acima. Esta tela entra sozinha.
          </Text>
          <View style={[authStyles.row, styles.actions]}>
            <Focusable
              label="Gerar outro código"
              icon="replay"
              onPress={startQuickConnect}
              hasTVPreferredFocus
            />
            <Focusable
              label="Usar usuário e senha"
              icon="person"
              variant="ghost"
              onPress={() => setMode('password')}
              style={authStyles.spaced}
            />
          </View>
        </View>
      ) : (
        <View>
          <Text style={[styles.heading, styles.headingSpaced]}>Usuário e senha</Text>
          <TextInput
            value={username}
            onChangeText={setUsername}
            placeholder="usuário"
            placeholderTextColor={colors.textFaint}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="next"
            showSoftInputOnFocus
            keyboardUiMode="half-screen"
            auxOptions="title:Usuário do Jellyfin"
            hasTVPreferredFocus
            onSubmitEditing={() => passwordRef.current?.focus()}
            style={authStyles.input}
            testID="username_input"
          />
          <TextInput
            ref={passwordRef}
            value={password}
            onChangeText={setPassword}
            placeholder="senha"
            placeholderTextColor={colors.textFaint}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            showSoftInputOnFocus
            keyboardUiMode="half-screen"
            auxOptions="title:Senha"
            onSubmitEditing={() => {
              passwordRef.current?.blur();
              void submitPassword();
            }}
            style={authStyles.input}
            testID="password_input"
          />
          <View style={authStyles.row}>
            <Focusable
              label={busy ? 'Entrando…' : 'Entrar'}
              variant="primary"
              onPress={submitPassword}
              disabled={busy || !username.trim()}
            />
            <Focusable
              label="Voltar ao Quick Connect"
              variant="ghost"
              onPress={() => setMode('quick')}
              style={authStyles.spaced}
            />
          </View>
        </View>
      )}

      {error ? <Text style={authStyles.error}>{error}</Text> : null}

      <Focusable
        label="Trocar de servidor"
        icon="server"
        variant="ghost"
        onPress={onChangeServer}
        style={styles.changeServer}
      />
    </AuthLayout>
  );
};

const styles = StyleSheet.create({
  disclaimer: {
    color: colors.textDim,
    fontSize: font.small,
    fontStyle: 'italic',
    marginBottom: spacing.md,
  },
  heading: { color: colors.text, fontSize: font.heading, fontWeight: '600' },
  headingSpaced: { marginBottom: spacing.md },
  codeBox: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 64,
    marginVertical: spacing.sm + 2,
    borderRadius: 8,
    backgroundColor: colors.background,
  },
  code: {
    color: colors.accent,
    fontSize: 34,
    fontWeight: 'bold',
  },
  actions: { marginTop: spacing.md },
  changeServer: { alignSelf: 'flex-start', marginTop: spacing.sm, marginLeft: -spacing.md },
});
