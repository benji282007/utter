import { useEffect, useRef, useState } from 'react';
import type { SayFn } from '../App';
import { EmptyResultError, NoModelError, runOptions } from '../lib/ai';
import { replyPrompt } from '../lib/prompts';
import { isLocalRecognition, listen, speechRecognitionSupported } from '../lib/speech';
import { addTurn, historyStore } from '../lib/store';
import { Suggestions, type SuggestState } from './Suggestions';

/** Holds the floor while you compose, so the conversation doesn't move on without you. */
export const HOLD = ['Hold on, I’m answering…', 'Sounds good', 'Can you repeat that?', 'Not right now', 'Ha! Good one'];

/**
 * Either/or questions ("tea or coffee?", "the window or the quiet corner?") become one-tap answers
 * instantly, with no model at all.
 */
export function detectChoices(q: string): string[] {
  const s = q.replace(/[?.!]+\s*$/, '').trim();
  if (!/\bor\b/i.test(s)) return [];
  const parts = s.split(/,\s*|\s+or\s+/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return [];
  // Keep the tail of the first option: "Do you want tea" -> "tea".
  const lead = /^(do|would|shall|should|can|could|will|are|is)\b.*?\b(you|we|i)\s+(want|like|prefer|rather|have|need)?\s*(to\s+)?/i;
  const opts = parts.map((p, i) => (i === 0 ? p.replace(lead, '') : p)).map((p) => p.replace(/^(the|a|an)\s+/i, ''));
  const clean = opts.filter((o) => o.split(' ').length <= 5 && o.length > 0);
  return clean.length >= 2 ? clean.slice(0, 4).map((o) => o[0].toUpperCase() + o.slice(1)) : [];
}

export function Listen({
  onSpeak,
  onEdit,
  markStart,
}: {
  onSpeak: SayFn;
  onEdit: (t: string) => void;
  markStart: () => void;
}) {
  const seq = useRef(0);
  const [micNote, setMicNote] = useState('');
  const [heard, setHeard] = useState('');
  const [listening, setListening] = useState(false);
  const [state, setState] = useState<SuggestState>({ kind: 'idle' });
  const stopRef = useRef<(abort?: boolean) => void>(() => {});
  const alive = useRef(true);
  const history = historyStore.use();
  const canListen = speechRecognitionSupported();

  // Leaving the tab stops the microphone and ignores any reply still on its way.
  useEffect(
    () => {
      alive.current = true;
      return () => {
        alive.current = false;
        seq.current++;
        stopRef.current(true);
      };
    },
    [],
  );

  async function suggest(text: string) {
    const t = text.trim();
    if (!t || !alive.current) return;
    const n = ++seq.current;
    addTurn({ who: 'them', text: t });
    markStart();
    setState({ kind: 'loading' });
    try {
      const r = await runOptions(replyPrompt(t), (partial) => {
        if (n === seq.current && alive.current) setState({ kind: 'loading', partial });
      });
      if (n !== seq.current) return;
      setState({ kind: 'ready', options: r.value, source: r.source, ms: r.ms, gated: r.gated, forInput: t });
    } catch (e) {
      if (n !== seq.current) return;
      setState({
        kind: 'error',
        message:
          e instanceof NoModelError
            ? 'Offline with no on-device model — use the Hold the floor phrases or Talk to answer.'
            : e instanceof EmptyResultError
              ? 'No good replies for that. Try Hold the floor, or answer in Talk.'
              : 'Couldn’t suggest replies. Try again.',
      });
    }
  }

  function toggle() {
    if (listening) {
      stopRef.current();
      return;
    }
    setHeard('');
    setMicNote('');
    setListening(true);
    let latest = '';
    let fired = false;
    stopRef.current = listen(
      (text, final) => {
        latest = text;
        setHeard(text);
        if (final && !fired) {
          fired = true;
          suggest(text);
        }
      },
      (err) => {
        setListening(false);
        setMicNote(isLocalRecognition() ? 'Heard on this device.' : 'Speech recognition may use Google’s servers in this browser.');
        if (err && err !== 'no-speech' && err !== 'aborted')
          setState({ kind: 'error', message: `Microphone problem (${err}). Your partner can type instead.` });
        else if (!fired && latest) {
          fired = true;
          suggest(latest);
        }
      },
    );
  }

  const turns = history.turns.slice(-6);
  const lastThem = [...history.turns].reverse().find((t) => t.who === 'them');
  const choices = state.kind !== 'idle' && lastThem ? detectChoices(lastThem.text) : [];

  return (
    <section className="panel" aria-label="Listen and reply">
      <div className="listen-row" data-scan-group>
        {canListen && (
          <button className={`mic ${listening ? 'on' : ''}`} onClick={toggle} aria-pressed={listening}>
            <span className="mic-ring" aria-hidden />
            {listening ? 'Listening… tap to stop' : 'Listen to my partner'}
          </button>
        )}
        <form
          className="partner-type"
          onSubmit={(e) => {
            e.preventDefault();
            suggest(heard);
          }}
        >
          <label htmlFor="heard" className="sr-only">What your partner said</label>
          <input
            id="heard"
            value={heard}
            onChange={(e) => setHeard(e.target.value)}
            placeholder={canListen ? '…or your partner can type here' : 'Your partner types what they said here'}
          />
          <button type="submit" className="ghost" disabled={!heard.trim()}>
            Suggest replies
          </button>
        </form>
      </div>
      {micNote && <p className="hint small">{micNote}</p>}

      <div className="quick hold" role="group" aria-label="Hold the conversation" data-scan-group>
        <span className="row-label">Hold the floor</span>
        {HOLD.map((h) => (
          <button key={h} className="chip" onClick={() => onSpeak(h)}>
            {h}
          </button>
        ))}
      </div>

      {choices.length > 0 && (
        <div className="choices" role="group" aria-label="Their options" data-scan-group>
          <span className="row-label">They offered</span>
          {choices.map((c) => (
            <button key={c} className="choice" onClick={() => onSpeak(c)}>
              {c}
            </button>
          ))}
        </div>
      )}

      <div data-scan-group><Suggestions
        state={state}
        onSpeak={(t) => {
          seq.current++;
          onSpeak(t, { authored: false, taps: 1 });
          setState({ kind: 'idle' });
          setHeard('');
        }}
        onPreview={onEdit}
        labels={['Yes / agree', 'No / not now', 'Ask back', 'Using what I told you']}
        emptyHint="When someone talks to you, Utter listens and offers four replies: yes, no, a question, and one using facts you gave it. Nothing is said until you choose."
      /></div>

      {turns.length > 0 && (
        <ol className="transcript" aria-label="Conversation so far">
          {turns.map((t) => (
            <li key={t.at} className={t.who}>
              <span className="who">{t.who === 'me' ? 'You' : 'Them'}</span> {t.text}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
