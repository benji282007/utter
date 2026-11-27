import { useRef, useState } from 'react';
import { EmptyResultError, NoModelError, runScene, type Source } from '../lib/ai';
import { removeBoard, saveBoard, useBoards, type Board } from '../lib/boards';
import { SCENE_PROMPT } from '../lib/prompts';
import { SourceBadge } from './Suggestions';

/** Downscale and re-encode as JPEG: on-device multimodal accepts JPEG/PNG inline data only. */
async function toJpeg(file: File, max = 768): Promise<{ data: string; mimeType: string; preview: string }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.85);
  return { data: url.split(',')[1], mimeType: 'image/jpeg', preview: url };
}

export function Places({ onSpeak }: { onSpeak: (t: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ board: Omit<Board, 'id' | 'createdAt'>; source: Source; ms: number } | null>(null);
  const [open, setOpen] = useState<Board | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [extra, setExtra] = useState('');
  const { boards, synced } = useBoards();

  async function onFile(f: File | undefined) {
    if (!f) return;
    setError(null);
    setDraft(null);
    setOpen(null);
    setBusy(true);
    try {
      const img = await toJpeg(f);
      setPreview(img.preview);
      const r = await runScene(SCENE_PROMPT, { data: img.data, mimeType: img.mimeType });
      setDraft({ board: { ...r.value, source: r.source }, source: r.source, ms: r.ms });
    } catch (e) {
      setError(
        e instanceof NoModelError
          ? 'You’re offline and the on-device model isn’t ready. Your saved boards below still work.'
          : e instanceof EmptyResultError
            ? 'Nothing useful found in that photo. Try a closer shot of a menu, sign or counter.'
            : 'Couldn’t read that photo. Try a closer, brighter shot.',
      );
    } finally {
      setBusy(false);
    }
  }

  const shown = draft?.board ?? open;

  return (
    <section className="panel" aria-label="Places">
      <div className="places-head" data-scan-group>
        <button className="primary big" onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? 'Reading the photo…' : 'Snap where I am'}
        </button>
        <p className="hint">
          Point at a menu, a pharmacy counter, a ticket desk. Utter builds a board of things you’d want to say
          right here.
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            onFile(e.target.files?.[0]);
            // Allow choosing the same photo again after an error.
            e.currentTarget.value = '';
          }}
        />
      </div>

      {error && <p className="hint error" role="alert">{error}</p>}

      {shown && (
        <div className="board">
          <div className="board-head" data-scan-group>
            {preview && draft && <img src={preview} alt="" className="thumb" />}
            <h2>{shown.title}</h2>
            {draft && <SourceBadge source={draft.source} ms={draft.ms} />}
            <span className="spacer" />
            {draft && (
              <button
                className="ghost"
                disabled={saving || draft.board.phrases.length === 0}
                onClick={async () => {
                  setSaving(true);
                  try {
                    const b = await saveBoard(draft.board);
                    setDraft(null);
                    setOpen(b);
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                {saving ? 'Saving…' : 'Save board'}
              </button>
            )}
            <button className="ghost" onClick={() => { setDraft(null); setOpen(null); }} aria-label="Close board">✕</button>
          </div>
          <div className="board-grid" data-scan-group>
            {shown.phrases.map((p) => (
              <div key={p} className="tile-wrap">
                <button className="tile" onClick={() => onSpeak(p)}>
                  {p}
                </button>
                {draft && (
                  <button
                    className="tile-x"
                    aria-label={`Remove “${p}” from this board`}
                    onClick={() =>
                      setDraft((d) => (d ? { ...d, board: { ...d.board, phrases: d.board.phrases.filter((x) => x !== p) } } : d))
                    }
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
          {draft && (
            <form
              className="add-fact"
              onSubmit={(e) => {
                e.preventDefault();
                const t = extra.trim();
                if (!t) return;
                setDraft((d) => (d && !d.board.phrases.includes(t) ? { ...d, board: { ...d.board, phrases: [...d.board.phrases, t].slice(0, 20) } } : d));
                setExtra('');
              }}
            >
              <label htmlFor="extra" className="sr-only">Add your own phrase to this board</label>
              <input id="extra" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Add your own phrase to this board" />
              <button className="ghost" type="submit">Add</button>
            </form>
          )}
        </div>
      )}

      <h2 className="section-title">
        Saved boards <span className="muted">{synced ? '· synced with Firestore, works offline' : '· on this device'}</span>
      </h2>
      {boards.length === 0 ? (
        <p className="hint">No boards yet. Your first photo becomes one.</p>
      ) : (
        <ul className="saved" data-scan-group>
          {boards.map((b) => (
            <li key={b.id}>
              <button className="saved-open" onClick={() => { setDraft(null); setOpen(b); }}>
                <strong>{b.title}</strong>
                <span className="muted">{b.phrases.length} phrases</span>
              </button>
              {confirmDelete === b.id ? (
                <>
                  <button className="ghost small danger" onClick={() => { removeBoard(b.id); setConfirmDelete(null); }}>
                    Yes, delete
                  </button>
                  <button className="ghost small" onClick={() => setConfirmDelete(null)}>Keep</button>
                </>
              ) : (
                <button className="ghost small" onClick={() => setConfirmDelete(b.id)} aria-label={`Delete ${b.title}`}>
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
