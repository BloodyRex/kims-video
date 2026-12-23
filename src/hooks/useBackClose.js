import { useEffect, useRef } from "react";

let overlaySeq = 0;

/**
 * Mobile back gesture / browser Back closes a detail overlay instead of
 * leaving the page (same effect as tapping the overlay's X button).
 *
 * While `open` is true, one same-URL history entry tagged with a unique token
 * is pushed on top of the current entry. Going Back pops that entry and fires
 * `popstate`, which calls the latest `onClose`. Closing programmatically (X /
 * backdrop / ESC / unmount) removes the pushed entry again so the next Back
 * still leaves the page as expected.
 *
 * StrictMode-safe: the token is pushed once per open session, and unmount
 * cleanup is deferred to a macrotask so the immediate dev re-setup cancels it.
 */
export default function useBackClose(open, onClose) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pushedRef = useRef(null);
  const cleanupTimerRef = useRef(null);

  useEffect(() => {
    if (cleanupTimerRef.current) {
      clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }

    const popOwnEntry = () => {
      const token = pushedRef.current;
      if (!token) return;
      pushedRef.current = null;
      if (window.history.state && window.history.state.__backClose === token) {
        window.history.back();
      }
    };

    if (!open) {
      popOwnEntry();
      return undefined;
    }

    if (!pushedRef.current) {
      overlaySeq += 1;
      const token = `overlay-back-${Date.now()}-${overlaySeq}`;
      const cur = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...cur, __backClose: token }, "", window.location.href);
      pushedRef.current = token;
    }

    const token = pushedRef.current;
    const onPop = () => {
      if (pushedRef.current !== token) return;
      // Our pushed entry is no longer current -> Back closed the overlay.
      if (!(window.history.state && window.history.state.__backClose === token)) {
        pushedRef.current = null;
        onCloseRef.current?.();
      }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (pushedRef.current === token) {
        cleanupTimerRef.current = setTimeout(() => {
          cleanupTimerRef.current = null;
          if (pushedRef.current === token) popOwnEntry();
        }, 0);
      }
    };
  }, [open]);
}
