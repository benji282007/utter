import { useEffect, useRef, useState } from 'react';
import type { SayFn } from '../App';
import { EmptyResultError, NoModelError, runOptions } from '../lib/ai';
import { expandPrompt, type Tone } from '../lib/prompts';
import { fringeStore, phrasesStore, settingsStore, toneStore } from '../lib/store';
import { Suggestions, type SuggestState } from './Suggestions';

/**
 * Core vocabulary: the high-frequency words that make up most of everyday speech, colour-coded with
 * the Fitzgerald Key used on most AAC boards. Every word has a fixed position at every screen width,
 * so motor memory stays reliable.
 */
type Kind = 'people' | 'verb' | 'desc' | 'question' | 'noun' | 'social';
const W = (w: string, k: Kind) => ({ w, k });
// Columns 1-5 of every row are the phone (compact) board, so each word keeps the same row and
// column on phone and tablet: one motor plan across devices.
const CORE_ROWS = [
  [W('I', 'people'), W('you', 'people'), W('want', 'verb'), W('need', 'verb'), W('help', 'verb'), W('me', 'people'), W('we', 'people'), W('he', 'people'), W('she', 'people'), W('they', 'people')],
  [W('is', 'verb'), W('can', 'verb'), W('get', 'verb'), W('go', 'verb'), W('stop', 'verb'), W('do', 'verb'), W('make', 'verb'), W('put', 'verb'), W('look', 'verb'), W('open', 'verb')],
  [W('not', 'social'), W('don’t', 'social'), W('more', 'desc'), W('finished', 'desc'), W('like', 'verb'), W('again', 'desc'), W('good', 'desc'), W('bad', 'desc'), W('feel', 'verb'), W('drink', 'verb')],
  [W('what', 'question'), W('where', 'question'), W('it', 'people'), W('my', 'people'), W('eat', 'verb'), W('that', 'people'), W('in', 'social'), W('on', 'social'), W('up', 'social'), W('here', 'social')],
];
/**
 * Phone board: the left half of the full board (20 core words, 5 across), so every word is visible with
 * no scrolling AND sits in exactly the same row and column as on a tablet.
 */
const COMPACT_ROWS = CORE_ROWS.map((row) => row.slice(0, 5));

