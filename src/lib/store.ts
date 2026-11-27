import { useSyncExternalStore } from 'react';

/** Tiny persisted store: one JSON blob per key in localStorage, observable from React. */
export function createStore<T>(key: string, initial: T) {
  let state: T = initial;
  try {
    const raw = localStorage.getItem(key);
    if (raw) state = { ...initial, ...JSON.parse(raw) };
  } catch {
    /* ignore corrupt storage */
  }
  const listeners = new Set<() => void>();
  const get = () => state;
  const set = (next: T | ((s: T) => T)) => {
    state = typeof next === 'function' ? (next as (s: T) => T)(state) : next;
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      /* storage full or blocked */
    }
    listeners.forEach((l) => l());
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };
  const use = () => useSyncExternalStore(subscribe, get, get);
  return { get, set, subscribe, use };
}

export type Fact = { id: string; text: string; shareable: boolean };

export type Profile = {
  name: string;
  facts: Fact[];
  voiceURI: string;
  rate: number;
  style: string;
};

export const profileStore = createStore<Profile>('utter.profile', {
  name: '',
  facts: [],
  voiceURI: '',
  rate: 1,
  style: 'warm, direct, a little dry humour',
});

export type Turn = { who: 'me' | 'them'; text: string; at: number };

export const historyStore = createStore<{ turns: Turn[]; spoken: number; msToSpeak: number[]; savings: number[] }>(
  'utter.history',
  { turns: [], spoken: 0, msToSpeak: [], savings: [] },
);

export function addTurn(t: Omit<Turn, 'at'>) {
  historyStore.set((s) => ({ ...s, turns: [...s.turns, { ...t, at: Date.now() }].slice(-40) }));
}

export function recentTurns(n = 6): Turn[] {
  return historyStore.get().turns.slice(-n);
}

/**
 * Voice memory: sentences the person wrote, edited or said as typed (never raw AI picks), with a count.
 * Stays in this browser only. Used as style examples in private, on-device prompts.
 */
export const memoryStore = createStore<{ phrases: Record<string, { n: number; last: number }> }>('utter.memory', {
  phrases: {},
});

export function remember(text: string) {
  const key = text.trim();
  if (!key || key.length > 160) return;
  memoryStore.set((s) => {
    const prev = s.phrases[key];
    const phrases = { ...s.phrases, [key]: { n: (prev?.n ?? 0) + 1, last: Date.now() } };
    const keys = Object.keys(phrases);
    if (keys.length > 300) {
      keys.sort((a, b) => phrases[a].last - phrases[b].last).slice(0, keys.length - 300).forEach((k) => delete phrases[k]);
    }
    return { phrases };
  });
}

/** Most used, then most recent. */
export function topPhrases(n: number): string[] {
  const p = memoryStore.get().phrases;
  return Object.keys(p)
    .sort((a, b) => p[b].n - p[a].n || p[b].last - p[a].last)
    .slice(0, n);
}

export function memoryExamples(n: number): string[] {
  const p = memoryStore.get().phrases;
  return Object.keys(p)
    .filter((k) => k.split(' ').length >= 3)
    .sort((a, b) => p[b].n - p[a].n || p[b].last - p[a].last)
    .slice(0, n);
}

export const toneStore = createStore<{ tone: 'natural' | 'polite' | 'urgent' | 'funny' }>('utter.tone', { tone: 'natural' });

export const DEFAULT_EMERGENCY = 'I need help. Please get someone right now. I cannot speak.';

const prefersDark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;

export const settingsStore = createStore<{
  scanning: boolean;
  scanMs: number;
  flip: boolean;
  dark: boolean;
  twoSwitch: boolean;
  scanAudio: boolean;
  emergencyText: string;
}>('utter.settings', {
  dark: prefersDark,
  twoSwitch: false,
  scanAudio: false,
  emergencyText: DEFAULT_EMERGENCY,
  scanning: false,
  scanMs: 1200,
  flip: false,
});

export const uid = () => Math.random().toString(36).slice(2, 10);

/**
 * My phrases: saved by the person, in the order they arranged. Positions never move on their own,
 * so motor memory stays reliable (an AAC essential).
 */
export type Phrase = { id: string; text: string };
export const phrasesStore = createStore<{ items: Phrase[] }>('utter.phrases', { items: [] });

export function addPhrase(text: string) {
  const t = text.trim();
  if (!t) return;
  phrasesStore.set((s) => (s.items.some((p) => p.text === t) ? s : { items: [...s.items, { id: uid(), text: t }] }));
}
export function updatePhrase(id: string, text: string) {
  phrasesStore.set((s) => ({ items: s.items.map((p) => (p.id === id ? { ...p, text } : p)) }));
}
export function removePhrase(id: string) {
  phrasesStore.set((s) => ({ items: s.items.filter((p) => p.id !== id) }));
}
export function movePhrase(id: string, dir: -1 | 1) {
  phrasesStore.set((s) => {
    const i = s.items.findIndex((p) => p.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= s.items.length) return s;
    const items = [...s.items];
    [items[i], items[j]] = [items[j], items[i]];
    return { items };
  });
}

/** Everything a person has set up, as one JSON file they can back up or move to another device. */
export function exportAll(): string {
  return JSON.stringify(
    {
      app: 'utter',
      version: 1,
      exportedAt: new Date().toISOString(),
      profile: profileStore.get(),
      phrases: phrasesStore.get(),
      memory: memoryStore.get(),
      settings: settingsStore.get(),
    },
    null,
    2,
  );
}

export function importAll(json: string) {
  const d = JSON.parse(json);
  if (d?.app !== 'utter') throw new Error('Not an Utter backup file');
  if (d.profile) profileStore.set((s) => ({ ...s, ...d.profile }));
  if (d.phrases?.items) phrasesStore.set({ items: d.phrases.items });
  if (d.memory?.phrases) memoryStore.set({ phrases: d.memory.phrases });
  if (d.settings) settingsStore.set((s) => ({ ...s, ...d.settings }));
}
