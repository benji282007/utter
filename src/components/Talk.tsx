import { useEffect, useRef, useState } from 'react';
import { NoModelError, runOptions } from '../lib/ai';
import { expandPrompt, type Tone } from '../lib/prompts';
import { memoryStore, toneStore, topPhrases } from '../lib/store';
import { Suggestions, type SuggestState } from './Suggestions';

/**
 * Core vocabulary, colour-coded with the Fitzgerald Key used on most AAC boards, so people who
 * already use AAC (and their speech therapists) recognise the layout instantly.
 */
type Kind = 'people' | 'verb' | 'desc' | 'question' | 'noun' | 'social';
const W = (w: string, k: Kind) => ({ w, k });
const CORE_ROWS = [
  [W('I', 'people'), W('you', 'people'), W('we', 'people'), W('family', 'people'), W('want', 'verb'), W('need', 'verb'), W('go', 'verb'), W('stop', 'verb'), W('help', 'verb'), W('like', 'verb')],
  [W('eat', 'verb'), W('drink', 'verb'), W('feel', 'verb'), W('don’t', 'social'), W('more', 'desc'), W('good', 'desc'), W('bad', 'desc'), W('tired', 'desc'), W('cold', 'desc'), W('hot', 'desc')],
  [W('what', 'question'), W('where', 'question'), W('when', 'question'), W('who', 'question'), W('water', 'noun'), W('bathroom', 'noun'), W('pain', 'noun'), W('home', 'noun'), W('music', 'noun'), W('phone', 'noun')],
];
const KIND_OF = new Map(CORE_ROWS.flat().map(({ w, k }) => [w.toLowerCase(), k]));
const kindOf = (w: string): Kind => KIND_OF.get(w.toLowerCase()) ?? 'social';

const LEGEND: [Kind, string][] = [
  ['people', 'People'],
  ['verb', 'Actions'],
  ['desc', 'Describing'],
  ['question', 'Questions'],
  ['noun', 'Things'],
  ['social', 'Little words'],
];

const QUICK: { t: string; cls?: string; icon?: string }[] = [
  { t: 'Yes', cls: 'yes', icon: '✓' },
  { t: 'No', cls: 'no', icon: '✕' },
  { t: 'Wait, I’m typing', icon: '…' },
  { t: 'Please say that again', icon: '↺' },
  { t: 'Thank you', icon: '♡' },
  { t: 'I don’t know', icon: '?' },
];

const TONE_LABELS: Record<Tone, string> = { natural: 'Natural', polite: 'Polite', urgent: 'Urgent', funny: 'Funny' };

