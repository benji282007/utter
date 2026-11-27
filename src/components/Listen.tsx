import { useRef, useState } from 'react';
import { NoModelError, runOptions } from '../lib/ai';
import { replyPrompt } from '../lib/prompts';
import { listen, speechRecognitionSupported } from '../lib/speech';
import { addTurn, historyStore } from '../lib/store';
import { Suggestions, type SuggestState } from './Suggestions';

/** Holds the floor while you compose, so the conversation doesn't move on without you. */
const HOLD = ['Hold on, I’m answering…', 'Sounds good', 'Can you repeat that?', 'Not right now', 'Ha! Good one'];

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
  onSpeak: (t: string) => void;
  onEdit: (t: string) => void;
  markStart: () => void;
}) {
  const [heard, setHeard] = useState('');
  const [listening, setListening] = useState(false);
  const [state, setState] = useState<SuggestState>({ kind: 'idle' });
  const stopRef = useRef<() => void>(() => {});
  const history = historyStore.use();
  const canListen = speechRecognitionSupported();

  async function suggest(text: string) {
    const t = text.trim();
    if (!t) return;
    addTurn({ who: 'them', text: t });
    markStart();
    setState({ kind: 'loading' });
    try {
      const r = await runOptions(replyPrompt(t));
      setState({ kind: 'ready', options: r.value, source: r.source, ms: r.ms, gated: r.gated });
    } catch (e) {
      setState({
        kind: 'error',
        message: e instanceof NoModelError ? 'Offline with no on-device model — use Talk to answer.' : 'Couldn’t suggest replies. Try again.',
      });
    }
  }

  function toggle() {
    if (listening) {
      stopRef.current();
      return;
    }
    setHeard('');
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
          onSpeak(t);
          setState({ kind: 'idle' });
          setHeard('');
        }}
        onEdit={onEdit}
        labels={['Yes', 'No', 'Ask back', 'In my words']}
        emptyHint="When someone talks to you, Utter listens and offers four replies — yes, no, a question, and one that sounds like you. One tap and it’s said."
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
