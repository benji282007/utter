/**
 * Utter's hybrid router, built on the Firebase AI Logic hybrid inference SDK.
 *
 * Three rules decide where a prompt runs:
 *  1. Latency: talking is real-time, so phrase prediction prefers the on-device model (PREFER_ON_DEVICE).
 *  2. Privacy gate: a prompt that contains private "About me" facts or the conversation history may
 *     ONLY run on-device (ONLY_ON_DEVICE). If no local model is ready, Utter re-writes the prompt with
 *     only the facts the person marked shareable and sends that version instead.
 *  3. Capability: reading a photo of a place (a menu, a pharmacy shelf) is heavier work, so scene
 *     boards prefer the cloud (PREFER_IN_CLOUD) and still fall back to the on-device model offline.
 *
 * Every call records where it actually ran (response.inferenceSource) and how long it took.
 */
import {
  getGenerativeModel,
  InferenceMode,
  InferenceSource,
  Schema,
  type GenerativeModel,
  type Part,
} from 'firebase/ai';
import { config, getAIInstance } from './firebase';
import { createStore, uid } from './store';
import { PLAIN } from './prompts';

export type DeviceStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported';
export type Source = 'on_device' | 'in_cloud';
export type Task = 'expand' | 'reply' | 'scene' | 'test';

export type CallLog = {
  id: string;
  task: Task;
  source: Source;
  ms: number;
  privateContext: boolean;
  gated: boolean;
  at: number;
  /** For cloud calls: exactly what left the device, and what was held back. */
  sent?: string;
  heldBack?: string[];
  /** The on-device model was slow to start, so the shareable prompt was also sent to the cloud. */
  raced?: boolean;
};

export const telemetry = createStore<{ calls: CallLog[]; totals: Record<Source, number> }>('utter.telemetry', {
  calls: [],
  totals: { on_device: 0, in_cloud: 0 },
});

function record(c: Omit<CallLog, 'id' | 'at'>) {
  telemetry.set((s) => ({
    calls: [{ ...c, id: uid(), at: Date.now() }, ...s.calls].slice(0, 60),
    // Self-test calls are listed but never counted in the headline on-device share.
    totals: c.task === 'test' ? s.totals : { ...s.totals, [c.source]: (s.totals[c.source] ?? 0) + 1 },
  }));
}

export class NoModelError extends Error {
  constructor() {
    super('No AI available: offline and the on-device model is not ready.');
  }
}

// ---------- device model status ----------

type LanguageModelGlobal = {
  availability: (opts?: unknown) => Promise<string>;
};

const TEXT_IO = {
  expectedInputs: [{ type: 'text' as const, languages: ['en'] }],
  expectedOutputs: [{ type: 'text' as const, languages: ['en'] }],
};

const IMAGE_IO = {
  expectedInputs: [{ type: 'text' as const, languages: ['en'] }, { type: 'image' as const }],
  expectedOutputs: [{ type: 'text' as const, languages: ['en'] }],
};

export async function deviceStatus(kind: 'text' | 'image' = 'text'): Promise<DeviceStatus> {
  const LM = (globalThis as unknown as { LanguageModel?: LanguageModelGlobal }).LanguageModel;
  if (!LM?.availability) return 'unsupported';
  try {
    return (await LM.availability(kind === 'image' ? IMAGE_IO : TEXT_IO)) as DeviceStatus;
  } catch {
    return 'unavailable';
  }
}

// ---------- schemas (same shape for both paths) ----------

const optionsJson = {
  type: 'object',
  properties: { options: { type: 'array', items: { type: 'string' }, minItems: 3, maxItems: 4 } },
  required: ['options'],
};
const optionsSchema = Schema.object({ properties: { options: Schema.array({ items: Schema.string(), minItems: 3, maxItems: 4 }) } });

const sceneJson = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    phrases: { type: 'array', items: { type: 'string' }, minItems: 6, maxItems: 12 },
  },
  required: ['title', 'phrases'],
};
const sceneSchema = Schema.object({
  properties: { title: Schema.string(), phrases: Schema.array({ items: Schema.string(), minItems: 6, maxItems: 12 }) },
});

