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
  /** Pronunciation rules, one per line: "Priya = Preeya" (audio only). */
  sayAs?: string;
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
  scanStartMs: number;
  phoneBoard: 'compact' | 'full';
}>('utter.settings', {
  phoneBoard: 'compact',
  scanStartMs: 800,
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
/** authored: false when the phrase is an AI sentence saved unchanged (kept out of voice memory). */
export type Phrase = { id: string; text: string; authored?: boolean };
export const phrasesStore = createStore<{ items: Phrase[] }>('utter.phrases', { items: [] });

export function addPhrase(text: string, authored = true) {
  const t = text.trim();
  if (!t) return;
  phrasesStore.set((s) => (s.items.some((p) => p.text === t) ? s : { items: [...s.items, { id: uid(), text: t, authored }] }));
}
export function updatePhrase(id: string, text: string) {
  // Editing a phrase makes it the person's own words.
  phrasesStore.set((s) => ({ items: s.items.map((p) => (p.id === id ? { ...p, text, authored: true } : p)) }));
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
      fringe: fringeStore.get(),
      settings: settingsStore.get(),
    },
    null,
    2,
  );
}

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
const num = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined;
const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Restores a backup. Everything is validated and clamped first, so a bad file can't break the app. */
export function importAll(json: string) {
  const d = JSON.parse(json);
  if (d?.app !== 'utter') throw new Error('Not an Utter backup file');

  // Ids must be unique, or editing one item would change its duplicate too.
  const seen = new Set<string>();
  const uniq = (id: string | undefined) => {
    const v = id && !seen.has(id) ? id : uid();
    seen.add(v);
    return v;
  };
  const pr = d.profile ?? {};
  const facts = Array.isArray(pr.facts)
    ? pr.facts
        .filter((f: unknown) => f && typeof (f as Fact).text === 'string')
        .slice(0, 100)
        .map((f: Fact) => ({ id: uniq(str(f.id, 40)), text: f.text.slice(0, 300), shareable: f.shareable === true }))
    : undefined;
  const profile = defined({ name: str(pr.name, 80), voiceURI: str(pr.voiceURI, 300), rate: num(pr.rate, 0.6, 1.6), style: str(pr.style, 200), sayAs: str(pr.sayAs, 2000), facts });

  const items = Array.isArray(d.phrases?.items)
    ? d.phrases.items
        .filter((p: unknown) => p && typeof (p as Phrase).text === 'string' && (p as Phrase).text.trim())
        .slice(0, 300)
        .map((p: Phrase) => ({ id: uniq(str(p.id, 40)), text: p.text.slice(0, 300), authored: p.authored !== false }))
    : undefined;

  const memIn = d.memory?.phrases;
  const memory =
    memIn && typeof memIn === 'object' && !Array.isArray(memIn)
      ? Object.fromEntries(
          Object.entries(memIn)
            .filter(([k, v]) => typeof k === 'string' && k.length <= 160 && v && typeof (v as { n: unknown }).n === 'number')
            .slice(0, 300)
            .map(([k, v]) => [k, { n: Math.max(1, Math.floor((v as { n: number }).n)), last: Number((v as { last: number }).last) || Date.now() }]),
        )
      : undefined;

  const st = d.settings ?? {};
  const settings = defined({
    scanning: bool(st.scanning),
    scanMs: num(st.scanMs, 600, 3000),
    flip: bool(st.flip),
    dark: bool(st.dark),
    twoSwitch: bool(st.twoSwitch),
    scanAudio: bool(st.scanAudio),
    emergencyText: str(st.emergencyText, 300),
    scanStartMs: num(st.scanStartMs, 0, 3000),
    phoneBoard: st.phoneBoard === 'full' || st.phoneBoard === 'compact' ? st.phoneBoard : undefined,
  });

  const KINDS = ['people', 'verb', 'desc', 'question', 'noun', 'social'];
  const fr = Array.isArray(d.fringe?.words)
    ? d.fringe.words
        .filter((x: unknown) => x && typeof (x as FringeWord).w === 'string' && (x as FringeWord).w.trim())
        .slice(0, 60)
        .map((x: FringeWord) => ({ w: x.w.trim().slice(0, 30), k: KINDS.includes(x.k) ? x.k : 'noun' }))
        .filter((x: FringeWord, i: number, arr: FringeWord[]) => arr.findIndex((y) => y.w.toLowerCase() === x.w.toLowerCase()) === i)
    : undefined;
  if (fr) fringeStore.set({ words: fr });
  profileStore.set((s) => ({ ...s, ...profile }));
  if (items) phrasesStore.set({ items });
  if (memory) memoryStore.set({ phrases: memory });
  settingsStore.set((s) => ({ ...s, ...settings }));
}

/**
 * "More words": the person's own fringe vocabulary (names, places, interests). Editable in Me,
 * shown in the order they set, 10 per row.
 */
export type WordKind = 'people' | 'verb' | 'desc' | 'question' | 'noun' | 'social';
export type FringeWord = { w: string; k: WordKind };
const DEFAULT_FRINGE: FringeWord[] = [
  { w: 'water', k: 'noun' }, { w: 'food', k: 'noun' }, { w: 'bathroom', k: 'noun' }, { w: 'bed', k: 'noun' },
  { w: 'pain', k: 'noun' }, { w: 'medicine', k: 'noun' }, { w: 'doctor', k: 'noun' }, { w: 'family', k: 'noun' },
  { w: 'home', k: 'noun' }, { w: 'outside', k: 'noun' }, { w: 'TV', k: 'noun' }, { w: 'music', k: 'noun' },
  { w: 'phone', k: 'noun' }, { w: 'tired', k: 'desc' }, { w: 'hot', k: 'desc' }, { w: 'cold', k: 'desc' },
  { w: 'when', k: 'question' }, { w: 'who', k: 'question' }, { w: 'why', k: 'question' }, { w: 'how', k: 'question' },
];
export const fringeStore = createStore<{ words: FringeWord[] }>('utter.fringe', { words: DEFAULT_FRINGE });
export function addFringe(w: string, k: WordKind) {
  const t = w.trim().slice(0, 30);
  if (!t) return;
  fringeStore.set((s) => (s.words.some((x) => x.w.toLowerCase() === t.toLowerCase()) ? s : { words: [...s.words, { w: t, k }].slice(0, 60) }));
}
export function removeFringe(w: string) {
  fringeStore.set((s) => ({ words: s.words.filter((x) => x.w !== w) }));
}
export function moveFringe(w: string, dir: -1 | 1) {
  fringeStore.set((s) => {
    const i = s.words.findIndex((x) => x.w === w);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= s.words.length) return s;
    const words = [...s.words];
    [words[i], words[j]] = [words[j], words[i]];
    return { words };
  });
}
export function resetFringe() {
  fringeStore.set({ words: DEFAULT_FRINGE });
}
