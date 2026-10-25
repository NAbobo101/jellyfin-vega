import React, { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { TextInput } from '@amazon-devices/react-native-kepler';

import { checkServer } from '../api/auth';
import { AuthLayout, authStyles } from '../components/AuthLayout';
import { Focusable } from '../components/Focusable';
import { say } from '../debug/log';
import { useSession } from '../store/session';
import { colors } from '../theme';

type Props = { onDone: () => void };

/**
 * Primeira tela: endereco do servidor.
 *
 * E o unico ponto do app onde digitar e inevitavel. O TextInput vem de
 * @amazon-devices/react-native-kepler (nao de react-native), que traz as props
 * de IME especificas da plataforma.
 *
 * O botao de atalho com o IP do servidor de desenvolvimento saiu: servia para
 * testar o login antes de o teclado da TV estar validado, e o teclado ja foi.
 * O endereco salvo continua vindo preenchido.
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
    <AuthLayout
      title="Conectar ao servidor"
      subtitle="Endereço do Jellyfin na sua rede. Pode ser só IP e porta.">
      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={setValue}
        placeholder="192.168.0.10:8096"
        placeholderTextColor={colors.textFaint}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="done"
        showSoftInputOnFocus
        // Props exclusivas do Kepler. 'floating' nao e suportado no Vega.
        keyboardUiMode="half-screen"
        auxOptions="title:Endereço do servidor Jellyfin"
        hasTVPreferredFocus
        onSubmitEditing={() => {
          inputRef.current?.blur();
          void connect();
        }}
        style={authStyles.input}
        testID="server_url_input"
      />

      <View style={authStyles.row}>
        <Focusable
          label={busy ? 'Conectando…' : 'Conectar'}
          icon="server"
          variant="primary"
          onPress={connect}
          disabled={busy || value.trim().length === 0}
          testID="connect_button"
        />
      </View>

      {found ? <Text style={authStyles.ok}>{found}</Text> : null}
      {error ? <Text style={authStyles.error}>{error}</Text> : null}
    </AuthLayout>
  );
};
