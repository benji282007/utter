import { useEffect, useRef, useState } from 'react';
import { ConfirmButton } from './ConfirmButton';
import { deviceStatus, initializeDeviceModel, selfTest, telemetry, type CallLog, type DeviceStatus, type SelfTestRow } from '../lib/ai';
import { isConfigured } from '../lib/firebase';
import { bestVoice, isNoveltyVoice, speak, voices } from '../lib/speech';
import { NEURAL_PREFIX, NEURAL_VOICES, isNeural, loadNeural, neuralState, onNeuralState } from '../lib/neuralVoice';
import {
  DEFAULT_EMERGENCY,
  exportAll,
  historyStore,
  importAll,
  memoryStore,
  movePhrase,
  phrasesStore,
  profileStore,
  removePhrase,
  settingsStore,
  uid,
  updatePhrase,
  addPhrase,
  addFringe,
  fringeStore,
  moveFringe,
  removeFringe,
  resetFringe,
  type WordKind,
} from '../lib/store';

const KIND_LABELS: [WordKind, string][] = [
  ['noun', 'Thing'],
  ['people', 'Person'],
  ['verb', 'Action'],
  ['desc', 'Describing'],
  ['question', 'Question'],
  ['social', 'Little word'],
];

/** The person's own "More words" page: names, places, interests. */
function FringeEditor() {
  const words = fringeStore.use().words;
  const [w, setW] = useState('');
  const [k, setK] = useState<WordKind>('noun');
  return (
    <div className="card" data-scan-group>
      <h2>More words</h2>
      <p className="hint small">Your own words for the “More words” page on Talk — names, places, interests. Shown 10 per row, in this order.</p>
      <ul className="chips-edit">
        {words.map((x, i) => (
          <li key={x.w} className={`fk-${x.k}`}>
            <span>{x.w}</span>
            <button className="mini" onClick={() => moveFringe(x.w, -1)} disabled={i === 0} aria-label={`Move ${x.w} earlier`}>←</button>
            <button className="mini" onClick={() => moveFringe(x.w, 1)} disabled={i === words.length - 1} aria-label={`Move ${x.w} later`}>→</button>
            <button className="mini" onClick={() => removeFringe(x.w)} aria-label={`Remove ${x.w}`}>✕</button>
          </li>
        ))}
      </ul>
      <form
        className="add-fact"
        onSubmit={(e) => {
          e.preventDefault();
          addFringe(w, k);
          setW('');
        }}
      >
        <label htmlFor="newword" className="sr-only">Add a word</label>
        <input id="newword" value={w} onChange={(e) => setW(e.target.value)} placeholder="Add a word — “Priya”, “church”, “football”" />
        <label htmlFor="newkind" className="sr-only">Word type</label>
        <select id="newkind" value={k} onChange={(e) => setK(e.target.value as WordKind)}>
          {KIND_LABELS.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
        <button className="ghost" type="submit">Add</button>
      </form>
      <ConfirmButton label="Reset to starter words" confirm="Yes, reset" onConfirm={resetFringe} />
    </div>
  );
}

const STATUS_TEXT: Record<DeviceStatus, string> = {
  available: 'Ready. Private details are only ever used here, on this device.',
  downloadable: 'Not downloaded yet.',
  downloading: 'Downloading…',
  unavailable: 'This device can’t run the local model. Utter uses the cloud, with private details held back.',
  unsupported: 'This browser has no on-device model. Use desktop Chrome 139+ with Gemini Nano enabled.',
};

/** Runs one fixed, non-private prompt through each path and shows where it really ran. */
function NeuralStatus() {
  const [st, setSt] = useState(neuralState());
  useEffect(() => onNeuralState(setSt), []);
  useEffect(() => {
    loadNeural().catch(() => {});
  }, []);
  return (
    <p className="hint" role="status" aria-live="polite">
      {st.status === 'ready'
        ? 'Natural voice ready. It runs on this device: your words are never sent anywhere to be spoken, and it works offline.'
        : st.status === 'error'
          ? `Couldn’t load the natural voice (${st.error}). The system voice speaks instead.`
          : `Downloading the natural voice once${st.sizeMB ? ` (about ${st.sizeMB} MB)` : ''} — ${Math.round(st.progress * 100)}%. Until it’s ready, the system voice speaks.`}
    </p>
  );
}

function SelfTest() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Awaited<ReturnType<typeof selfTest>> | null>(null);
  return (
    <div className="card" data-scan-group>
      <h2>Hybrid self-test</h2>
      <p className="hint small">
        Sends one fixed, non-private prompt down each path and reports where it actually ran (the SDK’s
        <code>inferenceSource</code>). Try it with Wi-Fi off too.
      </p>
      <button
        className="primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setRes(await selfTest());
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Testing…' : 'Run self-test'}
      </button>
      {res && (
        <div className="table-wrap" role="status">
          <p className="small">
            On-device text: <b>{res.text}</b> · image: <b>{res.image}</b> · network: <b>{res.online ? 'online' : 'offline'}</b>
          </p>
          <table>
            <thead><tr><th>Path</th><th>Mode</th><th>Ran</th><th>Time</th><th>Result</th></tr></thead>
            <tbody>
              {res.rows.map((r: SelfTestRow) => (
                <tr key={r.path}>
                  <td>{r.path}</td>
                  <td><code>{r.mode}</code></td>
                  <td>{r.source ? <><span className={`dot dot-${r.source}`} aria-hidden /> {r.source === 'on_device' ? 'Device' : 'Cloud'}</> : '—'}</td>
                  <td>{r.ms !== undefined ? `${r.ms} ms` : '—'}</td>
                  <td>{r.ok ? `✓ “${r.sample}”` : `✕ ${r.error ?? 'failed'}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Shows exactly what one cloud call sent, and what was kept on this device. */
function SentDetail({ c }: { c: CallLog }) {
  return (
    <details className="sent">
      <summary>What left this device</summary>
      {c.heldBack && c.heldBack.length > 0 && (
        <ul className="held">
          {c.heldBack.map((h) => (
            <li key={h}>
              {h.includes(' → sent only as ') ? (
                <>{h} <span className="muted">(masked)</span></>
              ) : (
                <><s>{h}</s> <span className="muted">kept on this device</span></>
              )}
            </li>
          ))}
        </ul>
      )}
      <pre>{c.sent}</pre>
    </details>
  );
}

export function Me() {
  const p = profileStore.use();
  const t = telemetry.use();
  const h = historyStore.use();
  const settings = settingsStore.use();
  const phrases = phrasesStore.use();
  const memCount = Object.keys(memoryStore.use().phrases).length;
  const [status, setStatus] = useState<DeviceStatus>('unsupported');
  const [pct, setPct] = useState<number | null>(null);
  const [dlError, setDlError] = useState('');
  const [vs, setVs] = useState<SpeechSynthesisVoice[]>(voices());
  const [newFact, setNewFact] = useState('');
  const [newPhrase, setNewPhrase] = useState('');
  const [note, setNote] = useState('');
  // Removing a phrase or fact is instant, with an Undo that stays until dismissed or replaced
  // (no time limit, so switch users at any scan speed can reach it). Focus moves to Undo.
  const [undo, setUndo] = useState<{ label: string; restore: () => void } | null>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (undo && !settings.scanning) undoRef.current?.focus();
  }, [undo, settings.scanning]);
  const removeFactWithUndo = (id: string) => {
    const i = p.facts.findIndex((x) => x.id === id);
    const item = p.facts[i];
    if (!item) return;
    update({ facts: p.facts.filter((x) => x.id !== id) });
    setUndo({
      label: `Removed fact “${item.text}”`,
      restore: () => profileStore.set((s) => ({ ...s, facts: [...s.facts.slice(0, i), item, ...s.facts.slice(i)] })),
    });
  };
  const removePhraseWithUndo = (id: string) => {
    const items = phrasesStore.get().items;
    const i = items.findIndex((x) => x.id === id);
    const item = items[i];
    if (!item) return;
    removePhrase(id);
    setUndo({
      label: `Removed phrase “${item.text}”`,
      restore: () => phrasesStore.set((s) => ({ items: [...s.items.slice(0, i), item, ...s.items.slice(i)] })),
    });
  };
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    deviceStatus().then(setStatus);
    const onV = () => setVs(voices());
    window.speechSynthesis?.addEventListener?.('voiceschanged', onV);
    return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', onV);
  }, []);

  // While a download runs, keep checking until the model is ready.
  useEffect(() => {
    if (pct === null) return;
    const i = setInterval(async () => {
      const s = await deviceStatus();
      setStatus(s);
      if (s === 'available') setPct(null);
    }, 3000);
    return () => clearInterval(i);
  }, [pct]);

  const update = (patch: Partial<typeof p>) => profileStore.set((s) => ({ ...s, ...patch }));
  const setS = (patch: Partial<typeof settings>) => settingsStore.set((s) => ({ ...s, ...patch }));
  const total = t.totals.on_device + t.totals.in_cloud;
  const localShare = total ? Math.round((t.totals.on_device / total) * 100) : 0;
  const privateKept = t.calls.filter((c) => c.privateContext).length;
  const gated = t.calls.filter((c) => c.gated).length;
  const avg = (src: 'on_device' | 'in_cloud') => {
    const xs = t.calls.filter((c) => c.source === src && (c.task === 'expand' || c.task === 'reply')).map((c) => c.ms);
    return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
  };
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const tts = mean(h.msToSpeak);
  const ksr = mean(h.savings ?? []);
  const ksrN = (h.savings ?? []).length;
  const ttsN = h.msToSpeak.length;

  return (
    <section className="panel me" aria-label="About me, phrases, access and privacy">
      <div className="undo-bar" role="status" data-scan-group>
        {undo && (
          <>
            <span>{undo.label}</span>
            <span className="row">
              <button ref={undoRef} className="ghost small" onClick={() => { undo.restore(); setUndo(null); }}>Undo</button>
              <button className="ghost small" onClick={() => setUndo(null)} aria-label="Dismiss">✕</button>
            </span>
          </>
        )}
      </div>
      <div className="card" data-scan-group>
        <h2>About me</h2>
        <p className="hint">
          Suggestions improve when Utter knows you. Details marked <b>Private</b> are only ever given to the on-device model and
          never leave this computer. <b>Shareable</b> details may be sent to the cloud when there is no on-device model.
        </p>
        {!p.name.trim() && p.facts.length === 0 && (
          <div className="example-cta">
            <p className="hint">
              New here? Load an example person to see privacy in action: then type <b>call priya tonight</b> in Talk and
              check the Privacy ledger below.
            </p>
            <button
              className="ghost"
              onClick={() => {
                update({
                  name: 'Sam',
                  sayAs: p.sayAs?.trim() ? p.sayAs : 'Priya = Preeya',
                  facts: [
                    { id: uid(), text: 'I have ALS', shareable: false },
                    { id: uid(), text: 'My daughter is Priya', shareable: false },
                    { id: uid(), text: 'I love Arsenal football club', shareable: true },
                  ],
                });
                if (phrasesStore.get().items.length === 0)
                  ['Can you adjust my pillow?', 'I need my medicine now.', 'Please call Priya.'].forEach((t) => addPhrase(t));
              }}
            >
              Try an example person (Sam)
            </button>
          </div>
        )}
        <label className="field">
          <span>My name</span>
          <input value={p.name} onChange={(e) => update({ name: e.target.value })} placeholder="e.g. Sam" />
          <span className="pill private">Private</span>
        </label>
        <label className="field">
          <span>How I talk</span>
          <input value={p.style} onChange={(e) => update({ style: e.target.value })} />
          <span className="pill share">Shareable</span>
        </label>

        <ul className="facts">
          {p.facts.map((f) => (
            <li key={f.id}>
              <input
                value={f.text}
                aria-label="Fact about me"
                onChange={(e) => update({ facts: p.facts.map((x) => (x.id === f.id ? { ...x, text: e.target.value } : x)) })}
              />
              <button
                className={`pill ${f.shareable ? 'share' : 'private'}`}
                aria-pressed={!f.shareable}
                aria-label={`${f.shareable ? 'Shareable' : 'Private'}. Change whether this may be sent to the cloud`}
                onClick={() => update({ facts: p.facts.map((x) => (x.id === f.id ? { ...x, shareable: !x.shareable } : x)) })}
              >
                {f.shareable ? 'Shareable' : 'Private'}
              </button>
              <button className="ghost small" onClick={() => removeFactWithUndo(f.id)} aria-label={`Remove fact: ${f.text}`}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <form
          className="add-fact"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newFact.trim()) return;
            update({ facts: [...p.facts, { id: uid(), text: newFact.trim(), shareable: false }] });
            setNewFact('');
          }}
        >
          <label htmlFor="newfact" className="sr-only">Add a fact about me</label>
          <input id="newfact" value={newFact} onChange={(e) => setNewFact(e.target.value)} placeholder="Add a fact — “I have ALS”, “my daughter is Priya”" />
          <button className="ghost" type="submit">Add</button>
        </form>
      </div>

      <div className="card" data-scan-group>
        <h2>My phrases</h2>
        <p className="hint">Shown on Talk in this order. They never move unless you move them.</p>
        <ul className="facts">
          {phrases.items.map((ph, i) => (
            <li key={ph.id}>
              <input value={ph.text} aria-label={`Phrase ${i + 1}`} onChange={(e) => updatePhrase(ph.id, e.target.value)} />
              <button className="ghost small" onClick={() => movePhrase(ph.id, -1)} disabled={i === 0} aria-label="Move up">↑</button>
              <button className="ghost small" onClick={() => movePhrase(ph.id, 1)} disabled={i === phrases.items.length - 1} aria-label="Move down">↓</button>
              <button className="ghost small" onClick={() => removePhraseWithUndo(ph.id)} aria-label={`Remove phrase: ${ph.text}`}>✕</button>
            </li>
          ))}
        </ul>
        <form
          className="add-fact"
          onSubmit={(e) => {
            e.preventDefault();
            addPhrase(newPhrase);
            setNewPhrase('');
          }}
        >
          <label htmlFor="newphrase" className="sr-only">Add a phrase</label>
          <input id="newphrase" value={newPhrase} onChange={(e) => setNewPhrase(e.target.value)} placeholder="Add a phrase — “Can you adjust my pillow?”" />
          <button className="ghost" type="submit">Add</button>
        </form>
      </div>

      <FringeEditor />

      <div className="card" data-scan-group>
        <h2>My voice</h2>
        <label className="field">
          <span>Voice</span>
          <select
            value={p.voiceURI}
            onChange={(e) => {
              update({ voiceURI: e.target.value });
              if (isNeural(e.target.value)) loadNeural().catch(() => {});
            }}
          >
            <option value="">Automatic{vs.length && bestVoice() ? ` (${bestVoice()!.name})` : ''}</option>
            <optgroup label="Natural voices — run on this device">
              {NEURAL_VOICES.map((v) => (
                <option key={v.id} value={NEURAL_PREFIX + v.id}>{v.label}</option>
              ))}
            </optgroup>
            <optgroup label="System voices">
            {vs
              .filter((v, i, all) => v.lang.startsWith('en') && !isNoveltyVoice(v) && all.findIndex((w) => w.voiceURI === v.voiceURI) === i)
              .map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} {v.localService ? '· offline' : ''}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        {isNeural(p.voiceURI) && <NeuralStatus />}
        <label className="field stack">
          <span>Say names like</span>
          <textarea
            rows={2}
            value={p.sayAs ?? ''}
            onChange={(e) => update({ sayAs: e.target.value })}
            placeholder={'One per line, e.g.\nPriya = Preeya'}
          />
          <span className="muted">Fixes how the voice says a name or word. The text you see and send doesn’t change.</span>
        </label>
        <label className="field">
          <span>Speed</span>
          <input type="range" min={0.6} max={1.6} step={0.1} value={p.rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
          <span className="muted">{p.rate.toFixed(1)}×</span>
        </label>
        <button className="ghost" onClick={() => speak(`Hi${p.name ? `, I'm ${p.name}` : ''}. This is my voice.`, undefined, { record: false })}>
          ▶ Test voice
        </button>
        <label className="field stack">
          <span>Emergency message</span>
          <textarea
            rows={2}
            value={settings.emergencyText}
            onChange={(e) => setS({ emergencyText: e.target.value })}
            placeholder={DEFAULT_EMERGENCY}
          />
        </label>
        <p className="hint small">The red Help button: hold it, or press it twice with a keyboard or switch. It repeats until stopped.</p>
      </div>

      <div className="card" data-scan-group>
        <h2>Access</h2>
        <label className="field toggle">
          <span>Switch scanning</span>
          <input type="checkbox" checked={settings.scanning} onChange={(e) => setS({ scanning: e.target.checked })} />
          <span className="muted">Rows light up in turn. Use Space (or a switch mapped to it) to choose.</span>
        </label>
        <label className="field toggle">
          <span>Two switches</span>
          <input type="checkbox" checked={settings.twoSwitch} onChange={(e) => setS({ twoSwitch: e.target.checked })} />
          <span className="muted">Space moves, Enter chooses. No timer.</span>
        </label>
        <label className="field toggle">
          <span>Spoken cues</span>
          <input type="checkbox" checked={settings.scanAudio} onChange={(e) => setS({ scanAudio: e.target.checked })} />
          <span className="muted">Quietly reads each item as it lights up.</span>
        </label>
        <label className="field">
          <span>Scan speed</span>
          <input type="range" min={600} max={3000} step={100} value={settings.scanMs} onChange={(e) => setS({ scanMs: Number(e.target.value) })} />
          <span className="muted">{(settings.scanMs / 1000).toFixed(1)} s</span>
        </label>
        <label className="field">
          <span>Start delay</span>
          <input type="range" min={0} max={3000} step={100} value={settings.scanStartMs ?? 800} onChange={(e) => setS({ scanStartMs: Number(e.target.value) })} />
          <span className="muted">{((settings.scanStartMs ?? 800) / 1000).toFixed(1)} s</span>
        </label>
        <label className="field">
          <span>Phone board</span>
          <select value={settings.phoneBoard ?? 'compact'} onChange={(e) => setS({ phoneBoard: e.target.value as 'compact' | 'full' })}>
            <option value="compact">Compact: 20 core words, no scrolling</option>
            <option value="full">Full: all 40 core words, scroll sideways</option>
          </select>
        </label>
        <label className="field toggle">
          <span>Dark mode</span>
          <input type="checkbox" checked={settings.dark} onChange={(e) => setS({ dark: e.target.checked })} />
          <span className="muted">Easier on light-sensitive eyes.</span>
        </label>
        <p className="hint">
          Voice memory: <b>{memCount}</b> sentences you wrote yourself are remembered on this device so suggestions match your
          wording. AI suggestions you picked are not included, and none of it is sent to the cloud.
        </p>
        {memCount > 0 && <ConfirmButton label="Forget voice memory" confirm="Yes, forget" onConfirm={() => memoryStore.set({ phrases: {} })} />}
      </div>

      <div className="card" data-scan-group>
        <h2>On-device model</h2>
        <p className="status-line">
          <span className={`dot dot-${status === 'available' ? 'on_device' : 'off'}`} aria-hidden /> {STATUS_TEXT[status]}
        </p>
        {isConfigured && (status === 'downloadable' || status === 'downloading') && (
          <button
            className="primary"
            disabled={pct !== null}
            onClick={async () => {
              setDlError('');
              setPct(0);
              try {
                await initializeDeviceModel(setPct);
              } catch (e) {
                setDlError(`Download didn’t start: ${(e as Error).message || 'unknown error'}. Check disk space and try again.`);
                setPct(null);
              } finally {
                setStatus(await deviceStatus());
              }
            }}
          >
            {pct === null ? 'Download on-device model' : `Downloading ${pct}%`}
          </button>
        )}
        {dlError && <p className="hint error" role="alert">{dlError}</p>}
      </div>

      <div className="card" data-scan-group>
        <h2>Backup</h2>
        <p className="hint">Save your phrases, facts, voice memory and settings as a file, or restore them on another device.</p>
        <div className="row">
          <button
            className="ghost"
            onClick={() => {
              const blob = new Blob([exportAll()], { type: 'application/json' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = `utter-backup-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              URL.revokeObjectURL(a.href);
            }}
          >
            Save backup
          </button>
          <button className="ghost" onClick={() => fileRef.current?.click()}>Restore backup</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.currentTarget.value = '';
              if (!f) return;
              try {
                importAll(await f.text());
                setNote('Backup restored.');
              } catch (err) {
                setNote(`Couldn’t restore: ${(err as Error).message}`);
              }
            }}
          />
        </div>
        {note && <p className="hint" role="status">{note}</p>}
      </div>

      <SelfTest />

      <div className="card ledger" data-scan-group>
        <h2>Privacy ledger</h2>
        <div className="stats">
          <div><b>{localShare}%</b><span>of AI calls ran on this device</span></div>
          <div><b>{privateKept}</b><span>calls used private details — all on-device</span></div>
          <div><b>{gated}</b><span>cloud calls with private details held back</span></div>
          <div><b>{avg('on_device') ?? '—'}<small> ms</small></b><span>avg on-device suggestion</span></div>
          <div><b>{avg('in_cloud') ?? '—'}<small> ms</small></b><span>avg cloud suggestion</span></div>
          <div><b>{tts !== null ? (tts / 1000).toFixed(1) : '—'}<small> s</small></b><span>avg first tap to spoken (n={ttsN})</span></div>
          <div><b>{ksr !== null ? Math.round(ksr * 100) : '—'}<small>%</small></b><span>keystroke savings on composed messages (n={ksrN})</span></div>
        </div>
        {t.calls.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>When</th><th>Task</th><th>Ran</th><th>Time</th><th>Private details</th></tr>
              </thead>
              <tbody>
                {t.calls.slice(0, 12).map((c) => (
                  <tr key={c.id}>
                    <td>{new Date(c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
                    <td>{c.task}{c.raced ? ' · raced' : ''}</td>
                    <td><span className={`dot dot-${c.source}`} aria-hidden /> {c.source === 'on_device' ? 'Device' : 'Cloud'}</td>
                    <td>{c.ms} ms</td>
                    <td>
                      {c.privateContext ? 'Used, stayed local' : c.gated ? 'Held back' : '—'}
                      {c.sent && <SentDetail c={c} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ConfirmButton
          label="Clear history and ledger"
          confirm="Yes, clear"
          onConfirm={() => {
            telemetry.set({ calls: [], totals: { on_device: 0, in_cloud: 0 } });
            historyStore.set({ turns: [], spoken: 0, msToSpeak: [], savings: [] });
          }}
        />
      </div>
    </section>
  );
}
