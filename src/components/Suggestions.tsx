import type { Source } from '../lib/ai';

export type SuggestState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; options: string[]; source: Source; ms: number; gated: boolean }
  | { kind: 'error'; message: string };

export function SourceBadge({ source, ms, gated }: { source: Source; ms: number; gated?: boolean }) {
  return (
    <span className={`badge badge-${source}`} title={gated ? 'Private facts were removed before this left your device' : ''}>
      <span className="dot" aria-hidden />
      {source === 'on_device' ? 'On this device' : 'Cloud'} · {ms} ms
      {gated && <span className="gated"> · private facts held back</span>}
    </span>
  );
}

export function Suggestions({
  state,
  onSpeak,
  onEdit,
  emptyHint,
  labels,
}: {
  state: SuggestState;
  onSpeak: (text: string) => void;
  onEdit: (text: string) => void;
  emptyHint: string;
  /** Reply mode: label and colour each card by its role (yes / no / question / personal). */
  labels?: string[];
}) {
  if (state.kind === 'idle') return <p className="hint">{emptyHint}</p>;
  if (state.kind === 'error') return <p className="hint error" role="alert">{state.message}</p>;
  if (state.kind === 'loading')
    return (
      <div className="suggestions" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="suggestion skeleton" />
        ))}
      </div>
    );
  return (
    <div className="suggest-wrap">
      <div className="suggest-meta">
        <SourceBadge source={state.source} ms={state.ms} gated={state.gated} />
      </div>
      <div className="suggestions" role="list">
        {state.options.map((o, i) => (
          <div key={o} className={`suggestion ${labels ? `role-${i}` : ''}`} role="listitem">
            <button className="say" onClick={() => onSpeak(o)} aria-label={`Say: ${o}`}>
              <span className="num" aria-hidden>{i + 1}</span>
              <span className="text">
                {labels?.[i] && <small className="role-label">{labels[i]}</small>}
                {o}
              </span>
            </button>
            <div className="sug-actions">
              <button className="edit" onClick={() => onEdit(o)} aria-label={`Edit before saying: ${o}`} title="Edit first">
                ✎
              </button>
              <button className="speak-mini" onClick={() => onSpeak(o)} aria-label={`Speak: ${o}`} title="Speak">
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round"/></svg>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
