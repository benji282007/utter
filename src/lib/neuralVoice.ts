// On-device neural voices (Kokoro-82M, Apache-2.0) running in the browser with WebAssembly or WebGPU.
// The text never leaves the device: only the model files are downloaded once (330 MB for WebGPU, 90 MB otherwise) and then
// served from the browser's cache, so the voice keeps working offline.
import type { KokoroTTS } from 'kokoro-js';

export const NEURAL_PREFIX = 'neural:';
export const NEURAL_VOICES = [
  { id: 'bm_george', label: 'George — British, natural (on-device)' },
  { id: 'bm_lewis', label: 'Lewis — British, natural (on-device)' },
  { id: 'am_michael', label: 'Michael — American, natural (on-device)' },
  { id: 'bf_emma', label: 'Emma — British, natural (on-device)' },
  { id: 'af_heart', label: 'Heart — American, natural (on-device)' },
] as const;

export const isNeural = (voiceURI: string) => voiceURI.startsWith(NEURAL_PREFIX);

export type NeuralState = { status: 'idle' | 'loading' | 'ready' | 'error'; progress: number; error?: string; sizeMB?: number };
let state: NeuralState = { status: 'idle', progress: 0 };
const listeners = new Set<(s: NeuralState) => void>();
const set = (s: Partial<NeuralState>) => {
  state = { ...state, ...s };
  listeners.forEach((l) => l(state));
};
export const neuralState = () => state;
export function onNeuralState(fn: (s: NeuralState) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

let tts: Promise<KokoroTTS> | null = null;
let gpuMode = false;
/** Starts (or reuses) the one-time model download and set-up. */
export function loadNeural(): Promise<KokoroTTS> {
  if (tts) return tts;
  set({ status: 'loading', progress: 0, error: undefined });
  tts = (async () => {
    const { KokoroTTS } = await import('kokoro-js');
    // WebGPU (most laptops and recent phones): ~0.6 s per sentence. Otherwise 8-bit weights on WebAssembly.
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    const webgpu = !!gpu && !!(await gpu.requestAdapter().catch(() => null));
    gpuMode = webgpu;
    set({ sizeMB: webgpu ? 330 : 90 });
    const files: Record<string, { loaded: number; total: number }> = {};
    const model = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      dtype: webgpu ? 'fp32' : 'q8',
      device: webgpu ? 'webgpu' : 'wasm',
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status === 'progress' && p.file && p.total) {
          files[p.file] = { loaded: p.loaded ?? 0, total: p.total };
          const all = Object.values(files);
          set({ progress: all.reduce((a, f) => a + f.loaded, 0) / Math.max(1, all.reduce((a, f) => a + f.total, 0)) });
        }
      },
    });
    await model.generate('Hi.', { voice: 'bm_george' }); // warm up, so the first real sentence starts sooner
    set({ status: 'ready', progress: 1 });
    return model;
  })().catch((e: unknown) => {
    tts = null;
    set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    throw e;
  });
  return tts;
}

// Recently used phrases are kept as audio (least recently used dropped first) so repeats start instantly.
// Pinned phrases, such as the emergency message, are never dropped.
const cache = new Map<string, AudioBuffer>();
const pinned = new Set<string>();
const CACHE_MAX = 60;
const keyOf = (text: string, voice: string, rate: number) => `${voice}|${rate}|${text}`;
function evict() {
  for (const k of cache.keys()) {
    if (cache.size <= CACHE_MAX) return;
    if (!pinned.has(k)) cache.delete(k);
  }
}
let ctx: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;
let token = 0;

export function stopNeural() {
  token++;
  try {
    playing?.stop();
  } catch {
    /* already stopped */
  }
  playing = null;
}

export const neuralSpeaking = () => playing !== null;

function cached(text: string, voice: string, rate: number) {
  const key = keyOf(text, voice, rate);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key); // move to most recently used
    cache.set(key, hit);
  }
  return hit;
}

async function render(text: string, voice: string, rate: number) {
  const key = keyOf(text, voice, rate);
  const hit = cached(text, voice, rate);
  if (hit) return hit;
  const model = await tts!;
  const audio = await model.generate(text, { voice: voice as never, speed: rate });
  ctx ??= new AudioContext();
  const buf = ctx.createBuffer(1, audio.audio.length, audio.sampling_rate);
  buf.copyToChannel(audio.audio as Float32Array<ArrayBuffer>, 0);
  cache.set(key, buf);
  evict();
  return buf;
}

// Background queue: audio for what's on screen (suggestions) is prepared while the person reads,
// so tapping one speaks at once. One at a time, newest set first.
let queue: { text: string; voice: string; rate: number }[] = [];
let working = false;
export function prepareNeural(texts: string[], voice: string, rate = 1, { pin = false } = {}) {
  if (state.status !== 'ready') return;
  if (pin) texts.forEach((t) => pinned.add(keyOf(t, voice, rate)));
  queue = [...texts.map((text) => ({ text, voice, rate })), ...(pin ? queue : [])];
  if (working) return;
  working = true;
  (async () => {
    while (queue.length) {
      const job = queue.shift()!;
      await render(job.text, job.voice, job.rate).catch(() => {});
    }
    working = false;
  })();
}

const MAX_WAIT_MS = 1200;
/**
 * Speaks with an on-device neural voice. Resolves false (without speaking) whenever the person would
 * otherwise wait — model not ready, a slow device, a render over ~1.2 s, or an urgent message that isn't
 * prepared — so the caller speaks with the system voice at once. Speech is never held up by the model.
 */
export async function speakNeural(text: string, voice: string, rate = 1, { cachedOnly = false } = {}): Promise<boolean> {
  if (state.status !== 'ready' || !tts) return false;
  stopNeural();
  queue = []; // the person is talking now: background preparation waits
  const mine = token;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume(); // resume within the tap; don't wait on it
  let buf = cached(text, voice, rate);
  if (!buf) {
    if (cachedOnly || !gpuMode) {
      render(text, voice, rate).catch(() => {}); // ready for next time
      return false;
    }
    const job = render(text, voice, rate);
    job.catch(() => {});
    buf = (await Promise.race([job, new Promise<null>((r) => setTimeout(() => r(null), MAX_WAIT_MS))])) ?? undefined;
    if (!buf) return mine === token ? false : true;
  }
  if (mine !== token) return true; // replaced by newer speech while generating
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.onended = () => {
    if (playing === src) playing = null;
  };
  playing = src;
  src.start();
  return true;
}

// Dev-only hook for automated checks of when speech starts.
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as Record<string, unknown>).__neural = { neuralSpeaking, neuralState };
