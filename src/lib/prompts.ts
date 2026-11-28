import type { GatedPrompt } from './ai';
import { memoryExamples, profileStore, recentTurns, toneStore, type Fact } from './store';

/**
 * Builds a private and a public (shareable-only) version of each prompt.
 * Prompts are short and single-turn because the on-device model is single-turn only.
 *
 * Private-only context: name, Private facts, the live conversation, and sentences the person
 * wrote themselves (voice memory). Shareable context: Shareable facts, speaking style, tone.
 */

type Ctx = { text: string; heldBack: string[] };

function context(includePrivate: boolean): Ctx {
  const p = profileStore.get();
  const lines: string[] = [];
  const heldBack: string[] = [];

  const allFacts = p.facts.filter((f) => f.text.trim());
  const facts: Fact[] = allFacts.filter((f) => includePrivate || f.shareable);
  const privateFacts = allFacts.filter((f) => !f.shareable);

  if (p.name) {
    if (includePrivate) lines.push(`Their name is ${p.name}.`);
    else heldBack.push('Your name');
  }
  if (facts.length) lines.push('About them: ' + facts.map((f) => f.text.trim()).join('; ') + '.');
  if (!includePrivate && privateFacts.length)
    heldBack.push(...privateFacts.map((f) => `Private fact: ${f.text.trim()}`));
  if (p.style) lines.push(`Their speaking style: ${p.style}.`);

  const mem = memoryExamples(6);
  if (mem.length) {
    if (includePrivate)
      lines.push('Sentences they wrote themselves (match their wording and rhythm):\n' + mem.map((m) => `- ${m}`).join('\n'));
    else heldBack.push(`${mem.length} sentences from your voice memory`);
  }
  const turns = recentTurns(4);
  if (turns.length) {
    if (includePrivate)
      lines.push(
        'Recent conversation:\n' +
          turns.map((t) => `${t.who === 'me' ? 'They said' : 'Partner said'}: ${t.text.slice(0, 160)}`).join('\n'),
      );
    else heldBack.push(`The last ${turns.length} lines of conversation`);
  }

  const tone = toneStore.get().tone;
  if (tone !== 'natural') lines.push(`Tone for this message: ${TONES[tone]}.`);
  return { text: lines.join('\n'), heldBack };
}

export const TONES = {
  natural: 'natural',
  polite: 'polite and warm',
  urgent: 'urgent, short and clear — this matters now',
  funny: 'light and funny, like a friend joking',
} as const;
export type Tone = keyof typeof TONES;

const ROLE =
  'You help a person who cannot speak aloud say what THEY mean. Write in first person, plain everyday spoken English. ' +
  'Never add requests, facts, people, places or feelings they did not express. No poetry, no narration, no explanations.';

function gated(task: GatedPrompt['task'], build: (ctx: string) => string): GatedPrompt {
  const priv = context(true);
  const pub = context(false);
  return { task, privatePrompt: build(priv.text), publicPrompt: build(pub.text), heldBack: pub.heldBack };
}

export function expandPrompt(keywords: string): GatedPrompt {
  return gated(
    'expand',
    (ctx) =>
      `${ROLE}\n${ctx}\n\nThey tapped these words, in this order: "${keywords}".\n` +
      'Write 4 short sentences (under 14 words) that say exactly what these words mean. ' +
      'Sentence 1 MUST be their own words in the same order with only the smallest grammar fixes ' +
      '(add only little words like a, the, is, to, some) — this keeps their own voice first. ' +
      'Sentences 2-4 may rephrase (polite request, question form, statement) but must keep the same meaning. ' +
      'Respond as JSON: {"options": ["...", "...", "...", "..."]}',
  );
}

export function replyPrompt(partnerSaid: string): GatedPrompt {
  return gated(
    'reply',
    (ctx) =>
      `${ROLE}\n${ctx}\n\nSomeone just said to them: "${partnerSaid.slice(0, 300)}".\n` +
      'Write exactly 4 replies they could say back, each under 14 words, in this order: ' +
      '1) a positive answer (yes / agree / sounds good), 2) a negative answer (no / not now / I\'m not sure), ' +
      '3) a short follow-up question, ' +
      '4) a reply that uses only facts stated above about them — if none fit, "Let me think about that." ' +
      'If it is an open question (not yes/no), replies 1 and 2 must stay general ("Good, thanks." / "I’ll tell you in a moment.") ' +
      'and must not invent events, places, people or facts. ' +
      'Respond as JSON: {"options": ["...", "...", "...", "..."]}',
  );
}

export const SCENE_PROMPT =
  'This photo shows a place or thing in front of a person who cannot speak aloud. ' +
  'Make a communication board for this exact situation: a short title (2-4 words) and 10 phrases ' +
  'they would want to say here, first person, each under 8 words. ' +
  'Name specific items you can read or see in the photo (dishes, products, signs, prices). ' +
  'Include at least one request for help and one question. ' +
  'Respond as JSON: {"title": "...", "phrases": ["..."]}';
