import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TextInput } from '@amazon-devices/react-native-kepler';

import { checkServer } from '../api/auth';
import { Focusable } from '../components/Focusable';
import { say } from '../debug/log';
import { useSession } from '../store/session';
import { colors, font, spacing } from '../theme';

type Props = { onDone: () => void };

/**
 * Atalho de desenvolvimento: preenche o campo sem depender do teclado da TV.
 * Serve para separar dois riscos - se o IME nao funcionar, o resto do login
 * ainda pode ser testado. Remover quando o teclado estiver validado.
 */
const DEV_SERVER = '192.168.15.7:8096';

/**
 * Primeira tela: endereco do servidor.
 *
 * Tambem serve de teste do teclado na tela do Vega - e o unico ponto do app onde
 * digitar e inevitavel. O TextInput vem de @amazon-devices/react-native-kepler
 * (nao de react-native), que traz as props de IME especificas da plataforma.
 */
export const ServerSetup = ({ onDone }: Props) => {
  const savedUrl = useSession(s => s.serverUrl);
  const setServerUrl = useSession(s => s.setServerUrl);

  const [value, setValue] = useState(savedUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<string | null>(null);
  const inputRef = useRef<any>(null);

  const connect = useCallback(async () => {
    setBusy(true);
    setError(null);
    setFound(null);
    try {
      const info = await checkServer(value);
      setFound(`${info.name} — Jellyfin ${info.version}`);
      await setServerUrl(info.url);
      say(`servidor salvo: ${info.url}`);
      onDone();
    } catch (err: any) {
      const msg = String(err?.message ?? err);
      say(`falha ao conectar: ${msg}`);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }, [value, setServerUrl, onDone]);

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Conectar ao Jellyfin</Text>
      <Text style={styles.hint}>
        Endereco do servidor na sua rede. Pode ser so IP e porta.
      </Text>

      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={setValue}
        placeholder="192.168.15.7:8096"
        placeholderTextColor={colors.textDim}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="done"
        showSoftInputOnFocus
        // Props exclusivas do Kepler. 'floating' nao e suportado no Vega.
        keyboardUiMode="half-screen"
        auxOptions="title:Endereco do servidor Jellyfin"
        hasTVPreferredFocus
        onSubmitEditing={() => {
          inputRef.current?.blur();
          void connect();
        }}
        style={styles.input}
        testID="server_url_input"
      />

      <View style={styles.row}>
        <Focusable
          label={busy ? 'Conectando...' : 'Conectar'}
          onPress={connect}
          disabled={busy || value.trim().length === 0}
          style={styles.button}
          testID="connect_button"
        />
        <Focusable
          label={`Usar ${DEV_SERVER}`}
          variant="ghost"
          onPress={() => setValue(DEV_SERVER)}
          style={styles.spaced}
          testID="dev_server_button"
        />
      </View>

      {found ? <Text style={styles.ok}>{found}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
  },
  title: { color: colors.text, fontSize: font.title, fontWeight: 'bold' },
  hint: {
    color: colors.textDim,
    fontSize: font.body,
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  input: {
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: font.heading,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.surfaceAlt,
    marginBottom: spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center' },
  button: { minWidth: 200 },
  spaced: { marginLeft: spacing.md },
  ok: { color: colors.ok, fontSize: font.body, marginTop: spacing.md },
  error: { color: colors.danger, fontSize: font.body, marginTop: spacing.md },
});
