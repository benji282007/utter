import { describe, expect, it, vi } from 'vitest';

// The AI layer imports Firebase; these tests only exercise pure logic, so stub it out.
vi.mock('../src/lib/firebase', () => ({
  config: (k: string) => ({ cloud_model: 'test', scene_cloud_model: 'test', max_suggestions: 4 } as Record<string, unknown>)[k],
  getAIInstance: () => {
    throw new Error('no AI in tests');
  },
  getDb: () => null,
  watchUser: () => () => {},
  isConfigured: false,
}));

import { partialOptions, slotOptions, EmptyResultError } from '../src/lib/ai';
import { detectChoices } from '../src/components/Listen';
import { importAll, phrasesStore, profileStore, settingsStore, fringeStore } from '../src/lib/store';

describe('partialOptions (streaming parser)', () => {
  it('returns only completed strings, in order', () => {
    expect(partialOptions('{"options": ["I want water.", "Could I get')).toEqual(['I want water.']);
  });
  it('handles escaped quotes', () => {
    expect(partialOptions('{"options": ["Say \\"hi\\" to her.", "Ok"]}')).toEqual(['Say "hi" to her.', 'Ok']);
  });
  it('keeps positions with empty strings', () => {
    expect(partialOptions('{"options": ["Yes.", "", "Why?"')).toEqual(['Yes.', '']);
  });
  it('ignores the "options" key itself', () => {
    expect(partialOptions('{"options": [')).toEqual([]);
  });
});

describe('slotOptions (positional reply cards)', () => {
  it('keeps order and strips list markers but not real numbers', () => {
    expect(slotOptions(['1. Yes please', '- No thanks', 'Why?', '2 coffees please'])).toEqual([
      'Yes please',
      'No thanks',
      'Why?',
      '2 coffees please',
    ]);
  });
  it('fills a missing 4th slot with a neutral reply', () => {
    expect(slotOptions(['Yes', 'No', 'When?'])).toEqual(['Yes', 'No', 'When?', 'Let me think about that.']);
  });
  it('rejects fewer than 3 or an empty early slot', () => {
    expect(() => slotOptions(['Yes', 'No'])).toThrow(EmptyResultError);
    expect(() => slotOptions(['Yes', '', 'Why?', 'x'])).toThrow(EmptyResultError);
  });
});

describe('detectChoices (either/or without a model)', () => {
  it.each([
    ['Do you want tea or coffee?', ['Tea', 'Coffee']],
    ['Would you like the pasta or the chicken salad?', ['Pasta', 'Chicken salad']],
    ['Shall we go to the park, the beach or stay home?', ['Go to the park', 'Beach', 'Stay home']],
    ['How are you feeling today?', []],
  ])('%s', (q, expected) => {
    expect(detectChoices(q)).toEqual(expected);
  });
});

describe('importAll (backup validation)', () => {
  it('rejects files that are not Utter backups', () => {
    expect(() => importAll('{"app":"other"}')).toThrow();
  });
  it('clamps settings, drops bad items and de-duplicates ids and words', () => {
    importAll(
      JSON.stringify({
        app: 'utter',
        profile: { name: 'Sam', rate: 9, facts: ['bad', { id: 'a', text: 'I have ALS', shareable: false }] },
        phrases: { items: [{ id: 'x', text: 'Hi' }, { id: 'x', text: 'Bye', authored: false }, 'junk'] },
        settings: { scanMs: 0, scanStartMs: 99999, phoneBoard: 'weird', dark: 'yes' },
        fringe: { words: [{ w: 'Water', k: 'noun' }, { w: 'water', k: 'noun' }, { w: 'Priya', k: 'nonsense' }] },
      }),
    );
    expect(profileStore.get().rate).toBe(1.6);
    expect(profileStore.get().facts).toEqual([{ id: 'a', text: 'I have ALS', shareable: false }]);
    const items = phrasesStore.get().items;
    expect(items.map((p) => p.text)).toEqual(['Hi', 'Bye']);
    expect(new Set(items.map((p) => p.id)).size).toBe(2);
    expect(items[1].authored).toBe(false);
    expect(settingsStore.get().scanMs).toBe(600);
    expect(settingsStore.get().scanStartMs).toBe(3000);
    expect(settingsStore.get().phoneBoard).toBe('compact');
    expect(typeof settingsStore.get().dark).toBe('boolean');
    expect(fringeStore.get().words).toEqual([
      { w: 'Water', k: 'noun' },
      { w: 'Priya', k: 'noun' },
    ]);
  });
});

import { mask, expandPrompt } from '../src/lib/prompts';

describe('mask (private words never reach the cloud)', () => {
  it('replaces private terms case-insensitively as whole words, reusing placeholders', () => {
    const map: Record<string, string> = {};
    expect(mask('priya pick up 5, tell PRIYA', ['Priya', 'ALS'], map)).toBe('[private 1] pick up 5, tell [private 1]');
    expect(map).toEqual({ '[private 1]': 'Priya' });
    expect(mask('Priyanka and also', ['Priya', 'ALS'], {})).toBe('Priyanka and also');
  });
  it('the public prompt hides private words the person typed, the private one keeps them', () => {
    profileStore.set((s) => ({ ...s, name: 'Sam', facts: [{ id: 'x', text: 'my daughter is Priya', shareable: false }, { id: 'y', text: 'I have ALS', shareable: false }] }));
    const g = expandPrompt('priya pick up 5');
    expect(g.publicPrompt).not.toMatch(/priya/i);
    expect(g.publicPrompt).toContain('[private 1] pick up 5');
    expect(g.privatePrompt).toContain('priya pick up 5');
    expect(g.restore).toEqual({ '[private 1]': 'Priya' });
    expect(g.heldBack.join(' ')).toContain('“Priya” → sent only as [private 1]');
  });
});

import { applySayAs } from '../src/lib/sayAs';

describe('applySayAs (pronunciation, audio only)', () => {
  it('replaces whole words case-insensitively and ignores bad lines', () => {
    const rules = 'Priya = Preeya\nbad line\n = nothing\nALS = A L S';
    expect(applySayAs('Please call Priya and priya’s friend.', rules)).toBe('Please call Preeya and Preeya’s friend.');
    expect(applySayAs('I have ALS', rules)).toBe('I have A L S');
    expect(applySayAs('Priyanka', rules)).toBe('Priyanka');
    expect(applySayAs('unchanged', '')).toBe('unchanged');
  });
});
