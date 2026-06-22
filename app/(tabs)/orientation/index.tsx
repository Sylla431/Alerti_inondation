import { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '@/constants/Colors';
import { Fonts } from '@/constants/Typography';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/store/useAppStore';
import type { ChatMessage } from '@/store/types';

export default function OrientationScreen() {
  const insets = useSafeAreaInsets();
  const messages = useAppStore((s) => s.messages);
  const addMessage = useAppStore((s) => s.addMessage);
  const clearMessages = useAppStore((s) => s.clearMessages);
  const profile = useAppStore((s) => s.profile);
  const [input, setInput] = useState('');
  const [searching, setSearching] = useState(false);
  const flatListRef = useRef<FlatList>(null);

  const handleSend = useCallback(async () => {
    const query = input.trim();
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
      // Search in community_knowledge and conseils using ILIKE
      const quartierFilter = profile?.quartier;
      const searchTerm = `%${query}%`;

      const [knowledgeRes, conseilsRes] = await Promise.all([
        supabase
          .from('community_knowledge')
          .select('titre, description, type, quartier')
          .or(`titre.ilike.${searchTerm},description.ilike.${searchTerm}`)
          .limit(5),
        supabase
          .from('conseils')
          .select('titre, contenu, type')
          .or(`titre.ilike.${searchTerm},contenu.ilike.${searchTerm}`)
          .limit(5),
      ]);

      const sources: { titre: string; type: string }[] = [];
      let responseText = '';

      const knowledge = knowledgeRes.data ?? [];
      const conseils = conseilsRes.data ?? [];

      if (knowledge.length === 0 && conseils.length === 0) {
        responseText = `Je n'ai pas trouve d'informations specifiques sur "${query}" dans notre base de donnees communautaire. Essayez de reformuler votre question ou de chercher par quartier.`;
      } else {
        responseText = `Voici ce que j'ai trouve concernant "${query}" :\n\n`;

        if (knowledge.length > 0) {
          responseText += '--- Savoirs communautaires ---\n';
          knowledge.forEach((k) => {
            responseText += `\n• ${k.titre}`;
            if (k.description) responseText += `\n  ${k.description}`;
            if (k.quartier) responseText += ` (${k.quartier})`;
            sources.push({ titre: k.titre, type: k.type ?? 'savoir' });
          });
          responseText += '\n\n';
        }

        if (conseils.length > 0) {
          responseText += '--- Conseils ---\n';
          conseils.forEach((c) => {
            responseText += `\n• ${c.titre}\n  ${c.contenu}`;
            sources.push({ titre: c.titre, type: c.type ?? 'conseil' });
          });
        }

        if (quartierFilter) {
          responseText += `\n\n(Recherche effectuee pour : ${quartierFilter})`;
        }
      }

      const assistantMessage: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        content: responseText,
        sources: sources.length > 0 ? sources : undefined,
        timestamp: new Date().toISOString(),
      };

      addMessage(assistantMessage);
    } catch {
      const errorMessage: ChatMessage = {
        id: `error-${Date.now()}`,
        role: 'assistant',
        content: 'Desole, une erreur est survenue lors de la recherche. Veuillez reessayer.',
        timestamp: new Date().toISOString(),
      };
      addMessage(errorMessage);
    } finally {
      setSearching(false);
    }
  }, [input, searching, addMessage, profile]);

  const renderMessage = useCallback(({ item }: { item: ChatMessage }) => {
    const isUser = item.role === 'user';

    return (
      <View style={[styles.messageBubbleContainer, isUser && styles.messageBubbleContainerUser]}>
        {!isUser && (
          <View style={styles.avatarAssistant}>
            <Ionicons name="compass" size={18} color={Colors.primary} />
          </View>
        )}
        <View style={[styles.messageBubble, isUser ? styles.messageBubbleUser : styles.messageBubbleAssistant]}>
          <Text style={[styles.messageText, isUser && styles.messageTextUser]} selectable>
            {item.content}
          </Text>
          {item.sources && item.sources.length > 0 && (
            <View style={styles.sourcesContainer}>
              <Text style={styles.sourcesTitle}>Sources :</Text>
              {item.sources.map((src, i) => (
                <View key={i} style={styles.sourceChip}>
                  <Ionicons
                    name={src.type === 'conseil' ? 'bulb' : 'book'}
                    size={11}
                    color={Colors.primary}
                  />
                  <Text style={styles.sourceText} numberOfLines={1}>{src.titre}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      </View>
    );
  }, []);

  return (
    <KeyboardAvoidingView
      style={[styles.container, { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Orientation</Text>
          <Text style={styles.headerSubtitle}>Posez vos questions sur les inondations</Text>
        </View>
        {messages.length > 0 && (
          <TouchableOpacity onPress={clearMessages} activeOpacity={0.7} style={styles.clearBtn}>
            <Ionicons name="trash-outline" size={18} color={Colors.textSecondary} />
          </TouchableOpacity>
        )}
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
        ListEmptyComponent={
          <View style={styles.welcomeContainer}>
            <View style={styles.welcomeIcon}>
              <Ionicons name="compass-outline" size={40} color={Colors.primary} />
            </View>
            <Text style={styles.welcomeTitle}>Centre d{"'"}orientation</Text>
            <Text style={styles.welcomeText}>
              Posez des questions sur les risques d{"'"}inondation, les zones a risque, ou les conseils de prevention pour votre quartier.
            </Text>
            <View style={styles.suggestionsContainer}>
              <Text style={styles.suggestionsLabel}>Suggestions :</Text>
              {[
                'Zones inondables a Banconi',
                'Conseils de prevention',
                'Signes precurseurs',
                'Pratiques d\'adaptation',
              ].map((suggestion) => (
                <TouchableOpacity
                  key={suggestion}
                  style={styles.suggestionChip}
                  onPress={() => {
                    setInput(suggestion);
                  }}
                  activeOpacity={0.7}
                >
                  <Ionicons name="chatbubble-outline" size={12} color={Colors.primary} />
                  <Text style={styles.suggestionText}>{suggestion}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        }
      />

      {/* Searching indicator */}
      {searching && (
        <View style={styles.searchingIndicator}>
          <ActivityIndicator size="small" color={Colors.primary} />
          <Text style={styles.searchingText}>Recherche en cours...</Text>
        </View>
      )}

      {/* Input area */}
      <View style={[styles.inputContainer, { paddingBottom: insets.bottom + 8 }]}>
        <TextInput
          style={styles.textInput}
          placeholder="Posez votre question..."
          placeholderTextColor={Colors.textTertiary}
          value={input}
          onChangeText={setInput}
          multiline
          maxLength={500}
          onSubmitEditing={handleSend}
          returnKeyType="send"
        />
        <TouchableOpacity
          style={[styles.sendButton, (!input.trim() || searching) && styles.sendButtonDisabled]}
          onPress={handleSend}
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
  container: { flex: 1, backgroundColor: Colors.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  headerTitle: { fontFamily: Fonts.bold, fontSize: 24, color: Colors.text },
  headerSubtitle: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.textSecondary, marginTop: 2 },
  clearBtn: { padding: 8 },
  messageList: { padding: 16, gap: 12, flexGrow: 1 },
  messageBubbleContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    maxWidth: '85%',
  },
  messageBubbleContainerUser: {
    alignSelf: 'flex-end',
    flexDirection: 'row-reverse',
  },
  avatarAssistant: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: `${Colors.primary}14`,
    justifyContent: 'center',
    alignItems: 'center',
  },
  messageBubble: {
    borderRadius: 16,
    padding: 12,
    maxWidth: '100%',
  },
  messageBubbleUser: {
    backgroundColor: Colors.primary,
    borderBottomRightRadius: 4,
  },
  messageBubbleAssistant: {
    backgroundColor: Colors.white,
    borderBottomLeftRadius: 4,
    boxShadow: '0 1px 4px rgba(15, 25, 51, 0.06)',
    ...Platform.select({ android: { elevation: 1 } as object, default: {} }),
  },
  messageText: {
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.text,
    lineHeight: 20,
  },
  messageTextUser: {
    color: Colors.white,
  },
  sourcesContainer: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
    gap: 4,
  },
  sourcesTitle: {
    fontFamily: Fonts.medium,
    fontSize: 11,
    color: Colors.textTertiary,
  },
  sourceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: `${Colors.primary}08`,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  sourceText: {
    fontFamily: Fonts.regular,
    fontSize: 11,
    color: Colors.primary,
    maxWidth: 200,
  },
  searchingIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  searchingText: {
    fontFamily: Fonts.medium,
    fontSize: 12,
    color: Colors.primary,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 8,
    backgroundColor: Colors.white,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  textInput: {
    flex: 1,
    backgroundColor: Colors.background,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontFamily: Fonts.regular,
    fontSize: 14,
    color: Colors.text,
    maxHeight: 100,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: Colors.textTertiary,
  },
  // Welcome
  welcomeContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  welcomeIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: `${Colors.primary}10`,
    justifyContent: 'center',
    alignItems: 'center',
  },
  welcomeTitle: {
    fontFamily: Fonts.semiBold,
    fontSize: 18,
    color: Colors.text,
    textAlign: 'center',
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
    marginTop: 16,
    gap: 8,
    width: '100%',
  },
  suggestionsLabel: {
    fontFamily: Fonts.medium,
    fontSize: 12,
    color: Colors.textTertiary,
  },
  suggestionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.white,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  suggestionText: {
    fontFamily: Fonts.regular,
    fontSize: 13,
    color: Colors.text,
  },
});
