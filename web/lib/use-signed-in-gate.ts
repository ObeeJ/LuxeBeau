import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/store";

/** Runs `signedIn` or `signedOut` once we know which one the visitor is. On a
    slow connection that answer can arrive after they tap a button; without
    waiting, signed-in customers were asked to sign in again. */
export function useSignedInGate() {
  const [checking, setChecking] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const gate = useCallback((signedIn: () => void, signedOut: () => void) => {
    const go = () => (useAuth.getState().user ? signedIn() : signedOut());
    if (useAuth.getState().status !== "loading") return go();
    if (stop.current) return; // already waiting on an earlier tap
    setChecking(true);
    const off = useAuth.subscribe(s => {
      if (s.status === "loading") return;
      off();
      stop.current = null;
      setChecking(false);
      go();
    });
    stop.current = off;
  }, []);

  return { gate, checking };
}