// ---------- models (created lazily, cached) ----------

const cache = new Map<string, GenerativeModel>();
function model(key: string, make: () => GenerativeModel) {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key)!;
}

/** On-device only. Used for prompts that carry private context. */
const privateModel = () =>
  model('private', () =>
    getGenerativeModel(getAIInstance(), {
      mode: InferenceMode.ONLY_ON_DEVICE,
      onDeviceParams: { createOptions: TEXT_IO, promptOptions: { responseConstraint: optionsJson } },
    }),
  );

/** Prefer on-device, fall back to cloud. Used for prompts that are safe to leave the device. */
const fastModel = () =>
  model('fast', () =>
    getGenerativeModel(getAIInstance(), {
      mode: InferenceMode.PREFER_ON_DEVICE,
      onDeviceParams: { createOptions: TEXT_IO, promptOptions: { responseConstraint: optionsJson } },
      inCloudParams: {
        model: config('cloud_model'),
        generationConfig: { responseMimeType: 'application/json', responseSchema: optionsSchema, temperature: 0.8 },
      },
    }),
  );

/** Prefer cloud (better vision), fall back to on-device multimodal when offline. */
const sceneModel = () =>
  model('scene', () =>
    getGenerativeModel(getAIInstance(), {
      mode: InferenceMode.PREFER_IN_CLOUD,
      onDeviceParams: {
        createOptions: {
          expectedInputs: [
            { type: 'text', languages: ['en'] },
            { type: 'image' },
          ],
          expectedOutputs: [{ type: 'text', languages: ['en'] }],
        },
        promptOptions: { responseConstraint: sceneJson },
      },
      inCloudParams: {
        model: config('scene_cloud_model'),
        generationConfig: { responseMimeType: 'application/json', responseSchema: sceneSchema },
      },
    }),
  );

let warmed = false;
/**
 * When Gemini Nano is already downloaded, one tiny private request at start-up loads it into memory, so the
 * person's first real on-device request doesn't pay the start-up cost. Runs only on the device (never the cloud),
 * once per page load, and is not recorded in the ledger.
 */
export async function warmDeviceModel() {
  if (warmed) return;
  warmed = true;
  if ((await deviceStatus('text')) !== 'available') return;
  try {
    await privateModel().generateContent('Respond as JSON: {"options": ["OK", "OK", "OK"]}');
  } catch {
    /* warm-up is best effort */
  }
}

/** Starts the on-device model download. Must be called from a user gesture. */
export async function initializeDeviceModel(onProgress: (pct: number) => void) {
  await fastModel().initializeDeviceModel((v) => onProgress(Math.round(v * 100)));
  // Also prepare the multimodal session so Places works offline. Not every device supports image input.
  sceneModel()
    .initializeDeviceModel()
    .catch((e) => console.info('On-device image input not available here', e));
}

// ---------- parsing ----------

function parseJson<T>(text: string): T {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  return JSON.parse(cleaned) as T;
}

