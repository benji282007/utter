import { useEffect, useRef, useState } from 'react';

/** Two-step confirm for anything destructive. */
export function ConfirmButton({ label, confirm, onConfirm, ariaLabel }: { label: string; confirm: string; onConfirm: () => void; ariaLabel?: string }) {
  const [asking, setAsking] = useState(false);
  const yesRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const back = () => {
    setAsking(false);
    setTimeout(() => triggerRef.current?.focus(), 0);
  };
  useEffect(() => {
    if (asking) yesRef.current?.focus();
  }, [asking]);
  if (!asking)
    return (
      <button ref={triggerRef} className="ghost small" aria-label={ariaLabel} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  return (
    <span className="confirm" role="group" aria-label={`${label}?`}>
      <button ref={yesRef} className="ghost small danger" onClick={() => { onConfirm(); back(); }}>{confirm}</button>
      <button className="ghost small" onClick={back}>Cancel</button>
    </span>
  );
}
