import { useEffect, useRef } from 'react';
import { cue } from '../lib/speech';
import { settingsStore } from '../lib/store';

/**
 * Switch scanning: lets someone who can only press one or two buttons (a head switch, sip-and-puff,
 * the space bar) use the whole app. Rows light up in turn; one press opens a row, the next picks a
 * button. Each row ends with a "back" stop so a wrong row costs one press, not a full cycle.
 *
 * One switch: Space (or Enter) selects, the timer moves. Two switches: Space moves, Enter selects.
 * Rows are any element marked data-scan-group. An open dialog is scanned on its own.
 */
const BACK = '__back__';

export function Scanner() {
  const s = settingsStore.use();
  const state = useRef<{ level: 'group' | 'item'; i: number; loops: number; group: HTMLElement | null }>({
    level: 'group',
    i: -1,
    loops: 0,
    group: null,
  });
  const backRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!s.scanning) return;
    const st = state.current;
    st.level = 'group';
    st.i = -1;
    st.group = null;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // A focused checkbox or button would swallow the switch key: start from a clean slate.
    (document.activeElement as HTMLElement | null)?.blur?.();
    let pending: number | undefined;

    const visible = (el: HTMLElement) => el.offsetParent !== null || el.getClientRects().length > 0;
    const items = (g: HTMLElement) =>
      [...g.querySelectorAll<HTMLElement>('button:not(:disabled), [data-scan-item]')].filter(visible);
    const groups = () => {
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
      if (dialog) return [dialog];
      return [...document.querySelectorAll<HTMLElement>('[data-scan-group]')].filter((g) => visible(g) && items(g).length > 0);
    };
    // Item level ends with a virtual "back" stop.
    const list = (): (HTMLElement | typeof BACK)[] =>
      st.level === 'group' ? groups() : st.group ? [...items(st.group), BACK] : [];

    const clear = () => {
      document.querySelectorAll('.scan-focus').forEach((e) => e.classList.remove('scan-focus'));
      backRef.current?.classList.remove('show');
    };
    const label = (el: HTMLElement) =>
      el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || '';

    const highlight = () => {
      clear();
      const el = list()[st.i];
      if (!el) return;
      if (el === BACK) {
        backRef.current?.classList.add('show');
        if (s.scanAudio) cue('back');
        return;
      }
      el.classList.add('scan-focus');
      el.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
      if (s.scanAudio) cue(st.level === 'group' ? label(el).split(' ').slice(0, 3).join(' ') : label(el));
    };

    const step = () => {
      const l = list();
      if (!l.length) {
        st.level = 'group';
        st.i = -1;
        return;
      }
      st.i = (st.i + 1) % l.length;
      if (st.i === 0 && st.level === 'item' && ++st.loops > 2) { // the first highlight counts as 1: allow two full passes
        st.level = 'group';
        st.i = 0;
        st.loops = 0;
      }
      highlight();
    };

    const select = () => {
      const el = list()[st.i];
      if (!el) return;
      if (el === BACK) {
        st.level = 'group';
        st.i = -1;
        step();
      } else if (st.level === 'group') {
        st.group = el;
        st.level = 'item';
        st.i = -1;
        st.loops = 0;
        step();
      } else {
        clear();
        el.click();
        st.level = 'group';
        st.i = -1;
        // Give the UI a moment to update, then start from the first row again.
        clearTimeout(pending);
        pending = window.setTimeout(step, 60);
      }
      restart();
    };

    let timer: number | undefined;
    const restart = () => {
      clearInterval(timer);
      if (!s.twoSwitch) timer = window.setInterval(step, s.scanMs);
    };

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // Switch keys always drive scanning, except inside a field the person is deliberately typing in
      // (the speak bar is scanned too, so it never traps a switch user).
      const typing =
        t &&
        t.id !== 'msg' &&
        (t.isContentEditable ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          (t.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes((t as HTMLInputElement).type)));
      if (typing) return;
      const isMove = s.twoSwitch && e.key === ' ';
      const isSelect = s.twoSwitch ? e.key === 'Enter' : e.key === ' ' || e.key === 'Enter';
      if (!isMove && !isSelect) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return; // ignore held keys (tremor)
      if (isMove) step();
      else select();
    };
    addEventListener('keydown', onKey, true);
    // Pause before the first highlight so the person can get ready (adjustable in Me → Access).
    const first = window.setTimeout(() => {
      step();
      restart();
    }, s.scanStartMs ?? 800);
    return () => {
      clearTimeout(first);
      clearTimeout(pending);
      clearInterval(timer);
      removeEventListener('keydown', onKey, true);
      clear();
    };
  }, [s.scanning, s.scanMs, s.twoSwitch, s.scanAudio, s.scanStartMs]);

  if (!s.scanning) return null;
  return (
    <>
      <div ref={backRef} className="scan-back" aria-hidden>
        ↩ Back to rows
      </div>
      <div className="scan-hint" role="status" data-scan-group>
        {s.twoSwitch ? (
          <>Scanning · <kbd>Space</kbd> moves, <kbd>Enter</kbd> chooses</>
        ) : (
          <>Scanning · press <kbd>Space</kbd> to choose</>
        )}
        <button className="ghost small" onClick={() => settingsStore.set((x) => ({ ...x, scanning: false }))}>
          Turn off
        </button>
      </div>
    </>
  );
}
