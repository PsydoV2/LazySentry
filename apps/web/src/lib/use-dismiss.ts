// Exit animation for overlays (Modal, Popup, CommandPalette, ImportDialog).
// The parent unmounts an overlay the moment its onClose runs, which leaves
// no frame to animate out in. requestClose() instead flips `closing` (the
// overlay adds `is-closing`, which plays the CSS exit animation) and only
// calls the real onClose once that animation has had time to finish.
//
// A timer rather than onAnimationEnd: it still fires if the animation never
// runs at all (element hidden, animations disabled), so an overlay can never
// get stuck half-closed. Reduced motion skips the wait entirely.

import { useCallback, useEffect, useRef, useState } from 'react';

/** Matches --dur-exit in styles.css. */
const EXIT_MS = 160;

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function useDismiss(onClose: () => void): {
  closing: boolean;
  requestClose: () => void;
} {
  const [closing, setClosing] = useState(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const requestClose = useCallback(() => {
    if (prefersReducedMotion()) {
      onCloseRef.current();
      return;
    }
    setClosing(true);
  }, []);

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => onCloseRef.current(), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);

  return { closing, requestClose };
}