function useNarrow() {
  const q = '(max-width: 640px)';
  const [narrow, setNarrow] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

const FRINGE = [
  W('water', 'noun'), W('food', 'noun'), W('bathroom', 'noun'), W('bed', 'noun'), W('pain', 'noun'), W('medicine', 'noun'), W('doctor', 'noun'), W('family', 'noun'),
  W('home', 'noun'), W('outside', 'noun'), W('TV', 'noun'), W('music', 'noun'), W('phone', 'noun'), W('tired', 'desc'), W('hot', 'desc'), W('cold', 'desc'),
  W('when', 'question'), W('who', 'question'), W('why', 'question'), W('how', 'question'),
];
const CORE_KIND = new Map([...CORE_ROWS.flat(), ...FRINGE].map(({ w, k }) => [w.toLowerCase(), k]));

const LEGEND: [Kind, string][] = [
  ['people', 'People'],
  ['verb', 'Actions'],
  ['desc', 'Describing'],
  ['question', 'Questions'],
  ['noun', 'Things'],
  ['social', 'Little words'],
];

const LETTERS = ['abcdefg', 'hijklmn', 'opqrstu', 'vwxyz'];

export const QUICK: { t: string; cls?: string; icon: string }[] = [
  { t: 'Yes', cls: 'yes', icon: '✓' },
  { t: 'No', cls: 'no', icon: '✕' },
  { t: 'Wait, I’m typing', icon: '…' },
  { t: 'Please say that again', icon: '↺' },
  { t: 'Thank you', icon: '♡' },
  { t: 'I don’t know', icon: '?' },
];

const TONE_LABELS: Record<Tone, string> = { natural: 'Natural', polite: 'Polite', urgent: 'Urgent', funny: 'Funny' };

export function Talk({ onSpeak, onEdit, markStart }: { onSpeak: SayFn; onEdit: (t: string) => void; markStart: () => void }) {
  const [tokens, setTokens] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<SuggestState>({ kind: 'idle' });
  const [panel, setPanel] = useState<'core' | 'more' | 'abc'>('core');
  const { tone } = toneStore.use();
  const phrases = phrasesStore.use();
  const fringe = fringeStore.use().words;
  const { phoneBoard } = settingsStore.use();
  const compact = useNarrow() && phoneBoard !== 'full';
  const kindOf = (w: string): Kind =>
    CORE_KIND.get(w.toLowerCase()) ?? fringe.find((x) => x.w.toLowerCase() === w.toLowerCase())?.k ?? 'social';
  const fringeRows = Array.from({ length: Math.ceil(fringe.length / 10) }, (_, i) => fringe.slice(i * 10, i * 10 + 10));
  const seq = useRef(0);
  const taps = useRef(0);
  const keywords = [...tokens, draft.trim()].filter(Boolean).join(' ');

  // Predict as they compose. Every change bumps the sequence so stale answers are dropped.
  useEffect(() => {
    const n = ++seq.current;
    if (!keywords) {
      setState({ kind: 'idle' });
      return;
    }
    // Show loading straight away so old suggestions can never be picked for new words.
    setState({ kind: 'loading' });
    const t = setTimeout(async () => {
      try {
        const r = await runOptions(expandPrompt(keywords), (partial) => {
          if (n === seq.current) setState({ kind: 'loading', partial });
        });
        if (n !== seq.current) return;
        setState({ kind: 'ready', options: r.value, source: r.source, ms: r.ms, gated: r.gated, forInput: keywords });
      } catch (e) {
        if (n !== seq.current) return;
        console.warn(e);
        setState({
          kind: 'error',
          message:
            e instanceof NoModelError
              ? 'You’re offline and the on-device model isn’t ready. Quick phrases and My phrases still work.'
              : e instanceof EmptyResultError
                ? 'No good sentence for those words yet — add a word, or say them as they are.'
                : 'Couldn’t predict right now. You can still say exactly what you typed.',
        });
      }
    }, 350);
    return () => clearTimeout(t);
  }, [keywords, tone]);

  const tap = () => {
    if (!keywords) markStart();
    taps.current += 1;
  };

  const add = (w: string) => {
    tap();
    setTokens((s) => [...s, w]);
  };

  const reset = () => {
    setTokens([]);
    setDraft('');
    taps.current = 0;
  };

  // A tapped AI suggestion: spoken, but not counted as the person's own words.
  // Keystroke savings only counts messages that were actually composed.
  const sayPick = (t: string) => {
    onSpeak(t, { authored: false, taps: taps.current > 0 ? taps.current + 1 : undefined });
    reset();
  };
  const sayAsIs = () => {
    onSpeak(keywords, { authored: true, taps: taps.current > 0 ? taps.current + 1 : undefined });
    reset();
  };

  const letter = (ch: string) => {
    tap();
    setDraft((d) => d + ch);
  };
  const commitDraft = () => {
    if (!draft.trim()) return;
    setTokens((s) => [...s, draft.trim()]);
    setDraft('');
  };

  const grid = (words: { w: string; k: Kind }[][]) =>
    words.map((row, i) => (
      <div className="core-row" key={i} data-scan-group>
        {row.map(({ w, k }) => (
          <button key={w} className={`word fk-${k}`} onClick={() => add(w)}>
            {w}
          </button>
        ))}
      </div>
    ));

  return (
    <section className="panel" aria-label="Talk">
      <div className="quick-tiles" role="group" aria-label="Quick phrases" data-scan-group>
        {QUICK.map((q) => (
          <button key={q.t} className={`qtile ${q.cls ?? ''}`} onClick={() => onSpeak(q.t)}>
            <span className="qicon" aria-hidden>{q.icon}</span>
            {q.t}
          </button>
        ))}
      </div>

      <div className="usual" role="group" aria-label="My phrases" data-scan-group>
        <span className="row-label">★ My phrases</span>
        {phrases.items.length === 0 ? (
          <p className="hint small">Say something, then tap ☆ Save in the speak bar to keep it here. Arrange them in Me.</p>
        ) : (
          <div className="usual-cards">
            {phrases.items.map((p) => (
              <button key={p.id} className="usual-card" onClick={() => onSpeak(p.text, { authored: p.authored !== false })}>
                {p.text}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="builder card-flat">
        <div className="builder-row" data-scan-group>
          <span className="row-label">Your words</span>
          <div className="tokens">
            {tokens.map((t, i) => (
              <button key={`${t}-${i}`} className={`token fk-${kindOf(t)}`} onClick={() => setTokens((s) => s.filter((_, j) => j !== i))} aria-label={`Remove ${t}`}>
                {t} <span aria-hidden>×</span>
              </button>
            ))}
            <label htmlFor="kw" className="sr-only">Type a word</label>
            <input
              id="kw"
              className="kw"
              value={draft}
              placeholder={tokens.length ? 'add a word…' : 'Tap words below or type — “want water cold”'}
              autoComplete="off"
              onChange={(e) => {
                tap();
                const v = e.target.value;
                // A space or comma turns the typed word into a chip.
                if (/[ ,]$/.test(v) && v.trim()) {
                  setTokens((s) => [...s, ...v.trim().split(/[ ,]+/)]);
                  setDraft('');
                } else setDraft(v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Backspace' && !draft && tokens.length) setTokens((s) => s.slice(0, -1));
                // Enter says exactly what was typed. AI sentences are only spoken when chosen.
                if (e.key === 'Enter' && keywords) sayAsIs();
              }}
            />
          </div>
          {keywords && (
            <>
              <button className="ghost" onClick={sayAsIs} title="Say exactly these words">
                Say as is
              </button>
              <button className="ghost" onClick={reset} aria-label="Clear words">
                Clear
              </button>
            </>
          )}
        </div>
        <div className="tones" role="group" aria-label="Tone" data-scan-group>
          <span className="row-label">Tone</span>
          {(Object.keys(TONE_LABELS) as Tone[]).map((t) => (
            <button key={t} aria-pressed={tone === t} className={`tone ${tone === t ? 'on' : ''} tone-${t}`} onClick={() => toneStore.set({ tone: t })}>
              {TONE_LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      <div className="sugg-area" data-scan-group>
        {state.kind === 'idle' && !keywords && (
          <button className="try" onClick={() => { markStart(); setTokens(['want', 'water', 'cold']); }}>
            ▶ Try it: <b>want</b> <b>water</b> <b>cold</b>
          </button>
        )}
        <Suggestions
          state={state}
          onSpeak={sayPick}
          onPreview={(t) => {
            onEdit(t);
            reset();
          }}
          emptyHint="Tap a few words and Utter suggests full sentences. Nothing is said until you choose."
        />
      </div>

      <div className="core" role="group" aria-label="Words">
        <div className="core-head">
          <div className="seg-tabs" role="group" aria-label="Word board" data-scan-group>
            <button aria-pressed={panel === 'core'} className={panel === 'core' ? 'on' : ''} onClick={() => setPanel('core')}>Core words</button>
            <button aria-pressed={panel === 'more'} className={panel === 'more' ? 'on' : ''} onClick={() => setPanel('more')}>More words</button>
            <button aria-pressed={panel === 'abc'} className={panel === 'abc' ? 'on' : ''} onClick={() => setPanel('abc')}>ABC spell</button>
          </div>
          <div className="legend" aria-hidden>
            {LEGEND.map(([k, l]) => (
              <span key={k} className={`lg lg-${k}`}>{l}</span>
            ))}
          </div>
        </div>
        {!compact && <p className="board-scroll-hint">Swipe sideways for the full board, or turn your phone sideways.</p>}
        {panel === 'core' && (compact ? <div className="compact">{grid(COMPACT_ROWS)}</div> : grid(CORE_ROWS))}
        {panel === 'more' &&
          (fringeRows.length ? (
            // Phones: 5 per row in the same order, so nothing scrolls sideways.
            compact ? (
              <div className="compact">{grid(Array.from({ length: Math.ceil(fringe.length / 5) }, (_, i) => fringe.slice(i * 5, i * 5 + 5)))}</div>
            ) : (
              grid(fringeRows)
            )
          ) : (
            <p className="hint">No words yet. Add your own in Me → More words.</p>
          ))}
        {panel === 'abc' && (
          <>
            {LETTERS.map((row) => (
              <div className="core-row letters" key={row} data-scan-group>
                {row.split('').map((ch) => (
                  <button key={ch} className="word key" onClick={() => letter(ch)}>{ch}</button>
                ))}
              </div>
            ))}
            <div className="core-row letters" data-scan-group>
              <button className="word key wide" onClick={commitDraft} disabled={!draft.trim()}>Add word ␣</button>
              <button className="word key" onClick={() => setDraft((d) => d.slice(0, -1))} disabled={!draft} aria-label="Delete letter">⌫</button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
