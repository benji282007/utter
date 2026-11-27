import { useEffect, useRef } from 'react';
import { settingsStore } from '../lib/store';

/**
 * Switch scanning: lets someone who can only press one button (a head switch, a sip-and-puff, the
 * space bar, a single big button) use the whole app. Utter highlights each row in turn; one press
 * picks the row, then it steps through that row's buttons; a second press activates the button.
 *
 * Rows are any element marked data-scan-group. Works across every tab with no per-screen code.
 */
export function Scanner() {
  const s = settingsStore.use();
  const state = useRef<{ level: 'group' | 'item'; i: number; loops: number; group: HTMLElement | null }>({
    level: 'group',
    i: -1,
    loops: 0,
    group: null,
  });

  useEffect(() => {
    if (!s.scanning) return;
    const st = state.current;
    st.level = 'group';
    st.i = -1;
    st.group = null;

    const visible = (el: HTMLElement) => el.offsetParent !== null || el.getClientRects().length > 0;
    const items = (g: HTMLElement) =>
      [...g.querySelectorAll<HTMLElement>('button:not(:disabled), [data-scan-item]')].filter(visible);
    // Only rows that contain something to press; inside an open dialog, only the dialog.
    const groups = () => {
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
      if (dialog) return [dialog];
      return [...document.querySelectorAll<HTMLElement>('[data-scan-group]')].filter((g) => visible(g) && items(g).length > 0);
    };

    const clear = () => document.querySelectorAll('.scan-focus').forEach((e) => e.classList.remove('scan-focus'));
    const current = () => (st.level === 'group' ? groups() : st.group ? items(st.group) : []);

    const step = () => {
      const list = current();
      if (!list.length) {
        st.level = 'group';
        st.i = -1;
        return;
      }
      st.i = (st.i + 1) % list.length;
      if (st.i === 0 && st.level === 'item' && ++st.loops > 1) {
        // Nothing picked after two passes: go back up to rows.
        st.level = 'group';
        st.i = 0;
        st.loops = 0;
      }
      clear();
      const el = current()[st.i];
      if (el) {
        el.classList.add('scan-focus');
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    };

    const press = () => {
      const list = current();
      const el = list[st.i];
      if (!el) return;
      if (st.level === 'group') {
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
      }
      restart();
    };

    let timer = setInterval(step, s.scanMs);
    const restart = () => {
      clearInterval(timer);
      timer = setInterval(step, s.scanMs);
    };

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) press();
      }
    };
    addEventListener('keydown', onKey, true);
    step();
    return () => {
      clearInterval(timer);
      removeEventListener('keydown', onKey, true);
      clear();
    };
  }, [s.scanning, s.scanMs]);

  if (!s.scanning) return null;
  return (
    <div className="scan-hint" role="status">
      Switch scanning on · press <kbd>Space</kbd> to pick
      <button className="ghost small" onClick={() => settingsStore.set((x) => ({ ...x, scanning: false }))}>
        Turn off
      </button>
    </div>
  );
}
