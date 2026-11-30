import { addTurn, historyStore, profileStore, remember, settingsStore } from './store';
import { applySayAs } from './sayAs';
import { NEURAL_PREFIX, isNeural, loadNeural, neuralSpeaking, prepareNeural, speakNeural, stopNeural } from './neuralVoice';

export type SpeakOpts = {
  /** false: speak only (emergency, replays). Nothing is logged. */
  record?: boolean;
  /** true when the person wrote or edited the words themselves (not a raw AI pick). Only these enter voice memory. */
  authored?: boolean;
  /** Taps/keystrokes it took to build this message, for the keystroke-savings metric. */
  taps?: number;
};

let urgent = false;
/** The utterance currently owning the speaker, and whether it is the person's message or a scan cue. */
let current: { u: SpeechSynthesisUtterance; kind: 'message' | 'cue' } | null = null;
const own = (u: SpeechSynthesisUtterance, kind: 'message' | 'cue') => {
  current = { u, kind };
  // Only the utterance that still owns the speaker may clear it (cancel() ends old ones asynchronously).
  u.onend = u.onerror = () => {
    if (current?.u === u) current = null;
  };
};
/** True while the person's message is playing. Checks the engine too, in case a browser never fires onend. */
const messagePlaying = () =>
  neuralSpeaking() || (current?.kind === 'message' && !!(window.speechSynthesis?.speaking || window.speechSynthesis?.pending));

/** Prepares audio for phrases that may be spoken next (only with a natural on-device voice). */
export function prepare(texts: string[]) {
  const { voiceURI, rate, sayAs = '' } = profileStore.get();
  if (isNeural(voiceURI)) prepareNeural(texts.map((t) => applySayAs(t, sayAs)), voiceURI.slice(NEURAL_PREFIX.length), rate || 1);
}

/**
 * Starts loading the natural voice at app start if the person chose one, then prepares the phrases
 * most likely to be needed at once: the emergency message first, then the given phrases.
 */
export function initVoice(phrases: () => string[] = () => []) {
  if (!isNeural(profileStore.get().voiceURI)) return;
  loadNeural()
    .then(() => {
      const { voiceURI, rate, sayAs = '' } = profileStore.get();
      // The emergency message is pinned so it is always ready; then quick replies and My phrases.
      prepareNeural([applySayAs(settingsStore.get().emergencyText, sayAs)], voiceURI.slice(NEURAL_PREFIX.length), rate || 1, { pin: true });
      prepare(phrases());
    })
    .catch(() => {});
}

/** Stops whatever is being said, by either engine. */
export function stopSpeech() {
  stopNeural();
  window.speechSynthesis?.cancel();
}
/** While the Help alarm is active, nothing else (like scan cues) may interrupt it. */
export function setUrgent(on: boolean) {
  urgent = on;
}

// Novelty and very old voices that should never be picked automatically (macOS ships many).
const NOVELTY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|kathy|organ|ralph|superstar|trinoids|whisper|wobble|zarvox|grandma|grandpa|rocko|eddy|flo|reed|sandy|shelley)\b/i;
// Voices known to sound natural, best first. Matched on the start of the name.
const NATURAL = /(premium|enhanced|natural|neural|google)/i;
const GOOD = ['evan', 'ava', 'zoe', 'nathan', 'noelle', 'jamie', 'joelle', 'tom', 'allison', 'susan', 'samantha', 'daniel', 'karen', 'moira', 'tessa', 'serena'];

/**
 * The voice Utter speaks with when the person hasn't chosen one:
 * 1. the system's default voice, if it's English and not a novelty voice (on a Mac this is the voice chosen in
 *    System Settings → Accessibility → Spoken Content);
 * 2. otherwise the most natural English voice installed (Premium/Enhanced/Natural, then known good voices);
 * 3. otherwise any English voice. Local (offline) voices are preferred throughout.
 */
export function bestVoice(): SpeechSynthesisVoice | undefined {
  const all = window.speechSynthesis?.getVoices() ?? [];
  const en = all.filter((v) => v.lang?.toLowerCase().startsWith('en') && !NOVELTY.test(v.name));
  if (!en.length) return undefined;
  const sys = en.find((v) => v.default);
  if (sys) return sys;
  const score = (v: SpeechSynthesisVoice) => {
    const name = v.name.toLowerCase();
    const good = GOOD.findIndex((g) => name.startsWith(g));
    return (NATURAL.test(v.name) ? 1000 : 0) + (good >= 0 ? 500 - good * 10 : 0) + (v.localService ? 50 : 0) + (v.lang === 'en-US' ? 5 : 0);
  };
  return [...en].sort((a, b) => score(b) - score(a))[0];
}