const cleanOne = (s: unknown) =>
  String(s ?? '')
    .trim()
    .replace(/^(?:\d+[.)]\s+|[-*\u2022]\s+)/, '')
    .replace(/^["\u201c']|["\u201d']$/g, '')
    .trim();

/** Reply cards are positional (Yes / No / Ask back / Facts): never shift them, require all four. */
export function slotOptions(list: unknown): string[] {
  if (!Array.isArray(list) || list.length < 3) throw new EmptyResultError();
  const out = list.slice(0, 4).map(cleanOne);
  if (out.slice(0, 3).some((o) => !o)) throw new EmptyResultError();
  // The schema allows 3; the 4th ("using what I told you") falls back to a neutral, fact-free reply.
  if (!out[3]) out[3] = 'Let me think about that.';
  return out;
}

/** Pulls the strings already completed inside a partially streamed {"options": [...]} JSON. */
export function partialOptions(acc: string): string[] {
  const start = acc.indexOf('[');
  if (start < 0) return [];
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"\s*(?=[,\]])/g;
  re.lastIndex = start;
  let m: RegExpExecArray | null;
  while ((m = re.exec(acc))) {
    try {
      out.push(JSON.parse(`"${m[1]}"`));
    } catch {
      /* incomplete escape */
    }
  }
  // Keep array positions (empty strings stay as placeholders) so positional reply cards never shift.
  return out.map(cleanOne);
}

/** Streams a response, reporting each completed suggestion as soon as its string closes. */
function dedupeCap(list: string[], max: number): string[] {
  const seen = new Set<string>();
  return list.filter((s) => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase())).slice(0, max);
}

async function streamText(m: GenerativeModel, prompt: string, onPartial?: (o: string[]) => void, positional = false, max = 4) {
  const r = await m.generateContentStream(prompt);
  let acc = '';
  let shown = 0;
  for await (const chunk of r.stream) {
    try {
      acc += chunk.text();
    } catch {
      continue;
    }
    if (onPartial) {
      // Reply cards keep their slots; other suggestions match the final de-duplicated list, so nothing jumps.
      const raw = partialOptions(acc);
      const parts = positional ? raw : dedupeCap(raw, max);
      if (parts.length > shown && parts.some(Boolean)) {
        shown = parts.length;
        onPartial(parts);
      }
    }
  }
  const resp = await r.response;
  return { text: acc || resp.text(), source: resp.inferenceSource };
}

function cleanOptions(list: unknown, max: number): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list
    .map(cleanOne)
    .filter((s) => s.length > 0 && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()))
    .slice(0, max);
}

/** Only claim "on device" when the SDK says so; anything unknown is reported as cloud. */
const toSource = (s: string | undefined): Source => (s === InferenceSource.ON_DEVICE ? 'on_device' : 'in_cloud');

const CLIP = 4000;
const clip = (t: string) => (t.length > CLIP ? `${t.slice(0, CLIP)}\n…[truncated here; ${t.length} characters in total]` : t);

export class EmptyResultError extends Error {
  constructor() {
    super('The model returned no usable suggestions.');
  }
}

// ---------- the gated call ----------

export type GatedPrompt = {
  task: Exclude<Task, 'scene'>;
  /** Full prompt, may include private facts and conversation history. */
  privatePrompt: string;
  /** Same request with only shareable context. Safe for the cloud. */
  publicPrompt: string;
  /** What the private prompt contains that the public one does not (e.g. "Your name", "2 private facts"). */
  heldBack: string[];
  /** Placeholder -> private word, for words masked out of the public prompt (e.g. "[private 1]" -> "Priya"). */
  restore?: Record<string, string>;
};

/** Puts masked private words back into suggestions that came from the cloud. */
function unmask(list: string[], restore?: Record<string, string>): string[] {
  if (!restore || !Object.keys(restore).length) return list;
  return list.map((s) => Object.entries(restore).reduce((acc, [token, term]) => acc.split(token).join(term), s));
}

export type Result<T> = { value: T; source: Source; ms: number; gated: boolean };

