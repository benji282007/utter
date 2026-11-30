import { useCallback, useEffect, useRef, useState } from 'react';
import { HOLD, Listen } from './components/Listen';
import { Me } from './components/Me';
import { Places } from './components/Places';
import { Scanner } from './components/Scanner';
import { QUICK, Talk } from './components/Talk';
import { deviceStatus, warmDeviceModel, type DeviceStatus } from './lib/ai';
import { isConfigured } from './lib/firebase';
import { initVoice, setUrgent, speak, stopSpeech } from './lib/speech';
import { addPhrase, phrasesStore, settingsStore } from './lib/store';

type Tab = 'talk' | 'listen' | 'places' | 'me';
const TABS: { id: Tab; label: string; key: string }[] = [
  { id: 'talk', label: 'Talk', key: '1' },
  { id: 'listen', label: 'Reply', key: '2' },
  { id: 'places', label: 'Places', key: '3' },
  { id: 'me', label: 'Me', key: '4' },
];

/** How a message came to be spoken. Only words the person wrote enter voice memory. */
export type SayOpts = { authored?: boolean; taps?: number };
export type SayFn = (text: string, opts?: SayOpts) => void;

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
  const online = useOnline();
  const [status, setStatus] = useState<DeviceStatus>('unsupported');
  useEffect(() => {
    deviceStatus().then(setStatus);
    const i = setInterval(() => deviceStatus().then(setStatus), 15000);
    return () => clearInterval(i);
  }, []);
  const local = status === 'available';
  return (
    <div className="hybrid-pill">
      <span className="seg" title={local ? 'Gemini Nano is ready in this browser' : 'No on-device model here; private details are held back from the cloud'}>
        <span className={`dot dot-${local ? 'on_device' : 'off'}`} aria-hidden />
        {local ? 'AI on this device' : 'Cloud AI · private details held back'}
      </span>
      <span className="seg">
        <span className={`dot dot-${online ? 'in_cloud' : 'off'}`} aria-hidden />
        {online ? 'Online' : 'Offline'}
      </span>
    </div>
  );
}

