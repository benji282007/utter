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

export const historyStore = createStore<{ turns: Turn[]; spoken: number; msToSpeak: number[] }>('utter.history', {
  turns: [],
  spoken: 0,
  msToSpeak: [],
});

export function addTurn(t: Omit<Turn, 'at'>) {
  historyStore.set((s) => ({ ...s, turns: [...s.turns, { ...t, at: Date.now() }].slice(-40) }));
}

export function recentTurns(n = 6): Turn[] {
  return historyStore.get().turns.slice(-n);
}

/**
 * Voice memory: every sentence the person speaks, with a count. Stays in this browser only.
 * It feeds the "Your usual" quick row (no AI needed) and, as style examples, private on-device prompts.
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

export const settingsStore = createStore<{ scanning: boolean; scanMs: number; flip: boolean; dark: boolean }>('utter.settings', {
  dark: false,
  scanning: false,
  scanMs: 1200,
  flip: false,
});

export const uid = () => Math.random().toString(36).slice(2, 10);
