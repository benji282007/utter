import { useEffect, useRef, useState } from 'react';
import { Listen } from './components/Listen';
import { Me } from './components/Me';
import { Places } from './components/Places';
import { Talk } from './components/Talk';
import { deviceStatus, telemetry, type DeviceStatus } from './lib/ai';
import { isConfigured } from './lib/firebase';
import { speak } from './lib/speech';
import { settingsStore } from './lib/store';
import { Scanner } from './components/Scanner';

type Tab = 'talk' | 'listen' | 'places' | 'me';
const TABS: { id: Tab; label: string; key: string }[] = [
  { id: 'talk', label: 'Talk', key: '1' },
  { id: 'listen', label: 'Reply', key: '2' },
  { id: 'places', label: 'Places', key: '3' },
  { id: 'me', label: 'Me', key: '4' },
];

function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true);
    const b = () => setOn(false);
    addEventListener('online', a);
    addEventListener('offline', b);
    return () => {
      removeEventListener('online', a);
      removeEventListener('offline', b);
    };
  }, []);
  return on;
}

function HybridPill() {
  const t = telemetry.use();
  const online = useOnline();
  const [status, setStatus] = useState<DeviceStatus>('unsupported');
  useEffect(() => {
    deviceStatus().then(setStatus);
    const i = setInterval(() => deviceStatus().then(setStatus), 15000);
    return () => clearInterval(i);
  }, []);
  const last = t.calls[0];
  return (
    <div className="hybrid-pill" aria-live="polite">
      <span className="seg">
        <span className={`dot dot-${status === 'available' ? 'on_device' : 'off'}`} aria-hidden />
        {status === 'available' ? 'Local model ready' : 'No local model'}
      </span>
      <span className="seg">
        <span className={`dot dot-${online ? 'in_cloud' : 'off'}`} aria-hidden />
        {online ? 'Online' : 'Offline'}
      </span>
      {last && (
        <span className="seg last">
          Last: {last.source === 'on_device' ? 'device' : 'cloud'} {last.ms} ms
        </span>
      )}
    </div>
  );
}

/** Big text for the person you're talking to: across a table, in a loud room, or for someone hard of hearing. */
function PartnerView({ text, urgent, onClose }: { text: string; urgent: boolean; onClose: () => void }) {
  const { flip } = settingsStore.use();
  return (
    <div className={`partner ${urgent ? 'urgent' : ''}`} role="dialog" aria-label="Message for your partner" onClick={onClose}>
      <p className={flip ? 'flipped' : ''}>{text}</p>
      <div className="partner-actions" onClick={(e) => e.stopPropagation()}>
        <button className="ghost" onClick={() => speak(text, undefined, { record: false })}>▶ Say again</button>
        <button className="ghost" onClick={() => settingsStore.set((s) => ({ ...s, flip: !s.flip }))}>
          ⟲ Flip for person opposite
        </button>
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

const EMERGENCY = 'I need help. Please get someone right now. I cannot speak.';

export default function App() {
  const [tab, setTab] = useState<Tab>('talk');
  const [message, setMessage] = useState('');
  const startedAt = useRef<number | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [partner, setPartner] = useState<{ text: string; urgent: boolean } | null>(null);
  const { dark } = settingsStore.use();
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);

  const markStart = () => {
    if (startedAt.current === null) startedAt.current = Date.now();
  };

  const say = (text: string) => {
    speak(text, startedAt.current ?? undefined);
    startedAt.current = null;
    setFlash(text);
    setMessage('');
  };

  const emergency = () => {
    speak(EMERGENCY, undefined, { record: false });
    setTimeout(() => speak(EMERGENCY, undefined, { record: false }), 4500);
    setPartner({ text: EMERGENCY, urgent: true });
  };

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 6000);
    return () => clearTimeout(t);
  }, [flash]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && TABS.some((t) => t.key === e.key)) {
        e.preventDefault();
        setTab(TABS.find((t) => t.key === e.key)!.id);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>
            <svg viewBox="0 0 32 32" width="28" height="28"><path d="M6 9a5 5 0 0 1 5-5h10a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5h-6l-6 5v-5a5 5 0 0 1-3-4.6z" fill="currentColor"/><path d="M12 12.5h8M12 16h5" stroke="var(--bg)" strokeWidth="2" strokeLinecap="round"/></svg>
          </span>
          <span className="name">Utter</span>
        </div>
        <HybridPill />
      </header>

      {!isConfigured && (
        <div className="setup" role="alert">
          <b>Firebase isn’t connected yet.</b> Copy <code>.env.example</code> to <code>.env.local</code>, add your Firebase web
          config, and restart. Quick phrases and speech already work offline.
        </div>
      )}

      <Scanner />
      {partner && <PartnerView text={partner.text} urgent={partner.urgent} onClose={() => setPartner(null)} />}

      <div className="speakbar" data-scan-group>
        <label htmlFor="msg" className="sr-only">Message to speak</label>
        <textarea
          id="msg"
          rows={1}
          value={flash && !message ? '' : message}
          placeholder={flash ? `Said: “${flash}”` : 'Your sentence appears here — or type it yourself'}
          onChange={(e) => {
            markStart();
            setMessage(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (message.trim()) say(message);
            }
          }}
        />
        {flash && !message && (
          <button className="ghost show" onClick={() => setPartner({ text: flash, urgent: false })} title="Show in big text">
            ⛶ Show
          </button>
        )}
        <button className="speak" onClick={() => message.trim() && say(message)} disabled={!message.trim()}>
          Speak
        </button>
      </div>

      <nav className="tabs" role="tablist" aria-label="Sections" data-scan-group>
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'active' : ''}
            onClick={() => setTab(t.id)}
            title={`Alt+${t.key}`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main>
        {tab === 'talk' && <Talk onSpeak={say} onEdit={setMessage} markStart={markStart} onEmergency={emergency} />}
        {tab === 'listen' && <Listen onSpeak={say} onEdit={setMessage} markStart={markStart} />}
        {tab === 'places' && <Places onSpeak={say} />}
        {tab === 'me' && <Me />}
      </main>

      <footer className="foot">
        Utter is a free, open-source voice for people who can’t speak aloud. Built on Firebase AI Logic hybrid inference.
      </footer>
    </div>
  );
}