export async function runOptions(p: GatedPrompt, onPartial?: (o: string[]) => void): Promise<Result<string[]>> {
  const max = Math.max(3, Math.min(6, Number(config('max_suggestions')) || 4));
  const status = await deviceStatus();
  const t0 = performance.now();

  // Rule 2: private context never leaves the device.
  const hasPrivate = p.heldBack.length > 0;
  if (hasPrivate && status === 'available') {
    try {
      const r = await streamText(privateModel(), p.privatePrompt, onPartial, p.task === 'reply', max);
      const raw = parseJson<{ options: string[] }>(r.text).options;
      const value = p.task === 'reply' ? slotOptions(raw) : cleanOptions(raw, max);
      if (value.length) {
        const ms = Math.round(performance.now() - t0);
        record({ task: p.task, source: 'on_device', ms, privateContext: true, gated: false });
        return { value, source: 'on_device', ms, gated: false };
      }
    } catch (e) {
      console.warn('on-device private call failed, using shareable prompt', e);
    }
  }

  if (!navigator.onLine && status !== 'available') throw new NoModelError();

  // Rule 1: everything else prefers on-device and falls back to cloud. If the local model is ready but
  // slow to produce its first words, the (shareable) prompt is raced in the cloud: whichever finishes first wins.
  const showPartial = onPartial ? (o: string[]) => onPartial(unmask(o, p.restore)) : undefined;
  const r =
    status === 'available' && navigator.onLine
      ? await raceDeviceCloud(p.publicPrompt, showPartial, p.task === 'reply', max)
      : { ...(await streamText(fastModel(), p.publicPrompt, showPartial, p.task === 'reply', max)), raced: false };
  const source = toSource(r.source);
  const raw = parseJson<{ options: string[] }>(r.text).options;
  const value = unmask(p.task === 'reply' ? slotOptions(raw) : cleanOptions(raw, max), p.restore);
  if (!value.length) throw new EmptyResultError();
  const ms = Math.round(performance.now() - t0);
  // "Held back" whenever the cloud received the shareable prompt (it won, or it was raced).
  const gated = (source === 'in_cloud' || r.raced) && hasPrivate;
  // A raced cloud call that lost still left the device: log it too.
  if (r.raced && source === 'on_device')
    record({ task: p.task, source: 'in_cloud', ms: Math.round(performance.now() - t0), privateContext: false, gated: hasPrivate, raced: true, sent: clip(p.publicPrompt), heldBack: p.heldBack });
  record({
    task: p.task,
    source,
    ms,
    privateContext: false,
    gated,
    ...(source === 'in_cloud' ? { sent: clip(p.publicPrompt), heldBack: p.heldBack } : {}),
    ...(r.raced ? { raced: true, sent: clip(p.publicPrompt), heldBack: p.heldBack } : {}),
  });
  return { value, source, ms, gated };
}

const RACE_AFTER_MS = 800;

/**
 * Device-first with a latency cap. Only ever called with the shareable prompt.
 * - Device produces its first suggestion within 800 ms: device wins, cloud never starts.
 * - Otherwise (or the device fails): start the cloud too and take whichever completes first.
 */
async function raceDeviceCloud(prompt: string, onPartial: ((o: string[]) => void) | undefined, positional: boolean, max: number) {
  let firstToken = false;
  let cloudStarted = false;
  const device = streamText(
    fastModel(),
    prompt,
    (o) => {
      firstToken = true;
      if (!cloudStarted) onPartial?.(o);
    },
    positional,
    max,
  );
  const lead = await Promise.race([
    device.then(() => 'device' as const, () => 'failed' as const),
    new Promise<'timeout'>((res) => setTimeout(() => res('timeout'), RACE_AFTER_MS)),
  ]);
  if (lead === 'device' || (lead === 'timeout' && firstToken)) return { ...(await device), raced: false };
  cloudStarted = true;
  const cloud = streamText(cloudOnlyModel(), prompt, onPartial, positional, max).then((r) => ({ ...r, source: InferenceSource.IN_CLOUD as string }));
  const winner = await Promise.any([device, cloud]);
  return { ...winner, raced: true };
}

export type SceneBoard = { title: string; phrases: string[] };

export async function runScene(prompt: string, image: { data: string; mimeType: string }): Promise<Result<SceneBoard>> {
  const status = await deviceStatus('image');
  if (!navigator.onLine && status !== 'available') throw new NoModelError();
  const t0 = performance.now();
  const parts: Part[] = [{ type: 'text', text: prompt }, { type: 'inlineData', inlineData: image }];
  const r = await sceneModel().generateContent(parts);
  const source = toSource(r.response.inferenceSource);
  const parsed = parseJson<SceneBoard>(r.response.text());
  const value = { title: String(parsed.title || 'This place').slice(0, 40), phrases: cleanOptions(parsed.phrases, 12) };
  if (!value.phrases.length) throw new EmptyResultError();
  const ms = Math.round(performance.now() - t0);
  record({
    task: 'scene',
    source,
    ms,
    privateContext: false,
    gated: false,
    ...(source === 'in_cloud' ? { sent: clip(prompt) + '\n[+ your photo, resized to 768px]', heldBack: [] } : {}),
  });
  return { value, source, ms, gated: false };
}

// ---------- self-test: proves each path with one fixed, non-private prompt ----------

export type SelfTestRow = { path: string; mode: string; ok: boolean; source?: Source; ms?: number; sample?: string; error?: string };

