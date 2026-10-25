import React, { memo, useCallback, useContext, useRef } from 'react';
import { Animated, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TVFocusGuideView } from '@amazon-devices/react-native-kepler';

import { bestQuality, kindOf, tmdbSized, type OnDemandCard as Card } from '../api/onDemand';
import { say } from '../debug/log';
import { FocusScope, noteFocus } from '../hooks/useFocusMemory';
import { useFocusScale } from '../hooks/useFocusScale';
import { colors, font, radius, spacing } from '../theme';
import { CARD, CARD_GAP, cardBlockHeight } from './Poster';

const SIZE = CARD.portrait;
/** Mesma folga do Row.tsx: o cartao focado cresce sem ser cortado. */
const FOCUS_ROOM = spacing.sm + 2;

const PEDIDO_LABEL = { preparando: 'Preparando', pronto: 'Pronto', erro: 'Erro' } as const;

type CardProps = {
  card: Card;
  index: number;
  onPress: (card: Card) => void;
};

/**
 * Cartao de um titulo FORA da biblioteca. Mesmo tamanho e foco do Poster, mas o
 * dado e o da API sob demanda (nao um BaseItemDto) e a imagem e externa.
 */
const OnDemandCardView = ({ card, index, onPress }: CardProps) => {
  const pressRef = useRef<View>(null);
  const scope = useContext(FocusScope);
  const isSeries = kindOf(card) === 'serie';
  const notify = useCallback(() => {
    noteFocus(scope, pressRef.current);
    say(`busca: foco sob demanda ${index} ${isSeries ? 'serie' : 'filme'}`);
  }, [scope, index, isSeries]);
  const { focused, scale, handleFocus, handleBlur } = useFocusScale(notify);

  const uri = tmdbSized(card.poster, 'w185');
  const subtitle = [card.ano, bestQuality(card.qualidades)].filter(Boolean).join(' · ') || null;

  return (
    <Pressable
      ref={pressRef}
      role="button"
      onPress={() => onPress(card)}
      onFocus={handleFocus}
      onBlur={handleBlur}
      style={{ width: SIZE.width, height: cardBlockHeight('portrait'), marginRight: CARD_GAP }}>
      <Animated.View
        style={[
          styles.art,
          { width: SIZE.width, height: SIZE.height, transform: [{ scale }] },
          focused && styles.artFocused,
        ]}>
        {uri ? (
          <Image source={{ uri }} style={styles.image} resizeMode="cover" />
        ) : (
          <View style={[styles.image, styles.placeholder]}>
            <Text style={styles.placeholderText} numberOfLines={3}>
              {card.nome}
            </Text>
          </View>
        )}
        {isSeries ? (
          <View style={styles.seriesBadge}>
            <Text style={styles.badgeText}>Série</Text>
          </View>
        ) : null}
        {card.pedido ? (
          <View style={[styles.stateBadge, card.pedido === 'erro' && styles.stateBadgeError]}>
            <Text style={styles.badgeText}>{PEDIDO_LABEL[card.pedido] ?? card.pedido}</Text>
          </View>
        ) : null}
      </Animated.View>
      <Text style={[styles.title, focused && styles.titleFocused]} numberOfLines={1}>
        {card.nome}
      </Text>
      {subtitle ? (
        <Text style={styles.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
};

export const OnDemandCard = memo(OnDemandCardView);

type RowProps = {
  title: string;
  cards: Card[];
  onSelect: (card: Card) => void;
};

/**
 * Linha dos cartoes sob demanda. Sao no maximo 24 (a API corta), entao um
 * ScrollView simples monta todos: nada de cartao desmontado sem foco, o
 * problema que o Row.tsx contorna no FlashList.
 */
const OnDemandRowView = ({ title, cards, onSelect }: RowProps) => {
  if (cards.length === 0) return null;
  return (
    <View style={styles.block}>
      <Text style={styles.rowTitle}>{title}</Text>
      <TVFocusGuideView
        autoFocus
        trapFocusRight
        style={[styles.guide, { height: cardBlockHeight('portrait') + FOCUS_ROOM * 2 }]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.content}>
          {cards.map((card, i) => (
            <OnDemandCard key={`${kindOf(card)}:${card.imdb}`} card={card} index={i} onPress={onSelect} />
          ))}
        </ScrollView>
      </TVFocusGuideView>
    </View>
  );
};

export const OnDemandRow = memo(OnDemandRowView);

const styles = StyleSheet.create({
  block: { marginBottom: spacing.sm },
  rowTitle: {
    color: colors.text,
    fontSize: font.heading,
    fontWeight: '600',
    marginBottom: spacing.xs,
  },
  guide: { marginLeft: -FOCUS_ROOM, marginRight: -spacing.xl },
  content: { paddingHorizontal: FOCUS_ROOM, paddingVertical: FOCUS_ROOM },
  art: {
    borderRadius: radius.card,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  artFocused: { borderColor: colors.focus },
  image: { width: '100%', height: '100%' },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.sm,
    backgroundColor: colors.surfaceAlt,
  },
  placeholderText: { color: colors.textDim, fontSize: font.small, textAlign: 'center' },
  seriesBadge: {
    position: 'absolute',
    top: spacing.xs + 2,
    left: spacing.xs + 2,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    backgroundColor: colors.accentAlt,
  },
  stateBadge: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingVertical: 2,
    alignItems: 'center',
    backgroundColor: 'rgba(0,164,220,0.85)',
  },
  stateBadgeError: { backgroundColor: 'rgba(224,82,82,0.9)' },
  badgeText: { color: '#ffffff', fontSize: font.tiny, fontWeight: '700', lineHeight: 13 },
  title: {
    color: colors.textDim,
    fontSize: font.small,
    fontWeight: '500',
    marginTop: spacing.sm,
    lineHeight: 16,
  },
  titleFocused: { color: colors.text },
  subtitle: { color: colors.textFaint, fontSize: font.tiny + 1, lineHeight: 15 },
});