/** Speech out uses the browser's local voices, so speaking works fully offline. */
export function speak(text: string, startedAt?: number, opts: SpeakOpts = {}) {
  const t = text.trim();
  if (!t) return;
  const synth = window.speechSynthesis;
  const { voiceURI, rate, sayAs = '' } = profileStore.get();
  const said = applySayAs(t, sayAs); // pronunciation fixes, audio only
  const system = () => {
    if (!synth) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(said);
    const voice = (voiceURI && synth.getVoices().find((v) => v.voiceURI === voiceURI)) || bestVoice();
    if (voice) u.voice = voice;
    u.rate = rate || 1;
    own(u, 'message');
    synth.speak(u);
  };
  stopNeural();
  if (isNeural(voiceURI)) {
    // The on-device neural voice, once loaded. Until then (or if it fails) the system voice speaks at once.
    synth?.cancel();
    loadNeural().catch(() => {});
    speakNeural(said, voiceURI.slice(NEURAL_PREFIX.length), rate || 1, { cachedOnly: urgent })
      .then((ok) => ok || system())
      .catch(() => system());
  } else system();
  if (opts.record === false) return;
  addTurn({ who: 'me', text: t });
  if (opts.authored) remember(t);
  // Keystroke savings rate: 1 - (taps used / characters it would take to spell the message).
  const saving = opts.taps && opts.taps > 1 ? Math.max(0, 1 - opts.taps / t.length) : null;
  historyStore.set((s) => ({
    ...s,
    spoken: s.spoken + 1,
    msToSpeak: startedAt ? [...s.msToSpeak, Date.now() - startedAt].slice(-50) : s.msToSpeak,
    savings: saving !== null ? [...(s.savings ?? []), saving].slice(-50) : s.savings ?? [],
  }));
}

/**
 * Short, quiet cue for auditory scanning. Never interrupts the person's own message or the alarm:
 * if anything is being spoken, the cue is skipped.
 */
export function cue(text: string) {
  const synth = window.speechSynthesis;
  // Never interrupt the alarm or the person's own message; a previous cue is simply replaced.
  if (!synth || urgent || messagePlaying()) return;
  if (synth.speaking || synth.pending) synth.cancel(); // only a cue can be playing here

  const u = new SpeechSynthesisUtterance(text);
  u.volume = 0.5;
  u.rate = 1.3;
  own(u, 'cue');
  synth.speak(u);
}

export function voices(): SpeechSynthesisVoice[] {
  return window.speechSynthesis?.getVoices() ?? [];
}

type Rec = {
  start: () => void;
  stop: () => void;
  abort: () => void;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  processLocally?: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};
type RecCtor = (new () => Rec) & { available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> };

let lastLocal = false;
/** Whether the most recent recognition ran on this device (true) or may have used Google's servers (false). */
export function isLocalRecognition() {
  return lastLocal;
}

export function speechRecognitionSupported() {
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

/**
 * Listens to the conversation partner. Uses Chrome's on-device recognition when the language pack is
 * installed; otherwise falls back to the browser's default (which may use a server). Returns a stop
 * function synchronously; it is safe to call at any time.
 */
export function listen(onText: (text: string, final: boolean) => void, onEnd: (err?: string) => void) {
  const w = window as unknown as Record<string, RecCtor>;
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    onEnd('unsupported');
    return () => {};
  }
  let active: Rec | null = null;
  let stopped = false;
  let ended = false;
  let cancelled = false;
  const finish = (err?: string) => {
    if (ended || cancelled) return;
    ended = true;
    onEnd(err);
  };

  const start = (local: boolean, retried: boolean) => {
    if (stopped) return finish();
    const rec = new Ctor();
    active = rec;
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = 'en-US';
    if (local) rec.processLocally = true;
    lastLocal = local;
    let failedLocal = false;
    rec.onresult = (e) => {
      if (cancelled) return;
      let text = '';
      let final = false;
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i][0].transcript;
        if (e.results[i].isFinal) final = true;
      }
      onText(text, final);
    };
    rec.onerror = (e) => {
      if (local && !retried && (e.error === 'language-not-supported' || e.error === 'service-not-allowed')) {
        failedLocal = true;
        return;
      }
      finish(e.error);
    };
    rec.onend = () => {
      if (failedLocal && !stopped) start(false, true);
      else finish();
    };
    try {
      rec.start();
    } catch {
      finish('start-failed');
    }
  };

  (async () => {
    let local = false;
    try {
      if (typeof Ctor.available === 'function')
        local = (await Ctor.available({ langs: ['en-US'], processLocally: true })) === 'available';
    } catch {
      local = false;
    }
    start(local, false);
  })();

  /** stop(): finish and deliver the final result. stop(true): abort and deliver nothing (e.g. leaving the screen). */
  return (abort = false) => {
    stopped = true;
    if (abort) cancelled = true;
    try {
      if (abort) active?.abort();
      else active?.stop();
    } catch {
      /* not started */
    }
  };
}

export const isNoveltyVoice = (v: SpeechSynthesisVoice) => NOVELTY.test(v.name);