/** Big text for the person you're talking to: across a table, in a loud room, or for someone hard of hearing. */
function PartnerView({
  text,
  urgent,
  onClose,
}: {
  text: string;
  urgent: boolean;
  onClose: () => void;
}) {
  const { flip } = settingsStore.use();
  const closeRef = useRef<HTMLButtonElement>(null);
  const closeFn = useRef(onClose);
  closeFn.current = onClose;
  // Runs once per opening: focus Close, trap the rest of the page, restore focus on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    if (!settingsStore.get().scanning) closeRef.current?.focus();
    const others = [...document.querySelectorAll<HTMLElement>('.app > *:not(.partner):not(.scan-hint):not(.scan-back)')];
    others.forEach((el) => el.setAttribute('inert', ''));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeFn.current();
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      others.forEach((el) => el.removeAttribute('inert'));
      const back = opener && opener.isConnected ? opener : document.getElementById('msg');
      if (!settingsStore.get().scanning) back?.focus?.();
    };
  }, []);
  return (
    <div
      className={`partner ${urgent ? 'urgent' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={urgent ? 'Emergency message' : 'Message for your partner'}
      aria-describedby="partner-text"
    >
      <p id="partner-text" className={flip ? 'flipped' : ''}>{text}</p>
      <div className="partner-actions">
        <button className="ghost" onClick={() => speak(text, undefined, { record: false })}>▶ Say again</button>
        <button className="ghost" onClick={() => settingsStore.set((s) => ({ ...s, flip: !s.flip }))}>
          ⟲ Flip for person opposite
        </button>
        <button className="ghost close" ref={closeRef} onClick={onClose}>
          {urgent ? '■ Stop alarm' : 'Close'}
        </button>
      </div>
    </div>
  );
}

/**
 * Emergency needs a deliberate action so a stray touch can't trigger it:
 * pointer users hold for 0.8 s; keyboard and switch users press twice within 4 s.
 */
function EmergencyButton({ onTrigger }: { onTrigger: () => void }) {
  const [armed, setArmed] = useState(false);
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const disarm = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const armedAt = useRef(0);

  useEffect(() => () => {
    clearTimeout(timer.current);
    clearTimeout(disarm.current);
  }, []);

  const startHold = () => {
    held.current = false;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      held.current = true;
      setHolding(false);
      onTrigger();
    }, 800);
  };
  const endHold = () => {
    clearTimeout(timer.current);
    setHolding(false);
  };

  return (
    <button
      className={`sos-btn ${holding ? 'holding' : ''} ${armed ? 'armed' : ''}`}
      aria-label={armed ? 'Press again to call for help' : 'Emergency: hold, or press twice, to call for help'}
      onPointerDown={(e) => {
        if (e.pointerType !== 'mouse' || e.button === 0) startHold();
      }}
      onPointerUp={endHold}
      onPointerLeave={endHold}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        // A completed hold already triggered; ignore the click that follows it.
        if (held.current) {
          held.current = false;
          return;
        }
        // Everything else (keyboard, switch, screen-reader double-tap, click): press twice.
        // For pointer clicks the second press must be deliberate, not part of an accidental double-tap.
        if (armed && e.detail > 0 && Date.now() - armedAt.current < 400) return;
        if (armed) {
          clearTimeout(disarm.current);
          setArmed(false);
          onTrigger();
        } else {
          setArmed(true);
          armedAt.current = Date.now();
          disarm.current = window.setTimeout(() => setArmed(false), 4000);
        }
      }}
    >
      <span className="sos-icon" aria-hidden>!</span>
      <span className="sos-label" aria-live="assertive">{armed ? 'Press again' : holding ? 'Keep holding…' : 'Help'}</span>
    </button>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('talk');
  const [message, setMessage] = useState('');
  const startedAt = useRef<number | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [partner, setPartner] = useState<{ text: string; urgent: boolean } | null>(null);
  const alarm = useRef<number | undefined>(undefined);
  const settings = settingsStore.use();
  const phrases = phrasesStore.use();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // An AI suggestion put in the speak bar to check: spoken unchanged it is not the person's own words.
  const previewed = useRef('');
  const preview = (t: string) => {
    previewed.current = t;
    markStart();
    setMessage(t);
    if (!settingsStore.get().scanning) document.getElementById('msg')?.focus();
  };
  const sayBar = () => {
    const m = message.trim();
    if (!m) return;
    say(m, { authored: m !== previewed.current.trim(), taps: m === previewed.current.trim() ? 2 : m.length });
    previewed.current = '';
  };

  useEffect(() => {
    document.documentElement.dataset.theme = settings.dark ? 'dark' : 'light';
  }, [settings.dark]);

  // A chosen natural voice loads in the background; the alarm, quick replies and My phrases are prepared first.
  useEffect(() => initVoice(() => [...QUICK.map((q) => q.t), ...HOLD, ...phrasesStore.get().items.map((p) => p.text)]), []);
  // Load Gemini Nano into memory in the background (no-op when it isn't downloaded).
  useEffect(() => {
    const t = window.setTimeout(() => void warmDeviceModel(), 1500);
    return () => clearTimeout(t);
  }, []);

  const markStart = () => {
    if (startedAt.current === null) startedAt.current = Date.now();
  };

  const lastAuthored = useRef(true);
  const say: SayFn = (text, opts = {}) => {
    lastAuthored.current = opts.authored !== false;
    stopAlarm();
    speak(text, startedAt.current ?? undefined, opts);
    startedAt.current = null;
    setFlash(text);
    setAnnounce('');
    window.setTimeout(() => setAnnounce(`Said: ${text}`), 50);
    setMessage('');
  };

  function stopAlarm() {
    clearInterval(alarm.current);
    alarm.current = undefined;
  }

  const emergency = () => {
    const text = settings.emergencyText || 'I need help.';
    stopAlarm();
    setUrgent(true);
    speak(text, undefined, { record: false });
    // Keep repeating until the person (or someone helping) stops it.
    alarm.current = window.setInterval(() => speak(text, undefined, { record: false }), 7000);
    setPartner({ text, urgent: true });
  };

  const closePartner = useCallback(() => {
    clearInterval(alarm.current);
    alarm.current = undefined;
    setUrgent(false);
    stopSpeech();
    setPartner(null);
  }, []);

  useEffect(() => () => stopAlarm(), []);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 8000);
    return () => clearTimeout(t);
  }, [flash]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const i = TABS.findIndex((x) => e.code === `Digit${x.key}`);
      if (i < 0) return;
      e.preventDefault();
      setTab(TABS[i].id);
      tabRefs.current[i]?.focus();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    let j = -1;
    if (e.key === 'ArrowRight') j = (i + 1) % TABS.length;
    if (e.key === 'ArrowLeft') j = (i - 1 + TABS.length) % TABS.length;
    if (e.key === 'Home') j = 0;
    if (e.key === 'End') j = TABS.length - 1;
    if (j < 0) return;
    e.preventDefault();
    setTab(TABS[j].id);
    tabRefs.current[j]?.focus();
  };

  const saved = flash ? phrases.items.some((p) => p.text === flash) : false;

  return (
    <div className="app">
      <header className="top">
        <h1 className="sr-only">Utter — a voice for people who can’t speak aloud</h1>
        <div className="brand">
          <span className="logo" aria-hidden>
            <svg viewBox="0 0 32 32" width="28" height="28"><path d="M6 9a5 5 0 0 1 5-5h10a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5h-6l-6 5v-5a5 5 0 0 1-3-4.6z" fill="currentColor"/><path d="M12 12.5h8M12 16h5" stroke="var(--bg)" strokeWidth="2" strokeLinecap="round"/></svg>
          </span>
          <span className="name">Utter</span>
          <span className="tagline">Tap a few words. Utter says the whole sentence.</span>
        </div>
        <HybridPill />
      </header>

      {!isConfigured && import.meta.env.DEV && (
        <div className="setup">
          <b>Firebase isn’t connected yet.</b> Copy <code>.env.example</code> to <code>.env.local</code>, add your Firebase web
          config, and restart. Quick phrases and speech already work offline.
        </div>
      )}

      <div className="sr-only" role="status" aria-live="polite">{announce}</div>

      <Scanner />
      {partner && <PartnerView text={partner.text} urgent={partner.urgent} onClose={closePartner} />}

      <div className="speakbar" role="region" aria-label="Speak bar" data-scan-group>
        <EmergencyButton onTrigger={emergency} />
        <label htmlFor="msg" className="sr-only">Message to speak</label>
        <textarea
          id="msg"
          rows={1}
          value={message}
          placeholder={flash ? `Said: “${flash}”` : 'Your sentence appears here — or type it yourself'}
          onChange={(e) => {
            markStart();
            setMessage(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sayBar();
            }
          }}
        />
        {flash && !message && (
          <>
            <button className="ghost show" onClick={() => setPartner({ text: flash, urgent: false })} title="Show in big text">
              Show big
            </button>
            <button
              className="ghost show"
              disabled={saved}
              onClick={() => {
                addPhrase(flash, lastAuthored.current);
                setAnnounce('Saved to My phrases');
              }}
            >
              {saved ? '★ Saved' : '☆ Save'}
            </button>
          </>
        )}
        <button className="speak" onClick={sayBar} disabled={!message.trim()}>
          Speak
        </button>
      </div>

      <nav aria-label="Sections">
      <div className="tabs" role="tablist" aria-label="Sections" data-scan-group>
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            id={`tab-${t.id}`}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={tab === t.id ? `panel-${t.id}` : undefined}
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? 'active' : ''}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => onTabKey(e, i)}
            title={`Alt+${t.key}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      </nav>

      <main>
        <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'talk' && <Talk onSpeak={say} onEdit={preview} markStart={markStart} />}
        {tab === 'listen' && <Listen onSpeak={say} onEdit={preview} markStart={markStart} />}
        {tab === 'places' && <Places onSpeak={say} />}
        {tab === 'me' && <Me />}
        </div>
      </main>

      <footer className="foot">
        Utter is a free, open-source communication aid built on Firebase AI Logic hybrid inference. It is not a replacement for a
        clinically prescribed AAC system.
      </footer>
    </div>
  );
}
