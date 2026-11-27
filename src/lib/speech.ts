import { addTurn, historyStore, profileStore, remember } from './store';

/** Speech out uses the browser's local voices, so speaking works fully offline. */
export function speak(text: string, startedAt?: number, opts: { record?: boolean } = {}) {
  const t = text.trim();
  if (!t) return;
  const synth = window.speechSynthesis;
  if (synth) {
    synth.cancel();
    const u = new SpeechSynthesisUtterance(t);
    const { voiceURI, rate } = profileStore.get();
    const voice = synth.getVoices().find((v) => v.voiceURI === voiceURI);
    if (voice) u.voice = voice;
    u.rate = rate || 1;
    synth.speak(u);
  }
  if (opts.record === false) return;
  addTurn({ who: "me", text: t });
  remember(t);
  historyStore.set((s) => ({
    ...s,
    spoken: s.spoken + 1,
    msToSpeak: startedAt ? [...s.msToSpeak, Date.now() - startedAt].slice(-50) : s.msToSpeak,
  }));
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

export function speechRecognitionSupported() {
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

/** Listens to the conversation partner. Asks Chrome for on-device recognition where supported. */
export function listen(onText: (text: string, final: boolean) => void, onEnd: (err?: string) => void) {
  const w = window as unknown as Record<string, new () => Rec>;
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    onEnd('unsupported');
    return () => {};
  }
  const rec = new Ctor();
  rec.continuous = false;
  rec.interimResults = true;
  rec.lang = 'en-US';
  if ('processLocally' in rec) rec.processLocally = true;
  rec.onresult = (e) => {
    let text = '';
    let final = false;
    for (let i = 0; i < e.results.length; i++) {
      text += e.results[i][0].transcript;
      if (e.results[i].isFinal) final = true;
    }
    onText(text, final);
  };
  rec.onerror = (e) => onEnd(e.error);
  rec.onend = () => onEnd();
  rec.start();
  return () => rec.stop();
}
