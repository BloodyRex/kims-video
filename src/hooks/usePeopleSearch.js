import { useCallback, useEffect, useState } from "react";
import { API_BASE_URL } from "../services/config";

/**
 * usePeopleSearch — resolve a director / actor / creator name to the TMDB works
 * they made, for every search box on the site (Rex 2026-12-22).
 *
 * Calls GET /intelligence/people-search?q=… (debounced, session-cached in
 * memory). `hasMatch(tmdbId, "movie"|"tv", titles)` returns true when the card
 * belongs to one of the matched people, either by TMDB id (preferred) or by
 * title fallback (festival screenings only carry titles, no tmdbId).
 */

const BASE = API_BASE_URL.endsWith("/") ? API_BASE_URL : `${API_BASE_URL}/`;
const MIN_QUERY_LEN = 2;
const MEMORY_CACHE = new Map(); // qKey -> API payload
const CACHE_LIMIT = 60;

function normTitle(t) {
  return String(t || "").trim().toLowerCase();
}

function emptyState(query = "") {
  return {
    query,
    movieIds: new Set(),
    tvIds: new Set(),
    movieTitles: new Set(),
    tvTitles: new Set(),
    persons: [],
    loading: false,
  };
}

function fromPayload(query, d) {
  return {
    query,
    movieIds: new Set((d?.movieIds || []).map(String)),
    tvIds: new Set((d?.tvIds || []).map(String)),
    movieTitles: new Set((d?.movieTitles || []).map(normTitle).filter(Boolean)),
    tvTitles: new Set((d?.tvTitles || []).map(normTitle).filter(Boolean)),
    persons: Array.isArray(d?.persons) ? d.persons : [],
    loading: false,
  };
}

export function usePeopleSearch(query, { delay = 280, enabled = true } = {}) {
  const trimmed = String(query || "").trim();
  const qKey = trimmed.toLowerCase();
  const [state, setState] = useState(() => emptyState(""));

  useEffect(() => {
    if (!enabled || qKey.length < MIN_QUERY_LEN) {
      setState(emptyState(qKey));
      return;
    }
    const cached = MEMORY_CACHE.get(qKey);
    if (cached) {
      setState(fromPayload(qKey, cached));
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (!cancelled) {
        setState((prev) => ({
          ...(prev.query === qKey ? prev : emptyState(qKey)),
          query: qKey,
          loading: true,
        }));
      }
      try {
        const res = await fetch(`${BASE}intelligence/people-search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        if (cancelled) return;
        MEMORY_CACHE.set(qKey, d);
        if (MEMORY_CACHE.size > CACHE_LIMIT) {
          const oldest = MEMORY_CACHE.keys().next().value;
          MEMORY_CACHE.delete(oldest);
        }
        setState(fromPayload(qKey, d));
      } catch (e) {
        if (cancelled) return;
        setState(emptyState(qKey));
      }
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [qKey, trimmed, delay, enabled]);

  const active = state.query === qKey;
  // Pending covers both the debounce wait (state still belongs to the previous
  // query) and the in-flight request, so UIs don't flash "no results" early.
  const pending = qKey.length >= MIN_QUERY_LEN && (!active || state.loading);

  const hasMatch = useCallback(
    (tmdbId, mediaType, titles = []) => {
      if (!active) return false;
      const isTv = mediaType === "tv";
      const ids = isTv ? state.tvIds : state.movieIds;
      const id = tmdbId == null ? "" : String(tmdbId);
      if (id && ids.has(id)) return true;
      const ts = isTv ? state.tvTitles : state.movieTitles;
      if (!ts.size) return false;
      for (const t of titles || []) {
        const key = normTitle(t);
        if (key && ts.has(key)) return true;
      }
      return false;
    },
    [active, state.movieIds, state.tvIds, state.movieTitles, state.tvTitles]
  );

  const matchesAnyType = useCallback(
    (tmdbId, titles = []) => hasMatch(tmdbId, "movie", titles) || hasMatch(tmdbId, "tv", titles),
    [hasMatch]
  );

  return {
    active,
    loading: pending,
    persons: active ? state.persons : [],
    hasMatch,
    matchesAnyType,
  };
}

export default usePeopleSearch;
