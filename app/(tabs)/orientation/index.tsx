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
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '@/constants/Colors';
import { Fonts } from '@/constants/Typography';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/store/useAppStore';
import type { ChatMessage, ChatSource } from '@/store/types';

interface KnowledgeFiche {
  id: string;
  titre: string;
  contenu: string | null;
  categorie: string | null;
  porteur: string | null;
  source_type: string | null;
  quartier: string | null;
}

interface ConseilRow {
  type: string;
  description: string | null;
  contenu: string | null;
}

interface EdgeFunctionResponse {
  reply: string;
  sources: ChatSource[];
  generatedBy: 'ai' | 'local';
}

function extractKeywords(question: string): string[] {
  return question
    .toLowerCase()
    .split(/[\s,;.!?']+/)
    .filter((w) => w.length > 3);
}

function detectIntention(question: string): string {
  const lower = question.toLowerCase();
  if (lower.includes('pendant') || lower.includes('maintenant')) {
    return '%evacuation%';
  }
  if (lower.includes('après') || lower.includes('apres') || lower.includes('aprés')) {
    return '%apres%';
  }
  return '%prevention%';
}

function scoreFiche(fiche: KnowledgeFiche, keywords: string[], userQuartier: string | null): number {
  let score = 0;
  if (userQuartier && fiche.quartier && fiche.quartier.toLowerCase().includes(userQuartier.toLowerCase())) {
    score += 5;
  }
  const searchable = `${fiche.titre ?? ''} ${fiche.contenu ?? ''}`.toLowerCase();
  for (const kw of keywords) {
    if (searchable.includes(kw)) {
      score += 2;
    }
  }
  return score;
}

async function askAminataViaEdgeFunction(
  question: string,
  quartier: string | null
): Promise<EdgeFunctionResponse> {
  const { data: { session } } = await supabase.auth.getSession();
  const accessToken = session?.access_token;

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

  const response = await fetch(`${supabaseUrl}/functions/v1/agent-orientation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${accessToken ?? anonKey}`,
      'apikey': anonKey ?? '',
    },
    body: JSON.stringify({ question, quartier }),
  });

  if (!response.ok) {
    const errorData = await response.text();
    throw new Error(`Edge function error ${response.status}: ${errorData}`);
  }

  const data = await response.json();
  return {
    reply: data.reply,
    sources: data.sources ?? [],
    generatedBy: data.generatedBy ?? 'local',
  };
}

async function askAminataLocal(
  question: string,
  quartier: string | null
): Promise<{ reply: string; sources: ChatSource[]; generatedBy: 'local' }> {
  const keywords = extractKeywords(question);

  // Query community_knowledge (validated only)
  let knowledgeQuery = supabase
    .from('community_knowledge')
    .select('id, titre, contenu, categorie, porteur, source_type, quartier')
    .eq('validated', true)
    .limit(20);

  if (quartier) {
    knowledgeQuery = knowledgeQuery.or(`quartier.ilike.%${quartier}%,quartier.is.null`);
  }

  const { data: fiches, error: fichesError } = await knowledgeQuery;

  if (fichesError) {
    throw new Error(fichesError.message);
  }

  const allFiches = (fiches ?? []) as KnowledgeFiche[];

  // Score and rank fiches
  const scored = allFiches.map((f) => ({
    fiche: f,
    score: scoreFiche(f, keywords, quartier),
  }));
  scored.sort((a, b) => b.score - a.score);
  const top5 = scored.slice(0, 5).filter((s) => s.score > 0);

  // Query conseils based on detected intention
  const intentionFilter = detectIntention(question);
  const { data: conseils } = await supabase
    .from('conseils')
    .select('type, description, contenu')
    .ilike('type', intentionFilter)
    .limit(3);

  const conseilsList = (conseils ?? []) as ConseilRow[];

  // Build response
  if (top5.length === 0 && conseilsList.length === 0) {
    return {
      reply:
        "Je n'ai pas encore de savoir documenté sur ce sujet pour votre quartier. Vous pouvez partager votre expérience dans l'onglet Savoir ou lancer un signalement SOS si c'est urgent.",
      sources: [],
      generatedBy: 'local',
    };
  }

  let reply = 'Voici ce que la communauté a documenté sur votre question :\n\n';

  if (top5.length > 0) {
    top5.forEach(({ fiche }) => {
      const porteurLabel = fiche.porteur ?? 'Communauté';
      const sourceLabel = fiche.source_type ?? 'savoir';
      const contenuText = fiche.contenu ?? '';
      reply += `• ${fiche.titre} (${porteurLabel}, ${sourceLabel}) : ${contenuText}\n\n`;
    });
  }

  if (conseilsList.length > 0) {
    reply += 'Conseils pratiques :\n';
    conseilsList.forEach((c) => {
      const text = c.description ?? c.contenu ?? '';
      reply += `• ${text}\n`;
    });
    reply += '\n';
  }

  if (top5.length > 0) {
    reply += 'Sources communautaires : ';
    reply += top5.map(({ fiche }) => fiche.titre).join(' | ');
  }

  const sources: ChatSource[] = top5.map(({ fiche }) => ({
    id: fiche.id,
    titre: fiche.titre,
    porteur: fiche.porteur,
    categorie: fiche.categorie,
    source_type: fiche.source_type,
    quartier: fiche.quartier,
  }));

  return { reply, sources, generatedBy: 'local' };
}

async function askAminata(
  question: string,
  quartier: string | null
): Promise<{ reply: string; sources: ChatSource[]; generatedBy: 'ai' | 'local' }> {
  // Try Edge Function first (Gemini-powered)
  try {
    const result = await askAminataViaEdgeFunction(question, quartier);
    return result;
  } catch {
    // Silent fallback to local logic on any error
    return askAminataLocal(question, quartier);
  }
}

