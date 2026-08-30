import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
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
          ? 'usuario ou senha invalidos'
          : String(err?.message ?? err);
      say(`login por senha falhou: ${msg}`);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }, [serverUrl, deviceId, username, password, finish]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Entrar</Text>
      <Text style={styles.server}>{serverUrl}</Text>
      {disclaimer ? <Text style={styles.disclaimer}>{disclaimer}</Text> : null}

      {mode === 'quick' ? (
        <View style={styles.block}>
          <Text style={styles.heading}>Quick Connect</Text>
          {code ? (
            <>
              <Text style={styles.code}>{code}</Text>
              <Text style={styles.hint}>
                No celular ou navegador, abra o Jellyfin e va em{'\n'}
                Configuracoes → Quick Connect, e digite este codigo.
              </Text>
            </>
          ) : (
            <Text style={styles.hint}>Gerando codigo...</Text>
          )}
          <View style={styles.row}>
            <Focusable label="Gerar outro codigo" onPress={startQuickConnect} hasTVPreferredFocus />
            <Focusable
              label="Usar usuario e senha"
              variant="ghost"
              onPress={() => setMode('password')}
              style={styles.spaced}
            />
          </View>
        </View>
      ) : (
        <View style={styles.block}>
          <Text style={styles.heading}>Usuario e senha</Text>
          <TextInput
            value={username}
            onChangeText={setUsername}
            placeholder="usuario"
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="next"
            showSoftInputOnFocus
            keyboardUiMode="half-screen"
            auxOptions="title:Usuario do Jellyfin"
            hasTVPreferredFocus
            onSubmitEditing={() => passwordRef.current?.focus()}
            style={styles.input}
            testID="username_input"
          />
          <TextInput
            ref={passwordRef}
            value={password}
            onChangeText={setPassword}
            placeholder="senha"
            placeholderTextColor={colors.textDim}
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
            style={styles.input}
            testID="password_input"
          />
          <View style={styles.row}>
            <Focusable
              label={busy ? 'Entrando...' : 'Entrar'}
              onPress={submitPassword}
              disabled={busy || !username.trim()}
            />
            <Focusable
              label="Voltar ao Quick Connect"
              variant="ghost"
              onPress={() => setMode('quick')}
              style={styles.spaced}
            />
          </View>
        </View>
      )}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Focusable
        label="Trocar de servidor"
        variant="ghost"
        onPress={onChangeServer}
        style={styles.changeServer}
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.xl, paddingVertical: spacing.lg },
  title: { color: colors.text, fontSize: font.title, fontWeight: 'bold' },
  server: { color: colors.textDim, fontSize: font.small, marginTop: spacing.xs },
  disclaimer: {
    color: colors.textDim,
    fontSize: font.small,
    fontStyle: 'italic',
    marginTop: spacing.sm,
  },
  block: { marginTop: spacing.lg },
  heading: { color: colors.text, fontSize: font.heading, fontWeight: '600' },
  code: {
    color: colors.text,
    fontSize: 64,
    fontWeight: 'bold',
    letterSpacing: 8,
    marginVertical: spacing.md,
  },
  hint: { color: colors.textDim, fontSize: font.body, lineHeight: 26, marginBottom: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm },
  spaced: { marginLeft: spacing.md },
  input: {
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: font.heading,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.surfaceAlt,
    marginTop: spacing.sm,
  },
  error: { color: colors.danger, fontSize: font.body, marginTop: spacing.md },
  changeServer: { alignSelf: 'flex-start', marginTop: spacing.xl },
});