export function Talk({
  onSpeak,
  onEdit,
  markStart,
  onEmergency,
}: {
  onSpeak: (t: string) => void;
  onEdit: (t: string) => void;
  markStart: () => void;
  onEmergency: () => void;
}) {
  const [tokens, setTokens] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<SuggestState>({ kind: 'idle' });
  const { tone } = toneStore.use();
  memoryStore.use();
  const usual = topPhrases(10).filter((p) => !QUICK.some((q) => q.t === p)).slice(0, 4);
  const seq = useRef(0);
  const keywords = [...tokens, draft.trim()].filter(Boolean).join(' ');

  // Predict as they compose: debounce, drop stale answers, re-run when tone changes.
  useEffect(() => {
    if (!keywords) {
      setState({ kind: 'idle' });
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setState({ kind: 'loading' });
      try {
        const r = await runOptions(expandPrompt(keywords));
        if (n !== seq.current) return;
        setState({ kind: 'ready', options: r.value, source: r.source, ms: r.ms, gated: r.gated });
      } catch (e) {
        if (n !== seq.current) return;
        console.warn(e);
        setState({
          kind: 'error',
          message:
            e instanceof NoModelError
              ? 'You’re offline and the on-device model isn’t ready. Quick phrases and saved boards still work.'
              : 'Couldn’t predict right now. You can still say exactly what you typed.',
        });
      }
    }, 350);
    return () => clearTimeout(t);
  }, [keywords, tone]);

  const add = (w: string) => {
    if (!keywords) markStart();
    setTokens((s) => [...s, w]);
  };

  const reset = () => {
    setTokens([]);
    setDraft('');
  };

  const say = (t: string) => {
    onSpeak(t);
    reset();
  };

  return (
    <section className="panel" aria-label="Talk">
      <div className="quick-tiles" role="group" aria-label="Quick phrases" data-scan-group>
        <button className="qtile sos" onClick={onEmergency}>
          <span className="qicon" aria-hidden>!</span>Help / Emergency
        </button>
        {QUICK.map((q) => (
          <button key={q.t} className={`qtile ${q.cls ?? ''}`} onClick={() => onSpeak(q.t)}>
            <span className="qicon" aria-hidden>{q.icon}</span>
            {q.t}
          </button>
        ))}
      </div>

      {usual.length > 0 && (
        <div className="usual" role="group" aria-label="Your usual phrases" data-scan-group>
          <span className="row-label">★ Your usual</span>
          <div className="usual-cards">
            {usual.map((q) => (
              <button key={q} className="usual-card" onClick={() => onSpeak(q)}>
                “{q}”
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="builder card-flat">
        <div className="builder-row" data-scan-group>
          <span className="row-label">Your words</span>
          <div className="tokens">
            {tokens.map((t, i) => (
              <button
                key={`${t}-${i}`}
                className={`token fk-${kindOf(t)}`}
                onClick={() => setTokens((s) => s.filter((_, j) => j !== i))}
                aria-label={`Remove ${t}`}
              >
                {t} <span aria-hidden>×</span>
              </button>
            ))}
            <label htmlFor="kw" className="sr-only">Type a word</label>
            <input
              id="kw"
              className="kw"
              value={draft}
              placeholder={tokens.length ? 'add a word…' : 'Tap words below or type — “water cold please”'}
              autoComplete="off"
              onChange={(e) => {
                if (!keywords) markStart();
                const v = e.target.value;
                // A space or comma turns the typed word into a chip.
                if (/[ ,]$/.test(v) && v.trim()) {
                  setTokens((s) => [...s, ...v.trim().split(/[ ,]+/)]);
                  setDraft('');
                } else setDraft(v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Backspace' && !draft && tokens.length) setTokens((s) => s.slice(0, -1));
                if (e.key === 'Enter' && keywords) {
                  if (state.kind === 'ready' && state.options[0]) say(state.options[0]);
                  else say(keywords);
                }
              }}
            />
          </div>
          {keywords && (
            <>
              <button className="ghost" onClick={() => say(keywords)} title="Say exactly these words">
                Say as is
              </button>
              <button className="ghost" onClick={reset} aria-label="Clear words">
                Clear
              </button>
            </>
          )}
        </div>
        <div className="tones" role="radiogroup" aria-label="Tone" data-scan-group>
          <span className="row-label">Tone</span>
          {(Object.keys(TONE_LABELS) as Tone[]).map((t) => (
            <button
              key={t}
              role="radio"
              aria-checked={tone === t}
              className={`tone ${tone === t ? 'on' : ''} tone-${t}`}
              onClick={() => toneStore.set({ tone: t })}
            >
              {TONE_LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      <div data-scan-group>
        <Suggestions
          state={state}
          onSpeak={say}
          onEdit={(t) => {
            onEdit(t);
            reset();
          }}
          emptyHint="Start with a few words. Utter turns them into full sentences in your voice — usually before you can lift your finger."
        />
      </div>

      <div className="core" role="group" aria-label="Core words">
        <div className="legend" aria-hidden>
          {LEGEND.map(([k, l]) => (
            <span key={k} className={`lg lg-${k}`}>{l}</span>
          ))}
        </div>
        {CORE_ROWS.map((row, i) => (
          <div className="core-row" key={i} data-scan-group>
            {row.map(({ w, k }) => (
              <button key={w} className={`word fk-${k}`} onClick={() => add(w)}>
                {w}
              </button>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
