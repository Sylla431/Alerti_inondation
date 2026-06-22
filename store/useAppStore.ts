import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Profile, ChatMessage, Preferences } from './types';

interface AuthSlice {
  session: { user: { id: string; email: string } } | null;
  profile: Profile | null;
  setSession: (session: { user: { id: string; email: string } } | null) => void;
  setProfile: (profile: Profile | null) => void;
}

interface ChatSlice {
  messages: ChatMessage[];
  addMessage: (message: ChatMessage) => void;
  clearMessages: () => void;
}

interface PreferencesSlice {
  preferences: Preferences;
  setPreferences: (preferences: Partial<Preferences>) => void;
}

export type AppStore = AuthSlice & ChatSlice & PreferencesSlice;

export const useAppStore = create<AppStore>()(
  persist(
    (set) => ({
      // Auth
      session: null,
      profile: null,
      setSession: (session) => set({ session }),
      setProfile: (profile) => set({ profile }),

      // Chat
      messages: [],
      addMessage: (message) =>
        set((state) => ({ messages: [...state.messages, message] })),
      clearMessages: () => set({ messages: [] }),

      // Preferences
      preferences: {},
      setPreferences: (prefs) =>
        set((state) => ({
          preferences: { ...state.preferences, ...prefs },
        })),
    }),
    {
      name: 'app-storage',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        preferences: state.preferences,
        messages: state.messages,
      }),
    }
  )
);
