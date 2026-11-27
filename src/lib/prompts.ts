import type { GatedPrompt } from './ai';
import { memoryExamples, profileStore, recentTurns, toneStore, type Fact } from './store';

/**
 * Builds a private and a public (shareable-only) version of each prompt.
 * Prompts are short and single-turn because the on-device model is single-turn only.
 *
 * Private-only context: name, Private facts, the live conversation, and the person's own past
 * sentences (their "voice memory"). Shareable context: Shareable facts, speaking style, tone.
 */

function context(includePrivate: boolean) {
  const p = profileStore.get();
  const facts: Fact[] = p.facts.filter((f) => f.text.trim() && (includePrivate || f.shareable));
  const lines: string[] = [];
  if (p.name && includePrivate) lines.push(`Their name is ${p.name}.`);
  if (facts.length) lines.push('About them: ' + facts.map((f) => f.text.trim()).join('; ') + '.');
  if (p.style) lines.push(`Their speaking style: ${p.style}.`);
  if (includePrivate) {
    const mem = memoryExamples(8);
    if (mem.length) lines.push('Sentences they often say (copy their wording and rhythm):\n' + mem.map((m) => `- ${m}`).join('\n'));
    const turns = recentTurns(6);
    if (turns.length)
      lines.push(
        'Recent conversation:\n' +
          turns.map((t) => `${t.who === 'me' ? 'They said' : 'Partner said'}: ${t.text}`).join('\n'),
      );
  }
  const tone = toneStore.get().tone;
  if (tone !== 'natural') lines.push(`Tone for this message: ${TONES[tone]}.`);
  return lines.join('\n');
}

export const TONES = {
  natural: 'natural',
  polite: 'polite and warm',
  urgent: 'urgent, short and clear — this matters now',
  funny: 'light and funny, like a friend joking',
} as const;
export type Tone = keyof typeof TONES;

function hasPrivate() {
  const p = profileStore.get();
  return (
    Boolean(p.name) ||
    p.facts.some((f) => f.text.trim() && !f.shareable) ||
    recentTurns(1).length > 0 ||
    memoryExamples(1).length > 0
  );
}

const ROLE =
  'You are the voice of a person who cannot speak aloud and uses this app to talk. ' +
  'Write exactly what THEY would say to the person in front of them: first person, plain everyday spoken English, ' +
  'the kind of thing people really say. No poetry, no narration, no explanations.';

export function expandPrompt(keywords: string): GatedPrompt {
  const build = (priv: boolean) =>
    `${ROLE}\n${context(priv)}\n\nThey tapped these words: "${keywords}".\n` +
    'Write 4 different full sentences they most likely mean, most likely first. ' +
    'Use every tapped word or its meaning. Each under 14 words. ' +
    'Cover different intents: a request, a statement, a question, and how they feel. ' +
    'Respond as JSON: {"options": ["...", "...", "...", "..."]}';
  return { task: 'expand', privatePrompt: build(true), publicPrompt: build(false), hasPrivate: hasPrivate() };
}

export function replyPrompt(partnerSaid: string): GatedPrompt {
  const build = (priv: boolean) =>
    `${ROLE}\n${context(priv)}\n\nSomeone just said to them: "${partnerSaid}".\n` +
    'Write 4 replies they could say back, each under 14 words, in this order: ' +
    '1) yes or agree, 2) no or decline, 3) a follow-up question, ' +
    '4) a personal reply that uses what you know about them. ' +
    'Respond as JSON: {"options": ["...", "...", "...", "..."]}';
  return { task: 'reply', privatePrompt: build(true), publicPrompt: build(false), hasPrivate: hasPrivate() };
}

export const SCENE_PROMPT =
  'This photo shows a place or thing in front of a person who cannot speak aloud. ' +
  'Make a communication board for this exact situation: a short title (2-4 words) and 10 phrases ' +
  'they would want to say here, first person, each under 8 words. ' +
  'Name specific items you can read or see in the photo (dishes, products, signs, prices). ' +
  'Include at least one request for help and one question. ' +
  'Respond as JSON: {"title": "...", "phrases": ["..."]}';
