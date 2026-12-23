import { weekBounds } from "../config/week-policy.js";

/**
 * Backfill tv.json from the weekly-locked coming.json TV list (2026-12-24).
 * TV items dated after the current natural week's Sunday → upcoming;
 * items inside the current Monday–Sunday week → premieresThisWeek.
 * Never duplicates a TMDB id already present in any tv.json bucket.
 */
export function backfillTvFromComing(tvData, comingItems, today) {
  const wk = weekBounds(today);
  const out = { addedUpcoming: 0, addedPremieres: 0, premiereIds: [] };
  if (!wk || !tvData || typeof tvData !== "object" || !Array.isArray(comingItems)) return out;
  const known = new Set();
  for (const k of ["premieresThisWeek", "upcoming", "ongoing"]) {
    for (const it of (Array.isArray(tvData[k]) ? tvData[k] : [])) {
      if (it?.tmdbId != null) known.add(String(it.tmdbId));
    }
  }
  for (const it of comingItems) {
    if (!it || it.mediaType !== "tv" || it.tmdbId == null || !it.releaseDate) continue;
    const id = String(it.tmdbId);
    if (known.has(id)) continue;
    if (it.releaseDate > wk.weekEnd) {
      if (!Array.isArray(tvData.upcoming)) tvData.upcoming = [];
      tvData.upcoming.push({ ...it });
      known.add(id);
      out.addedUpcoming++;
    } else if (it.releaseDate >= wk.weekStart) {
      if (!Array.isArray(tvData.premieresThisWeek)) tvData.premieresThisWeek = [];
      tvData.premieresThisWeek.push({ ...it });
      known.add(id);
      out.addedPremieres++;
      out.premiereIds.push(id);
    }
  }
  return out;
}
