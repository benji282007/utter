import { useEffect, useState } from 'react';
import { deviceStatus, initializeDeviceModel, telemetry, type DeviceStatus } from '../lib/ai';
import { isConfigured } from '../lib/firebase';
import { speak, voices } from '../lib/speech';
import { historyStore, memoryStore, profileStore, settingsStore, uid } from '../lib/store';

const STATUS_TEXT: Record<DeviceStatus, string> = {
  available: 'Ready. Private prompts run on this device.',
  downloadable: 'Not downloaded yet.',
  downloading: 'Downloading…',
  unavailable: 'This device can’t run the local model. Utter uses the cloud, with private facts held back.',
  unsupported: 'This browser has no on-device model. Use desktop Chrome 139+ with Gemini Nano enabled.',
};

export function Me() {
  const p = profileStore.use();
  const t = telemetry.use();
  const h = historyStore.use();
  const settings = settingsStore.use();
  const memCount = Object.keys(memoryStore.use().phrases).length;
  const [status, setStatus] = useState<DeviceStatus>('unsupported');
  const [pct, setPct] = useState<number | null>(null);
  const [vs, setVs] = useState<SpeechSynthesisVoice[]>(voices());
  const [newFact, setNewFact] = useState('');

  useEffect(() => {
    deviceStatus().then(setStatus);
    const onV = () => setVs(voices());
    window.speechSynthesis?.addEventListener?.('voiceschanged', onV);
    return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', onV);
  }, []);

  const update = (patch: Partial<typeof p>) => profileStore.set((s) => ({ ...s, ...patch }));
  const total = t.totals.on_device + t.totals.in_cloud;
  const localShare = total ? Math.round((t.totals.on_device / total) * 100) : 0;
  const privateKept = t.calls.filter((c) => c.privateContext).length;
  const gated = t.calls.filter((c) => c.gated).length;
  const avg = (src: 'on_device' | 'in_cloud') => {
    const xs = t.calls.filter((c) => c.source === src && c.task !== 'scene').map((c) => c.ms);
    return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
  };
  const tts = h.msToSpeak.length ? (h.msToSpeak.reduce((a, b) => a + b, 0) / h.msToSpeak.length / 1000).toFixed(1) : null;

  return (
    <section className="panel me" aria-label="About me and privacy">
      <div className="card">
        <h2>About me</h2>
        <p className="hint">
          Utter speaks better when it knows you. Facts marked <b>Private</b> are only ever given to the
          on-device model. They never leave this computer.
        </p>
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
                onClick={() => update({ facts: p.facts.map((x) => (x.id === f.id ? { ...x, shareable: !x.shareable } : x)) })}
                title="Toggle whether this fact may be sent to the cloud"
              >
                {f.shareable ? 'Shareable' : 'Private'}
              </button>
              <button className="ghost small" onClick={() => update({ facts: p.facts.filter((x) => x.id !== f.id) })} aria-label="Remove fact">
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
          <input value={newFact} onChange={(e) => setNewFact(e.target.value)} placeholder="Add a fact — “I have ALS”, “my daughter is Priya”, “I love Arsenal”" />
          <button className="ghost" type="submit">Add</button>
        </form>
      </div>

      <div className="card">
        <h2>My voice</h2>
        <label className="field">
          <span>Voice</span>
          <select value={p.voiceURI} onChange={(e) => update({ voiceURI: e.target.value })}>
            <option value="">System default</option>
            {vs
              .filter((v) => v.lang.startsWith('en'))
              .map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} {v.localService ? '· offline' : ''}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          <span>Speed</span>
          <input type="range" min={0.6} max={1.6} step={0.1} value={p.rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
          <span className="muted">{p.rate.toFixed(1)}×</span>
        </label>
        <button className="ghost" onClick={() => speak(`Hi${p.name ? `, I'm ${p.name}` : ''}. This is my voice.`)}>
          ▶ Test voice
        </button>
      </div>

      <div className="card">
        <h2>Access</h2>
        <label className="field toggle">
          <span>Switch scanning</span>
          <input
            type="checkbox"
            checked={settings.scanning}
            onChange={(e) => settingsStore.set((s) => ({ ...s, scanning: e.target.checked }))}
          />
          <span className="muted">One button (Space, or a switch mapped to it) runs the whole app.</span>
        </label>
        <label className="field toggle">
          <span>Dark mode</span>
          <input
            type="checkbox"
            checked={settings.dark}
            onChange={(e) => settingsStore.set((s) => ({ ...s, dark: e.target.checked }))}
          />
          <span className="muted">Easier on light-sensitive eyes.</span>
        </label>
        <label className="field">
          <span>Scan speed</span>
          <input
            type="range"
            min={600}
            max={3000}
            step={100}
            value={settings.scanMs}
            onChange={(e) => settingsStore.set((s) => ({ ...s, scanMs: Number(e.target.value) }))}
          />
          <span className="muted">{(settings.scanMs / 1000).toFixed(1)} s</span>
        </label>
        <p className="hint">
          Voice memory: <b>{memCount}</b> of your sentences are remembered on this device to make suggestions sound like
          you. They are never sent to the cloud.{' '}
          {memCount > 0 && (
            <button className="linkish" onClick={() => memoryStore.set({ phrases: {} })}>Forget them</button>
          )}
        </p>
      </div>

      <div className="card">
        <h2>On-device model</h2>
        <p className="status-line">
          <span className={`dot dot-${status === 'available' ? 'on_device' : 'in_cloud'}`} aria-hidden /> {STATUS_TEXT[status]}
        </p>
        {isConfigured && (status === 'downloadable' || status === 'downloading') && (
          <button
            className="primary"
            disabled={pct !== null && pct < 100}
            onClick={async () => {
              setPct(0);
              try {
                await initializeDeviceModel(setPct);
              } finally {
                setStatus(await deviceStatus());
              }
            }}
          >
            {pct === null ? 'Download on-device model' : `Downloading ${pct}%`}
          </button>
        )}
      </div>

      <div className="card ledger">
        <h2>Privacy ledger</h2>
        <div className="stats">
          <div><b>{localShare}%</b><span>of AI calls ran on this device</span></div>
          <div><b>{privateKept}</b><span>calls used private facts — all on-device</span></div>
          <div><b>{gated}</b><span>times private facts were held back from the cloud</span></div>
          <div><b>{avg('on_device') ?? '—'}<small> ms</small></b><span>avg on-device suggestion</span></div>
          <div><b>{avg('in_cloud') ?? '—'}<small> ms</small></b><span>avg cloud suggestion</span></div>
          <div><b>{tts ?? '—'}<small> s</small></b><span>avg from first tap to spoken</span></div>
        </div>
        {t.calls.length > 0 && (
          <table>
            <thead>
              <tr><th>When</th><th>Task</th><th>Ran</th><th>Time</th><th>Private facts</th></tr>
            </thead>
            <tbody>
              {t.calls.slice(0, 12).map((c) => (
                <tr key={c.id}>
                  <td>{new Date(c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
                  <td>{c.task}</td>
                  <td><span className={`dot dot-${c.source}`} aria-hidden /> {c.source === 'on_device' ? 'Device' : 'Cloud'}</td>
                  <td>{c.ms} ms</td>
                  <td>{c.privateContext ? 'Used, stayed local' : c.gated ? 'Held back' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <button
          className="ghost small"
          onClick={() => {
            telemetry.set({ calls: [], totals: { on_device: 0, in_cloud: 0 } });
            historyStore.set({ turns: [], spoken: 0, msToSpeak: [] });
          }}
        >
          Clear history and ledger
        </button>
      </div>
    </section>
  );
}
