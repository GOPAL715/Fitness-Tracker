import { useCallback, useEffect, useRef, useState } from "react";

export type UndoOffer = { message: string; restore: () => Promise<void> };

/**
 * Undo-for-deletion state shared by the list views.
 *
 * <p>The delete itself is immediate (the server row is gone); the offer keeps a snapshot-based
 * restore closure alive for a short window so an accidental delete can be reversed by
 * re-creating the row — with a fresh id, which is fine for these aggregate roots. After the
 * window the snapshot is dropped and the deletion is simply final.
 */
export function useUndoDelete(timeoutMs = 10000) {
  const [undo, setUndo] = useState<UndoOffer | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const offer = useCallback((message: string, restore: () => Promise<void>) => {
    clearTimer();
    setUndo({ message, restore });
    timer.current = setTimeout(() => setUndo(null), timeoutMs);
  }, [clearTimer, timeoutMs]);

  const dismiss = useCallback(() => {
    clearTimer();
    setUndo(null);
  }, [clearTimer]);

  const runUndo = useCallback(async () => {
    const current = undo;
    clearTimer();
    setUndo(null);
    if (current) await current.restore();
  }, [clearTimer, undo]);

  useEffect(() => clearTimer, [clearTimer]);

  return { undo, offer, dismiss, runUndo };
}