const SUGGESTIONS = [
  'Quels signes avant l’eau au Niger ?',
  'Où monter quand ça pleut fort dans mon quartier ?',
  'Que faire après une inondation ?',
];

function GeneratedByBadge({ generatedBy }: { generatedBy: 'ai' | 'local' }) {
  const isAI = generatedBy === 'ai';
  return (
    <View style={[styles.generatedByBadge, isAI ? styles.badgeAI : styles.badgeLocal]}>
      <Ionicons
        name={isAI ? 'sparkles' : 'library-outline'}
        size={10}
        color={isAI ? '#7C3AED' : Colors.textSecondary}
      />
      <Text style={[styles.generatedByText, isAI ? styles.badgeTextAI : styles.badgeTextLocal]}>
        {isAI ? 'IA' : 'Local'}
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

      addMessage(userMessage);
      setInput('');
      setSearching(true);

      try {
        // Get user quartier from profile
        let userQuartier: string | null = profile?.quartier ?? null;

        // If no profile quartier, try fetching from Supabase
        if (!userQuartier) {
          const { data: { user } } = await supabase.auth.getUser();
          if (user) {
            const { data: profileData } = await supabase
              .from('profiles')
              .select('quartier')
              .eq('id', user.id)
              .single();
            userQuartier = profileData?.quartier ?? null;
          }
        }

        const { reply, sources, generatedBy } = await askAminata(query, userQuartier);

        const assistantMessage: ChatMessage = {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: reply,
          sources: sources.length > 0 ? sources : undefined,
          generatedBy,
          timestamp: new Date().toISOString(),
        };

        addMessage(assistantMessage);
      } catch {
        const errorMessage: ChatMessage = {
          id: `error-${Date.now()}`,
          role: 'assistant',
          content:
            'Désolée, une erreur est survenue lors de la recherche. Veuillez réessayer.',
          timestamp: new Date().toISOString(),
          generatedBy: 'local',
        };
        addMessage(errorMessage);
      } finally {
        setSearching(false);
      }
    },
    [input, searching, addMessage, profile]
  );

  const handleSuggestionPress = useCallback(
    (suggestion: string) => {
      handleSend(suggestion);
    },
    [handleSend]
  );

  const renderSourceCard = useCallback((source: ChatSource) => {
    const categoryColors: Record<string, string> = {
      signe_precurseur: '#E8F4FD',
      zone_risque: '#FEF3E8',
      pratique: '#E8FDF0',
      savoir: '#F0E8FD',
    };
    const categoryTextColors: Record<string, string> = {
      signe_precurseur: '#1560c0',
      zone_risque: '#C05515',
      pratique: '#15803D',
      savoir: '#6B21A8',
    };
    const bgColor = categoryColors[source.categorie ?? ''] ?? '#F4F7FB';
    const textColor = categoryTextColors[source.categorie ?? ''] ?? Colors.primary;

    return (
      <View key={source.id} style={[styles.sourceCard, { backgroundColor: bgColor }]}>
        <View style={styles.sourceCardHeader}>
          <Text style={[styles.sourceCardTitle, { color: textColor }]} numberOfLines={2}>
            {source.titre}
          </Text>
          {source.categorie && (
            <View style={[styles.sourceBadge, { backgroundColor: `${textColor}18` }]}>
              <Text style={[styles.sourceBadgeText, { color: textColor }]}>
                {source.categorie.replace('_', ' ')}
              </Text>
            </View>
          )}
        </View>
        {source.porteur && (
          <Text style={styles.sourceCardPorteur} numberOfLines={1}>
            {source.porteur}
          </Text>
        )}
      </View>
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
              {!isUser && item.generatedBy && (
                <View style={styles.badgeRow}>
                  <GeneratedByBadge generatedBy={item.generatedBy} />
                </View>
              )}
            </View>
            {!isUser && item.sources && item.sources.length > 0 && (
              <View style={styles.sourcesGrid}>
                {item.sources.map((src) => renderSourceCard(src))}
              </View>
            )}
          </View>
        </View>
      );
    },
    [renderSourceCard]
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
                Spécialiste inondations · Afrique de l{"'"}Ouest & Sahel · savoir communautaire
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
          <Ionicons name="information-circle-outline" size={14} color={Colors.white} />
          <Text style={styles.headerBannerText}>
            Réponses ancrées dans le savoir local documenté — pas une prévision météo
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
              Je vous aide à trouver des informations sur les inondations dans votre quartier, basées sur le savoir communautaire documenté.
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

      {/* Disclaimer */}
      <View style={styles.disclaimerBar}>
        <Ionicons name="warning-outline" size={13} color={Colors.alert} />
        <Text style={styles.disclaimerText}>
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
  // Generated By badge
  badgeRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 6,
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
  // Source cards
  sourcesGrid: {
    gap: 6,
  },
  sourceCard: {
    borderRadius: 10,
    padding: 10,
    borderCurve: 'continuous',
  },
  sourceCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  sourceCardTitle: {
    fontFamily: Fonts.semiBold,
    fontSize: 12,
    flex: 1,
    lineHeight: 16,
  },
  sourceBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  sourceBadgeText: {
    fontFamily: Fonts.medium,
    fontSize: 9,
    textTransform: 'uppercase',
  },
  sourceCardPorteur: {
    fontFamily: Fonts.regular,
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 4,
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
  // Disclaimer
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
  disclaimerText: {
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
