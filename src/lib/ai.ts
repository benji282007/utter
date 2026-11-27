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

export type DeviceStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported';
export type Source = 'on_device' | 'in_cloud';
export type Task = 'expand' | 'reply' | 'scene';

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
};

export const telemetry = createStore<{ calls: CallLog[]; totals: Record<Source, number> }>('utter.telemetry', {
  calls: [],
  totals: { on_device: 0, in_cloud: 0 },
});

function record(c: Omit<CallLog, 'id' | 'at'>) {
  telemetry.set((s) => ({
    calls: [{ ...c, id: uid(), at: Date.now() }, ...s.calls].slice(0, 60),
    totals: { ...s.totals, [c.source]: (s.totals[c.source] ?? 0) + 1 },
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
const optionsSchema = Schema.object({ properties: { options: Schema.array({ items: Schema.string() }) } });

const sceneJson = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    phrases: { type: 'array', items: { type: 'string' }, minItems: 6, maxItems: 12 },
  },
  required: ['title', 'phrases'],
};
const sceneSchema = Schema.object({
  properties: { title: Schema.string(), phrases: Schema.array({ items: Schema.string() }) },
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

function cleanOptions(list: unknown, max: number): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list
    .map((s) =>
      String(s)
        .trim()
        // Strip list markers like "1. " or "- " but keep real numbers ("2 coffees please").
        .replace(/^(?:\d+[.)]\s+|[-*•]\s+)/, '')
        .replace(/^["“']|["”']$/g, '')
        .trim(),
    )
    .filter((s) => s.length > 0 && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()))
    .slice(0, max);
}

/** Only claim "on device" when the SDK says so; anything unknown is reported as cloud. */
const toSource = (s: string | undefined): Source => (s === InferenceSource.ON_DEVICE ? 'on_device' : 'in_cloud');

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
};

export type Result<T> = { value: T; source: Source; ms: number; gated: boolean };

export async function runOptions(p: GatedPrompt): Promise<Result<string[]>> {
  const max = Math.max(3, Math.min(6, Number(config('max_suggestions')) || 4));
  const status = await deviceStatus();
  const t0 = performance.now();

  // Rule 2: private context never leaves the device.
  const hasPrivate = p.heldBack.length > 0;
  if (hasPrivate && status === 'available') {
    try {
      const r = await privateModel().generateContent(p.privatePrompt);
      const value = cleanOptions(parseJson<{ options: string[] }>(r.response.text()).options, max);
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

  // Rule 1: everything else prefers on-device and falls back to cloud.
  const r = await fastModel().generateContent(p.publicPrompt);
  const source = toSource(r.response.inferenceSource);
  const value = cleanOptions(parseJson<{ options: string[] }>(r.response.text()).options, max);
  if (!value.length) throw new EmptyResultError();
  const ms = Math.round(performance.now() - t0);
  // Only count it as "held back" when the cloud really got less than the full prompt.
  const gated = source === 'in_cloud' && hasPrivate;
  record({
    task: p.task,
    source,
    ms,
    privateContext: false,
    gated,
    ...(source === 'in_cloud' ? { sent: p.publicPrompt.slice(0, 1200), heldBack: p.heldBack } : {}),
  });
  return { value, source, ms, gated };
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
    ...(source === 'in_cloud' ? { sent: prompt.slice(0, 1200) + '\n[+ your photo]', heldBack: [] } : {}),
  });
  return { value, source, ms, gated: false };
}