const TEST_PROMPT =
  'They tapped these words: "want water cold". Write 3 short first-person sentences that mean exactly that. ' +
  PLAIN +
  'Respond as JSON: {"options": ["...", "...", "..."]}';

const cloudOnlyModel = () =>
  model('cloud-only', () =>
    getGenerativeModel(getAIInstance(), {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model: config('cloud_model'),
        generationConfig: { responseMimeType: 'application/json', responseSchema: optionsSchema },
      },
    }),
  );

export async function selfTest(): Promise<{ text: DeviceStatus; image: DeviceStatus; online: boolean; rows: SelfTestRow[] }> {
  const [text, image] = await Promise.all([deviceStatus('text'), deviceStatus('image')]);
  const run = async (path: string, mode: string, m: () => GenerativeModel): Promise<SelfTestRow> => {
    const t0 = performance.now();
    try {
      const r = await m().generateContent(TEST_PROMPT);
      const opts = cleanOptions(parseJson<{ options: string[] }>(r.response.text()).options, 3);
      const source = toSource(r.response.inferenceSource);
      const ms = Math.round(performance.now() - t0);
      record({ task: 'test', source, ms, privateContext: false, gated: false, ...(source === 'in_cloud' ? { sent: TEST_PROMPT, heldBack: [] } : {}) });
      return { path, mode, ok: opts.length > 0, source, ms, sample: opts[0] };
    } catch (e) {
      return { path, mode, ok: false, ms: Math.round(performance.now() - t0), error: (e as Error).message?.slice(0, 140) };
    }
  };
  const rows: SelfTestRow[] = [];
  rows.push(text === 'available' ? await run('Private (on-device only)', 'ONLY_ON_DEVICE', privateModel) : { path: 'Private (on-device only)', mode: 'ONLY_ON_DEVICE', ok: false, error: `On-device model: ${text}` });
  rows.push(await run('Fast (prefer on-device)', 'PREFER_ON_DEVICE', fastModel));
  rows.push(navigator.onLine ? await run('Cloud only (comparison)', 'ONLY_IN_CLOUD', cloudOnlyModel) : { path: 'Cloud only (comparison)', mode: 'ONLY_IN_CLOUD', ok: false, error: 'Offline' });
  rows.push(await sceneTest());
  return { text, image, online: navigator.onLine, rows };
}

/** Draws a tiny menu, sends it through the multimodal scene model, and checks it read the dishes. */
async function sceneTest(): Promise<SelfTestRow> {
  const path = 'Photo board (multimodal)';
  const mode = 'PREFER_IN_CLOUD';
  const t0 = performance.now();
  try {
    const c = document.createElement('canvas');
    c.width = 360;
    c.height = 220;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#111';
    g.font = 'bold 26px sans-serif';
    g.fillText('CAFE MENU', 20, 40);
    g.font = '22px sans-serif';
    ['Tea  $2', 'Pancakes  $6', 'Tomato soup  $5'].forEach((t, i) => g.fillText(t, 20, 90 + i * 40));
    const data = c.toDataURL('image/jpeg', 0.9).split(',')[1];
    const r = await sceneModel().generateContent([
      { type: 'text', text: 'List what this menu offers as JSON: {"title": "...", "phrases": ["I would like ..."]}' },
      { type: 'inlineData', inlineData: { data, mimeType: 'image/jpeg' } },
    ]);
    const parsed = parseJson<SceneBoard>(r.response.text());
    const all = JSON.stringify(parsed).toLowerCase();
    const ok = ['tea', 'pancake', 'soup'].filter((w) => all.includes(w)).length >= 2;
    const source = toSource(r.response.inferenceSource);
    const ms = Math.round(performance.now() - t0);
    record({ task: 'test', source, ms, privateContext: false, gated: false, ...(source === 'in_cloud' ? { sent: 'Self-test: list what this menu offers.\n[+ a generated test image of a cafe menu]', heldBack: [] } : {}) });
    return { path, mode, ok, source, ms, sample: parsed.phrases?.[0] };
  } catch (e) {
    return { path, mode, ok: false, ms: Math.round(performance.now() - t0), error: (e as Error).message?.slice(0, 140) };
  }
}
