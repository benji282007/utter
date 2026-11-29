import { useEffect } from 'react';
import type { Source } from '../lib/ai';
import { prepare } from '../lib/speech';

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
    if (state.kind === 'ready') prepare(state.options);
  }, [state]);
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

  const cards = state.kind === 'ready' ? state.options : state.kind === 'loading' ? state.partial ?? [] : null;
  const live =
    state.kind === 'loading'
      ? 'Finding sentences…'
      : state.kind === 'ready'
        ? `${state.options.length} suggestions ready. Press 1 to ${state.options.length} to check one (when not typing).`
        : '';

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">{live}</div>
      {state.kind === 'idle' && <p className="hint">{emptyHint}</p>}
      {state.kind === 'error' && <p className="hint error" role="alert">{state.message}</p>}
      {cards && (
        <div className="suggest-wrap">
          <div className="suggest-meta">
            <span className="muted small">Tap a card to check it first, or ▶ to say it now</span>
            {state.kind === 'ready' ? (
              <SourceBadge source={state.source} ms={state.ms} gated={state.gated} />
            ) : (
              <span className="badge badge-pending">Thinking…</span>
            )}
          </div>
          {/* The same list and keys while streaming and when done, so focus and scanning are never lost. */}
          <ul className="suggestions">
            {Array.from({ length: state.kind === 'ready' ? cards.length : 4 }, (_, i) => {
              const o = cards[i];
              if (!o) return <li key={i} className="suggestion skeleton" aria-hidden="true" />;
              const ready = state.kind === 'ready';
              return (
                <li key={i} className={`suggestion ${labels ? `role-${i}` : ''} ${ready ? '' : 'streaming'}`}>
                  <button className="say" onClick={() => onPreview(o)} aria-label={`Check before saying: ${o}`}>
                    <span className="num" aria-hidden>{i + 1}</span>
                    <span className="text">
                      {labels?.[i] && <small className="role-label">{labels[i]}</small>}
                      {o}
                    </span>
                  </button>
                  <button
                    className="speak-mini"
                    disabled={!ready}
                    onClick={() => onSpeak(o)}
                    aria-label={`Say now: ${o}`}
                    title={ready ? 'Say now' : 'Still writing…'}
                  >
                    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round"/></svg>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
