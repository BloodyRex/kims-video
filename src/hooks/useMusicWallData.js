import { useCallback, useEffect, useState } from "react";
import { API_BASE_URL } from "../services/config";

const BASE = API_BASE_URL.endsWith("/") ? API_BASE_URL : `${API_BASE_URL}/`;

/**
 * Music Wall data = static daily pipeline JSON + KV admin overlay.
 * Auto data lives in /api/music-wall*.json; manual overrides live in KV via the
 * public /wall/music-wall/state endpoint — they are never overwritten by the
 * next automatic run.
 */
export function useMusicWallData() {
  const [state, setState] = useState({
    loading: true,
    error: false,
    base: null,
    sourcesDoc: null,
    adminState: null,
  });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setState((prev) => ({ ...prev, loading: true, error: false }));
      const [baseRes, srcRes, stateRes] = await Promise.allSettled([
        fetch("/api/music-wall.json").then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
        fetch("/api/music-wall-sources.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`${BASE}wall/music-wall/state`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (cancelled) return;
      if (baseRes.status !== "fulfilled" || !baseRes.value) {
        setState({ loading: false, error: true, base: null, sourcesDoc: null, adminState: null });
        return;
      }
      setState({
        loading: false,
        error: false,
        base: baseRes.value,
        sourcesDoc: srcRes.status === "fulfilled" ? srcRes.value : null,
        adminState: stateRes.status === "fulfilled" ? stateRes.value : null,
      });
    })();
    return () => { cancelled = true; };
  }, [nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, reload };
}

export default useMusicWallData;
