import { useEffect } from 'react';
import type { Source } from '../lib/ai';

export type SuggestState =
  | { kind: 'idle' }
  | { kind: 'loading'; partial?: string[] }
  | { kind: 'ready'; options: string[]; source: Source; ms: number; gated: boolean; forInput: string }
  | { kind: 'error'; message: string };

export function SourceBadge({ source, ms, gated }: { source: Source; ms: number; gated?: boolean }) {
  return (
    <span className={`badge badge-${source}`} title={gated ? 'Private details were removed before this left your device' : ''}>
      <span className="dot" aria-hidden />
      {source === 'on_device' ? 'On this device' : 'Cloud'} · {ms} ms
      {gated && <span className="gated"> · private details held back</span>}
    </span>
  );
}

/**
 * AI suggestions are candidates, never spoken by accident:
 * tapping the card puts it in the speak bar to check or edit; the speaker button says it now.
 * Number keys 1-4 put a card in the speak bar to check (when focus isn't in a text field).
 */
export function Suggestions({
  state,
  onSpeak,
  onPreview,
  emptyHint,
  labels,
}: {
  state: SuggestState;
  onSpeak: (text: string) => void;
  onPreview: (text: string) => void;
  emptyHint: string;
  /** Reply mode: label and colour each card by its role (yes / no / question / personal). */
  labels?: string[];
}) {
  useEffect(() => {
    if (state.kind !== 'ready') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= state.options.length) {
        e.preventDefault();
        onPreview(state.options[n - 1]);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [state, onPreview]);

  const live =
    state.kind === 'loading'
      ? 'Finding sentences…'
      : state.kind === 'ready'
        ? `${state.options.length} suggestions ready. Press 1 to ${state.options.length} to check one.`
        : '';

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">{live}</div>
      {state.kind === 'idle' && <p className="hint">{emptyHint}</p>}
      {state.kind === 'error' && <p className="hint error" role="alert">{state.message}</p>}
      {state.kind === 'loading' && (
        <div className="suggestions">
          {[0, 1, 2, 3].map((i) => {
            const o = state.partial?.[i];
            // Streamed suggestions appear one by one, as soon as each sentence is complete.
            return o ? (
              <div key={i} className={`suggestion streaming ${labels ? `role-${i}` : ''}`}>
                <button className="say" onClick={() => onPreview(o)} aria-label={`Check before saying: ${o}`}>
                  <span className="num" aria-hidden>{i + 1}</span>
                  <span className="text">
                    {labels?.[i] && <small className="role-label">{labels[i]}</small>}
                    {o}
                  </span>
                </button>
              </div>
            ) : (
              <div key={i} className="suggestion skeleton" aria-hidden="true" />
            );
          })}
        </div>
      )}
      {state.kind === 'ready' && (
        <div className="suggest-wrap">
          <div className="suggest-meta">
            <span className="muted small">Tap a card to check it first, or ▶ to say it now</span>
            <SourceBadge source={state.source} ms={state.ms} gated={state.gated} />
          </div>
          <ul className="suggestions">
            {state.options.map((o, i) => (
              <li key={o} className={`suggestion ${labels ? `role-${i}` : ''}`}>
                <button className="say" onClick={() => onPreview(o)} aria-label={`Check before saying: ${o}`}>
                  <span className="num" aria-hidden>{i + 1}</span>
                  <span className="text">
                    {labels?.[i] && <small className="role-label">{labels[i]}</small>}
                    {o}
                  </span>
                </button>
                <button className="speak-mini" onClick={() => onSpeak(o)} aria-label={`Say now: ${o}`} title="Say now">
                  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round"/></svg>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
