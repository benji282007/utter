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

  return { text: lines.join('\n'), heldBack };
}

export const TONES = {
  natural: 'natural',
  polite: 'polite and warm',
  urgent: 'urgent, short and clear — this matters now',
  funny: 'light and funny, like a friend joking',
} as const;
export type Tone = keyof typeof TONES;

// What each tone looks like, so the model actually changes the wording (a bare "tone: funny" hint was ignored).
const TONE_HOW: Record<Exclude<Tone, 'natural'>, string> = {
  polite: 'add please / thank you / would you mind, soft and warm. E.g. "Could I have a blanket, please? Thank you."',
  urgent: 'very short and direct, say it matters now. E.g. "Blanket, now please." / "I need a blanket right away."',
  funny: 'add a light, friendly joke or playful wording, still clearly asking for the same thing. E.g. "Blanket please — I\u2019m turning into an ice lolly."',
};
/** The selected tone as a firm instruction for the given sentences ('' for natural). */
export function toneRule(which: string): string {
  const tone = toneStore.get().tone;
  if (tone === 'natural') return '';
  return `TONE: ${which} MUST sound ${TONES[tone]} — ${TONE_HOW[tone]} Keep the same meaning. `;
}

const ROLE =
  'You help a person who cannot speak aloud say what THEY mean. Write in first person, plain everyday spoken English. ' +
  'Never add requests, facts, people, places or feelings they did not express. No poetry, no narration, no explanations.';

// Words in private facts that are not names or terms worth hiding.
const COMMON = new Set(['i', 'my', 'me', 'have', 'has', 'is', 'am', 'the', 'a', 'an', 'and', 'of', 'to', 'in', 'on', 'with', 'daughter', 'son', 'wife', 'husband', 'mum', 'mom', 'dad', 'friend', 'love', 'like', 'live', 'work', 'at']);

/**
 * Private terms: the person's name, plus names and terms inside Private facts (e.g. "Priya", "ALS").
 * Anything bound for the cloud has them swapped for placeholders, which are swapped back in the answer,
 * so even words the person types never reveal them.
 */
function privateTerms(): string[] {
  const p = profileStore.get();
  const terms = new Set<string>();
  if (p.name.trim()) terms.add(p.name.trim());
  for (const f of p.facts) {
    if (f.shareable) continue;
    for (const w of f.text.split(/[^\p{L}\p{N}'’-]+/u)) {
      if (w.length < 2 || COMMON.has(w.toLowerCase())) continue;
      if (/^\p{Lu}/u.test(w)) terms.add(w); // names and acronyms (Priya, ALS)
    }
  }
  return [...terms].sort((a, b) => b.length - a.length);
}

export function mask(text: string, terms: string[], map: Record<string, string>): string {
  let out = text;
  for (const term of terms) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu');
    if (!re.test(out)) continue;
    let token = Object.keys(map).find((k) => map[k].toLowerCase() === term.toLowerCase());
    if (!token) {
      token = `[private ${Object.keys(map).length + 1}]`;
      map[token] = term;
    }
    out = out.replace(re, token);
  }
  return out;
}

function gated(task: GatedPrompt['task'], input: string, build: (ctx: string, input: string) => string): GatedPrompt {
  const priv = context(true);
  const pub = context(false);
  const restore: Record<string, string> = {};
  const maskedInput = mask(input, privateTerms(), restore);
  const heldBack = [...pub.heldBack, ...Object.entries(restore).map(([token, term]) => `“${term}” → sent only as ${token}`)];
  const keepTokens = Object.keys(restore).length
    ? `\nKeep any ${Object.keys(restore).join(', ')} placeholders exactly as written; they stand for private words.`
    : '';
  return {
    task,
    privatePrompt: build(priv.text, input),
    publicPrompt: build(pub.text, maskedInput) + keepTokens,
    heldBack,
    restore,
  };
}

/**
 * Small on-device models tend to embellish ("My throat is parched…"). People who use AAC want their own,
 * ordinary words, so every sentence-writing prompt carries this rule and a worked example.
 */
export const PLAIN =
  'Use plain, everyday spoken English, the way people actually talk. Do not add facts, reasons or details that ' +
  'were not in their words, and no flowery adjectives or drama — except what a TONE instruction asks for ' +
  '(a funny tone may joke, an urgent one may sound urgent). Example (natural tone): "need blanket" → "I need a blanket.", ' +
  '"Can I have a blanket?", "Could you get me a blanket, please?" — not "I am freezing and desperately need warmth." ';

export function expandPrompt(keywords: string): GatedPrompt {
  return gated(
    'expand',
    keywords,
    (ctx, kw) =>
      `${ROLE}\n${ctx}\n\nThey tapped these words, in this order: "${kw}".\n` +
      'Write 4 short sentences (under 14 words) that say exactly what these words mean. ' +
      'Sentence 1 MUST be their own words in the same order with only the smallest grammar fixes ' +
      '(add only little words like a, the, is, to, some) — this keeps their own voice first. ' +
      'Sentences 2-4 may rephrase (polite request, question form, statement) but must keep the same meaning. ' +
      PLAIN +
      toneRule('Sentences 2-4') +
      'Respond as JSON: {"options": ["...", "...", "...", "..."]}',
  );
}

export function replyPrompt(partnerSaid: string): GatedPrompt {
  return gated(
    'reply',
    partnerSaid.slice(0, 300),
    (ctx, said) =>
      `${ROLE}\n${ctx}\n\nSomeone just said to them: "${said}".\n` +
      'Write exactly 4 replies they could say back, each under 14 words, in this order: ' +
      '1) a positive answer (yes / agree / sounds good), 2) a negative answer (no / not now / I\'m not sure), ' +
      '3) a short follow-up question, ' +
      '4) a reply that uses only facts stated above about them — if none fit, "Let me think about that." ' +
      'If it is an open question (not yes/no), replies 1 and 2 must stay general ("Good, thanks." / "I’ll tell you in a moment.") ' +
      'and must not invent events, places, people or facts. ' +
      PLAIN.replace(/Example.*$/, '') +
      'Respond as JSON: {"options": ["...", "...", "...", "..."]}',
  );
}

export const SCENE_PROMPT =
  'This photo shows a place or thing in front of a person who cannot speak aloud. ' +
  'Make a communication board for this exact situation: a short title (2-4 words) and 10 phrases ' +
  'they would want to say here, first person, each under 8 words. ' +
  'Name specific items you can read or see in the photo (dishes, products, signs). ' +
  'Word each phrase the way a person would say it out loud, e.g. "I\u2019d like the soup, please." ' +
  'Do not read out prices, except in a question about one ("How much is the soup?"). ' +
  'Include at least one request for help and one question. ' +
  'Respond as JSON: {"title": "...", "phrases": ["..."]}';
