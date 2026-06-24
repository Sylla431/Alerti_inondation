import { useState, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '@/constants/Colors';
import { Fonts } from '@/constants/Typography';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/store/useAppStore';
import type { ChatMessage, ChatSource } from '@/store/types';

const FALLBACK_ERROR_MESSAGE =
  "Je n’ai pas pu accéder à la base de savoirs pour le moment. Réessayez dans un instant, ou consultez directement l’onglet Savoir pour les fiches documentées.";

const SUGGESTIONS = [
  "Quels signes avant l’eau au Niger ?",
  "Où monter quand ça pleut fort dans mon quartier ?",
  "Que faire après une inondation ?",
];

// Greeting detection patterns
const GREETING_PATTERNS = [
  /^(bonjour|bonsoir|salut|hello|hi|hey|coucou|salam|yo|bsr|bjr|wesh)[\s!.,?]*$/i,
  /^(bonjour|bonsoir|salut|hello|hi|hey|coucou|salam)\s+(aminata|tout le monde)[\s!.,?]*$/i,
];

const CONVERSATIONAL_PATTERNS = [
  /^(merci|ok|d'accord|d accord|bien|super|parfait|genial|top|cool|nice)[\s!.,?]*$/i,
  /^(ça va|ca va|comment vas-tu|comment tu vas|tu vas bien)[\s!.,?]*$/i,
  /^(oui|non|ouais|nan|mouais|bof)[\s!.,?]*$/i,
  /^(au revoir|a bientot|à bientôt|bye|ciao|bonne journée|bonne soirée|bonne nuit)[\s!.,?]*$/i,
];

const GREETING_RESPONSES = [
  "Bonjour ! Je suis Aminata, votre guide communautaire sur les inondations en Afrique de l’Ouest. Comment puis-je vous aider aujourd’hui ? Vous pouvez me poser des questions sur les signes avant-coureurs, les zones à risque, ou les conseils de sécurité.",
  "Salut ! Ravie de vous retrouver. Je suis là pour vous orienter sur tout ce qui touche aux inondations dans votre quartier. Quelle est votre question ?",
  "Bonjour et bienvenue ! Aminata à votre service. N’hésitez pas à me poser vos questions sur les risques d’inondation, la prévention ou les gestes à adopter.",
];

const THANKS_RESPONSES = [
  "Je vous en prie ! N’hésitez pas si vous avez d’autres questions sur les inondations, la prévention ou les zones à risque dans votre quartier.",
  "Avec plaisir ! Je reste disponible si vous souhaitez en savoir plus sur les signes précurseurs ou les conseils de sécurité.",
];

const CONVERSATIONAL_RESPONSES = [
  "Je suis là pour vous aider ! Posez-moi une question sur les inondations — signes avant-coureurs, zones à risque, ou conseils de sécurité — et je chercherai dans le savoir communautaire documenté.",
  "N’hésitez pas à me poser une question précise sur les inondations dans votre quartier. Je peux vous informer sur la prévention, les gestes à adopter, ou les retours d’expérience de la communauté.",
];

const FAREWELL_RESPONSES = [
  "Au revoir ! Prenez soin de vous et n’hésitez pas à revenir si vous avez des questions sur les inondations. Restez vigilant !",
  "À bientôt ! Je serai là si vous avez besoin d’informations sur les risques d’inondation. Bonne continuation !",
];

type LocalIntentType = 'greeting' | 'thanks' | 'farewell' | 'conversational' | 'question';

interface LocalIntentResult {
  type: LocalIntentType;
  response?: string;
}

function detectLocalIntent(message: string): LocalIntentResult {
  const trimmed = message.trim();

  for (const pattern of GREETING_PATTERNS) {
    if (pattern.test(trimmed)) {
      const response = GREETING_RESPONSES[Math.floor(Math.random() * GREETING_RESPONSES.length)];
      return { type: 'greeting', response };
    }
  }

  if (/^(au revoir|a bientot|bye|ciao|bonne journ.e|bonne soir.e|bonne nuit)[\s!.,?]*$/i.test(trimmed)) {
    const response = FAREWELL_RESPONSES[Math.floor(Math.random() * FAREWELL_RESPONSES.length)];
    return { type: 'farewell', response };
  }

  if (/^(merci|merci beaucoup|merci bien|je te remercie|je vous remercie)[\s!.,?]*$/i.test(trimmed)) {
    const response = THANKS_RESPONSES[Math.floor(Math.random() * THANKS_RESPONSES.length)];
    return { type: 'thanks', response };
  }

  for (const pattern of CONVERSATIONAL_PATTERNS) {
    if (pattern.test(trimmed)) {
      const response = CONVERSATIONAL_RESPONSES[Math.floor(Math.random() * CONVERSATIONAL_RESPONSES.length)];
      return { type: 'conversational', response };
    }
  }

  return { type: 'question' };
}

function ModelBadge({ model }: { model: string }) {
  return (
    <View style={styles.modelBadge}>
      <Ionicons name="hardware-chip-outline" size={8} color={Colors.textTertiary} />
      <Text style={styles.modelBadgeText}>{model}</Text>
    </View>
  );
}

function GeneratedByBadge({ generatedBy }: { generatedBy: 'ai' | 'local' }) {
  const isAi = generatedBy === 'ai';
  return (
    <View style={[styles.generatedByBadge, isAi ? styles.badgeAI : styles.badgeLocal]}>
      <Ionicons
        name={isAi ? 'sparkles' : 'library-outline'}
        size={10}
        color={isAi ? '#7C3AED' : Colors.textSecondary}
      />
      <Text style={[styles.generatedByText, isAi ? styles.badgeTextAI : styles.badgeTextLocal]}>
        {isAi ? 'IA' : 'Local'}
      </Text>
    </View>
  );
}

export default function OrientationScreen() {
  const insets = useSafeAreaInsets();
  const messages = useAppStore((s) => s.messages);
  const addMessage = useAppStore((s) => s.addMessage);
  const clearMessages = useAppStore((s) => s.clearMessages);
  const profile = useAppStore((s) => s.profile);
  const [input, setInput] = useState('');
  const [searching, setSearching] = useState(false);
  const flatListRef = useRef<FlatList>(null);

  const showSuggestions = useMemo(() => messages.length === 0, [messages.length]);

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const query = (overrideText ?? input).trim();
      if (!query || searching) return;

      const userMessage: ChatMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: query,
        timestamp: new Date().toISOString(),
      };

      // Detect local intent — respond instantly for greetings/conversational messages
      const intent = detectLocalIntent(query);

      // Bug fix #2: Build history BEFORE addMessage to avoid Zustand stale-read
      const historyForApi = messages.slice(-4).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      addMessage(userMessage);
      setInput('');

      if (intent.type !== 'question' && intent.response) {
        const localResponse: ChatMessage = {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: intent.response,
          timestamp: new Date().toISOString(),
          generatedBy: 'local',
        };
        addMessage(localResponse);
        return;
      }

      // Real question — call Edge Function with DB search + Gemini
      setSearching(true);

      try {
        const { data, error } = await supabase.functions.invoke('agent-orientation', {
          body: {
            question: query,
            quartier: profile?.quartier ?? null,
            commune: profile?.commune ?? null, // Bug fix #1: send profile commune
            history: historyForApi,
          },
        });

        // Bug fix #4: better error debug and explicit user message
        if (error) {
          console.error('agent-orientation', error, data);
        }

        if (error || !data) {
          const errorContent = data?.error
            ? `Erreur du service : ${data.error}`
            : FALLBACK_ERROR_MESSAGE;
          const errorMessage: ChatMessage = {
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            content: errorContent,
            timestamp: new Date().toISOString(),
            generatedBy: 'local',
          };
          addMessage(errorMessage);
          return;
        }

        if (data.error) {
          console.error('agent-orientation', data.error);
          const errorMessage: ChatMessage = {
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            content: `Erreur du service : ${data.error}`,
            timestamp: new Date().toISOString(),
            generatedBy: 'local',
          };
          addMessage(errorMessage);
          return;
        }

        const sources: ChatSource[] = Array.isArray(data.sources) ? data.sources : [];

        // Bug fix #3: deduce generatedBy client-side if absent
        const isAi = data.generatedBy === 'ai' || (data.model && data.model !== 'retrieval-only');
        const resolvedGeneratedBy: 'ai' | 'local' = isAi ? 'ai' : 'local';

        const assistantMessage: ChatMessage = {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: data.reply ?? FALLBACK_ERROR_MESSAGE,
          sources: sources.length > 0 ? sources : undefined,
          disclaimer: data.disclaimer ?? undefined,
          model: data.model ?? undefined,
          generatedBy: resolvedGeneratedBy,
          timestamp: new Date().toISOString(),
        };

        addMessage(assistantMessage);
      } catch (err) {
        console.error('agent-orientation catch', err);
        const errorMessage: ChatMessage = {
          id: `error-${Date.now()}`,
          role: 'assistant',
          content: FALLBACK_ERROR_MESSAGE,
          timestamp: new Date().toISOString(),
          generatedBy: 'local',
        };
        addMessage(errorMessage);
      } finally {
        setSearching(false);
      }
    },
    [input, searching, addMessage, profile, messages]
  );

  const handleSuggestionPress = useCallback(
    (suggestion: string) => {
      handleSend(suggestion);
    },
    [handleSend]
  );

  const renderSourceChip = useCallback((source: ChatSource) => {
    const categoryColors: Record<string, string> = {
      signe_precurseur: '#1560c0',
      zone_risque: '#C05515',
      pratique: '#15803D',
      savoir: '#6B21A8',
    };
    const textColor = categoryColors[source.categorie ?? ''] ?? Colors.primary;

    return (
      <TouchableOpacity
        key={source.id}
        style={styles.sourceChip}
        activeOpacity={0.7}
        onPress={() => {
          const details = [
            source.porteur ? `Source : ${source.porteur}` : null,
            source.categorie ? `Catégorie : ${source.categorie}` : null,
            source.source_type ? `Type : ${source.source_type}` : null,
            source.quartier ? `Quartier : ${source.quartier}` : null,
          ].filter(Boolean).join('\n');
          Alert.alert(source.titre, details || 'Savoir communautaire documenté');
        }}
      >
        <View style={[styles.sourceChipDot, { backgroundColor: textColor }]} />
        <View style={styles.sourceChipContent}>
          <Text style={styles.sourceChipTitle} numberOfLines={1}>
            {source.titre}
          </Text>
          <Text style={styles.sourceChipMeta} numberOfLines={1}>
            {[source.porteur, source.source_type].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }, []);

  const renderMessage = useCallback(
    ({ item }: { item: ChatMessage }) => {
      const isUser = item.role === 'user';

      return (
        <View style={[styles.messageBubbleContainer, isUser && styles.messageBubbleContainerUser]}>
          {!isUser && (
            <View style={styles.avatarAminata}>
              <Text style={styles.avatarText}>A</Text>
            </View>
          )}
          <View style={styles.messageContentWrapper}>
            <View
              style={[
                styles.messageBubble,
                isUser ? styles.messageBubbleUser : styles.messageBubbleAssistant,
              ]}
            >
              <Text
                style={[styles.messageText, isUser && styles.messageTextUser]}
                selectable
              >
                {item.content}
              </Text>
              {!isUser && (
                <View style={styles.badgeRow}>
                  {item.generatedBy && (
                    <GeneratedByBadge generatedBy={item.generatedBy} />
                  )}
                  {item.model && <ModelBadge model={item.model} />}
                </View>
              )}
            </View>

            {/* Bug fix #5: retrieval-only mode banner */}
            {!isUser && item.model === 'retrieval-only' && (
              <View style={styles.retrievalBanner}>
                <Ionicons name="information-circle-outline" size={13} color="#92400E" />
                <Text style={styles.retrievalBannerText}>
                  Mode recherche seule — déployez agent-orientation avec GEMINI_API_KEY pour des réponses formulées par IA.
                </Text>
              </View>
            )}

            {/* Source chips - horizontal scroll */}
            {!isUser && item.sources && item.sources.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flexGrow: 0 }}
                contentContainerStyle={styles.sourcesScrollContent}
              >
                {item.sources.map((src) => renderSourceChip(src))}
              </ScrollView>
            )}

            {/* Disclaimer text */}
            {!isUser && item.disclaimer && (
              <Text style={styles.disclaimerInline}>{item.disclaimer}</Text>
            )}
          </View>
        </View>
      );
    },
    [renderSourceChip]
  );

  const renderTypingIndicator = useCallback(() => {
    if (!searching) return null;
    return (
      <View style={styles.typingContainer}>
        <View style={styles.avatarAminata}>
          <Text style={styles.avatarText}>A</Text>
        </View>
        <View style={styles.typingBubble}>
          <View style={styles.typingDots}>
            <View style={[styles.typingDot, styles.typingDot1]} />
            <View style={[styles.typingDot, styles.typingDot2]} />
            <View style={[styles.typingDot, styles.typingDot3]} />
          </View>
          <Text style={styles.typingText}>Aminata recherche...</Text>
        </View>
      </View>
    );
  }, [searching]);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={styles.headerAvatarRow}>
            <View style={styles.headerAvatar}>
              <Ionicons name="person" size={18} color={Colors.white} />
            </View>
            <View style={styles.headerTextBlock}>
              <Text style={styles.headerTitle}>Aminata — Agent Orientation</Text>
              <Text style={styles.headerSubtitle}>
                Spécialiste inondations · Afrique de l{"'"}Ouest & Sahel
              </Text>
            </View>
          </View>
          {messages.length > 0 && (
            <TouchableOpacity onPress={clearMessages} activeOpacity={0.7} style={styles.clearBtn}>
              <Ionicons name="trash-outline" size={18} color={Colors.white} />
            </TouchableOpacity>
          )}
        </View>
        <View style={styles.headerBanner}>
          <Ionicons name="sparkles-outline" size={14} color={Colors.white} />
          <Text style={styles.headerBannerText}>
            Aminata — savoir communautaire documenté · formulation Gemini · sources citées
          </Text>
        </View>
      </View>

      {/* Messages */}
      <FlatList
        ref={flatListRef}
        data={messages}
        keyExtractor={(item) => item.id}
        renderItem={renderMessage}
        contentContainerStyle={styles.messageList}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
        ListFooterComponent={renderTypingIndicator}
        ListEmptyComponent={
          <View style={styles.welcomeContainer}>
            <View style={styles.welcomeAvatarLarge}>
              <Text style={styles.welcomeAvatarLetter}>A</Text>
            </View>
            <Text style={styles.welcomeTitle}>Bonjour, je suis Aminata</Text>
            <Text style={styles.welcomeText}>
              Je vous aide à trouver des informations sur les inondations dans votre quartier, basées sur le savoir communautaire documenté et formulées par Gemini.
            </Text>
            {showSuggestions && (
              <View style={styles.suggestionsContainer}>
                <Text style={styles.suggestionsLabel}>Essayez une question :</Text>
                {SUGGESTIONS.map((suggestion) => (
                  <TouchableOpacity
                    key={suggestion}
                    style={styles.suggestionChip}
                    onPress={() => handleSuggestionPress(suggestion)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="chatbubble-ellipses-outline" size={14} color={Colors.primary} />
                    <Text style={styles.suggestionText}>{suggestion}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        }
      />

      {/* Disclaimer bar */}
      <View style={styles.disclaimerBar}>
        <Ionicons name="warning-outline" size={13} color={Colors.alert} />
        <Text style={styles.disclaimerBarText}>
          En urgence : onglet SOS ou protection civile (18)
        </Text>
      </View>

      {/* Input area */}
      <View style={[styles.inputContainer, { paddingBottom: Math.max(insets.bottom, 8) + 4 }]}>
        <TextInput
          style={styles.textInput}
          placeholder="Posez votre question à Aminata..."
          placeholderTextColor={Colors.textTertiary}
          value={input}
          onChangeText={setInput}
          multiline
          maxLength={500}
          onSubmitEditing={() => handleSend()}
          returnKeyType="send"
        />
        <TouchableOpacity
          style={[styles.sendButton, (!input.trim() || searching) && styles.sendButtonDisabled]}
          onPress={() => handleSend()}
          disabled={!input.trim() || searching}
          activeOpacity={0.7}
        >
          <Ionicons name="send" size={18} color={Colors.white} />
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  // Header
  header: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 0,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingBottom: 10,
  },
  headerAvatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  headerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.25)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTextBlock: {
    flex: 1,
  },
  headerTitle: {
    fontFamily: Fonts.bold,
    fontSize: 16,
    color: Colors.white,
  },
  headerSubtitle: {
    fontFamily: Fonts.regular,
    fontSize: 11,
    color: 'rgba(255,255,255,0.8)',
    marginTop: 2,
  },
  clearBtn: {
    padding: 8,
    marginLeft: 8,
  },
  headerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.15)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    marginBottom: 10,
  },
  headerBannerText: {
    fontFamily: Fonts.medium,
    fontSize: 11,
    color: Colors.white,
    flex: 1,
  },
  // Messages
  messageList: {
    padding: 16,
    gap: 16,
    flexGrow: 1,
  },
  messageBubbleContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    maxWidth: '88%',
  },
  messageBubbleContainerUser: {
    alignSelf: 'flex-end',
    flexDirection: 'row-reverse',
    maxWidth: '80%',
  },
  messageContentWrapper: {
    flex: 1,
    gap: 8,
  },
  avatarAminata: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    fontFamily: Fonts.bold,
    fontSize: 14,
    color: Colors.white,
  },
  messageBubble: {
    borderRadius: 18,
    padding: 12,
    paddingHorizontal: 14,
  },
  messageBubbleUser: {
    backgroundColor: Colors.primary,
    borderBottomRightRadius: 4,
  },
  messageBubbleAssistant: {
    backgroundColor: Colors.white,
    borderBottomLeftRadius: 4,
    boxShadow: '0 2px 8px rgba(15, 25, 51, 0.06)',
    ...Platform.select({ android: { elevation: 2 } as object, default: {} }),
  },
  messageText: {
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.text,
    lineHeight: 21,
  },
  messageTextUser: {
    color: Colors.white,
  },
  // Badges row
  badgeRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginTop: 6,
    gap: 6,
  },
  generatedByBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 10,
  },
  badgeAI: {
    backgroundColor: '#EDE9FE',
  },
  badgeLocal: {
    backgroundColor: '#F0F3F9',
  },
  generatedByText: {
    fontFamily: Fonts.semiBold,
    fontSize: 9,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  badgeTextAI: {
    color: '#7C3AED',
  },
  badgeTextLocal: {
    color: Colors.textSecondary,
  },
  // Model badge
  modelBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: '#F0F3F9',
  },
  modelBadgeText: {
    fontFamily: Fonts.regular,
    fontSize: 8,
    color: Colors.textTertiary,
    letterSpacing: 0.2,
  },
  // Source chips (horizontal scroll)
  sourcesScrollContent: {
    gap: 8,
    paddingRight: 4,
  },
  sourceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.white,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    borderCurve: 'continuous',
    minWidth: 160,
    maxWidth: 240,
    boxShadow: '0 1px 4px rgba(15, 25, 51, 0.04)',
    ...Platform.select({ android: { elevation: 1 } as object, default: {} }),
  },
  sourceChipDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  sourceChipContent: {
    flex: 1,
    gap: 2,
  },
  sourceChipTitle: {
    fontFamily: Fonts.semiBold,
    fontSize: 12,
    color: Colors.text,
    lineHeight: 16,
  },
  sourceChipMeta: {
    fontFamily: Fonts.regular,
    fontSize: 10,
    color: Colors.textSecondary,
  },
  // Retrieval-only banner (orange, discreet)
  retrievalBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  retrievalBannerText: {
    fontFamily: Fonts.regular,
    fontSize: 11,
    color: '#92400E',
    lineHeight: 15,
    flex: 1,
  },
  // Disclaimer inline (under sources)
  disclaimerInline: {
    fontFamily: Fonts.regular,
    fontSize: 11,
    color: Colors.textTertiary,
    lineHeight: 15,
    paddingLeft: 2,
  },
  // Typing indicator
  typingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
  },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.white,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderBottomLeftRadius: 4,
    boxShadow: '0 2px 8px rgba(15, 25, 51, 0.06)',
    ...Platform.select({ android: { elevation: 1 } as object, default: {} }),
  },
  typingDots: {
    flexDirection: 'row',
    gap: 3,
    alignItems: 'center',
  },
  typingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.primary,
    opacity: 0.4,
  },
  typingDot1: {
    opacity: 0.8,
  },
  typingDot2: {
    opacity: 0.5,
  },
  typingDot3: {
    opacity: 0.3,
  },
  typingText: {
    fontFamily: Fonts.medium,
    fontSize: 12,
    color: Colors.textSecondary,
  },
  // Welcome
  welcomeContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  welcomeAvatarLarge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    boxShadow: '0 4px 16px rgba(31, 121, 235, 0.3)',
  },
  welcomeAvatarLetter: {
    fontFamily: Fonts.bold,
    fontSize: 28,
    color: Colors.white,
  },
  welcomeTitle: {
    fontFamily: Fonts.semiBold,
    fontSize: 18,
    color: Colors.text,
    textAlign: 'center',
    marginTop: 4,
  },
  welcomeText: {
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 300,
  },
  suggestionsContainer: {
    marginTop: 20,
    gap: 8,
    width: '100%',
    maxWidth: 340,
  },
  suggestionsLabel: {
    fontFamily: Fonts.medium,
    fontSize: 12,
    color: Colors.textTertiary,
    marginBottom: 4,
  },
  suggestionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.white,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    borderCurve: 'continuous',
    boxShadow: '0 1px 4px rgba(15, 25, 51, 0.04)',
  },
  suggestionText: {
    fontFamily: Fonts.regular,
    fontSize: 13,
    color: Colors.text,
    flex: 1,
  },
  // Disclaimer bar
  disclaimerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 16,
    backgroundColor: '#FEF8F0',
    borderTopWidth: 1,
    borderTopColor: '#FDE8D0',
  },
  disclaimerBarText: {
    fontFamily: Fonts.medium,
    fontSize: 11,
    color: Colors.alert,
  },
  // Input
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingTop: 10,
    gap: 8,
    backgroundColor: Colors.white,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  textInput: {
    flex: 1,
    backgroundColor: Colors.background,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.text,
    maxHeight: 100,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  sendButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: Colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    boxShadow: '0 2px 8px rgba(31, 121, 235, 0.3)',
  },
  sendButtonDisabled: {
    backgroundColor: Colors.textTertiary,
    boxShadow: 'none',
  },
});
