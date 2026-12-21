/**
 * Old-work policy for the Intelligence surfaces (Rex 2026-12-22).
 *
 * Goal: the Intelligence page only recommends *currently relevant* works.
 *   · An OLD movie may appear only when it has a recent theatrical re-release
 *     (TMDB now_playing / current festival screening) and is then flagged
 *     `reRelease: true` so cards can show a clear 重映 label.
 *   · An OLD series may appear only when it has aired a new episode recently
 *     (within `tvRecentUpdateDays`) and is then flagged `oldSeries: true` with
 *     its S/E fields filled so cards show `SxEy`.
 *   · Recent works (premiered/released within the last year) are unaffected.
 *
 * Shared by the intel Worker (selection gates) and the daily pipeline (defence
 * in depth + weekly-lock pruning). Pure JS, no runtime-specific APIs.
 */

export const OLD_WORK_POLICY = Object.freeze({
  // 原上映日早于今天 N 天 → 老片（超过一年）
  movieOldDays: 365,
  // 近期重映：院线上映记录落在最近 N 天内（含少量未来档期）
  reReleaseRecentDays: 120,
  // 首播日早于今天 N 天 → 老剧（超过一年）
  tvOldDays: 365,
  // 最近更新：最新已播集在最近 N 天内（热播/有更新的窗口）
  tvRecentUpdateDays: 90,
});

const YMD_RE = /^(\d{4}-\d{2}-\d{2})/;

/** Normalize any date-ish value to YYYY-MM-DD (or ""). */
export function toYmd(value) {
  if (!value) return "";
  if (typeof value === "string") {
    const m = value.match(YMD_RE);
    return m ? m[1] : "";
  }
  return "";
}

/** Shift a YYYY-MM-DD string by N days (UTC noon avoids DST edge cases). */
export function shiftYmd(dayStr, days) {
  const base = Date.parse(`${dayStr}T12:00:00Z`);
  if (!Number.isFinite(base)) return "";
  return new Date(base + days * 86400000).toISOString().slice(0, 10);
}

/** Today's date in Asia/Shanghai as YYYY-MM-DD. */
export function todayCN(now = new Date()) {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}

function firstAirDate(item) {
  return (
    toYmd(item?.seriesFirstAirDate) ||
    toYmd(item?.releaseDate) ||
    toYmd(item?.first_air_date) ||
    toYmd(item?.firstAirDate) ||
    ""
  );
}

function movieDate(item) {
  return (
    toYmd(item?.originalReleaseDate) ||
    toYmd(item?.releaseDate) ||
    toYmd(item?.release_date) ||
    ""
  );
}

/** True when the film's original release is older than `movieOldDays`. */
export function isOldMovie(item, today = todayCN()) {
  if (!item) return false;
  const d = movieDate(item);
  if (d) return d < shiftYmd(today, -OLD_WORK_POLICY.movieOldDays);
  const y = Number(item.year || 0);
  return y > 0 && y <= Number(today.slice(0, 4)) - 2;
}

/** Old films are allowed only when explicitly flagged as a recent re-release. */
export function isMovieAllowed(item, today = todayCN()) {
  return !isOldMovie(item, today) || item?.reRelease === true;
}

/** True when the series premiered older than `tvOldDays`. */
export function isOldSeries(item, today = todayCN()) {
  if (!item) return false;
  const d = firstAirDate(item);
  if (d) return d < shiftYmd(today, -OLD_WORK_POLICY.tvOldDays);
  const y = Number(item.year || 0);
  return y > 0 && y <= Number(today.slice(0, 4)) - 2;
}

/**
 * True when the series aired a new episode recently (latest episode date within
 * `tvRecentUpdateDays`, not in the future). Future `next_episode_to_air` dates
 * do NOT count as a recent update.
 */
export function isTvRecentlyUpdated(item, today = todayCN()) {
  if (!item) return false;
  const latest =
    toYmd(item.latestAirDate) ||
    toYmd(item.last_episode_to_air?.air_date) ||
    "";
  if (!latest) return false;
  const cutoff = shiftYmd(today, -OLD_WORK_POLICY.tvRecentUpdateDays);
  return latest <= today && latest >= cutoff;
}

/**
 * A series counts as active when it aired a new episode recently OR it
 * premiered recently (a brand-new show without episode detail yet).
 */
export function isTvActive(item, today = todayCN()) {
  if (!item) return false;
  if (isTvRecentlyUpdated(item, today)) return true;
  const first = firstAirDate(item);
  if (!first) return false;
  const cutoff = shiftYmd(today, -OLD_WORK_POLICY.tvRecentUpdateDays);
  return first >= cutoff && first <= today;
}

/**
 * Series allowed on recommendation surfaces:
 *   - upcoming/unreleased series (first air date in the future) → allowed
 *   - old series → allowed only with a recent episode update
 *   - any other series → must be active (recent update/premiere)
 */
export function isTvRecommendable(item, today = todayCN()) {
  if (!item) return false;
  const first = firstAirDate(item);
  if (first && first > today) return true;
  return isTvActive(item, today);
}

/** Mark an item as an old series that qualifies via a recent update. */
export function tagOldSeries(item, today = todayCN()) {
  if (!item || !isOldSeries(item, today)) return item;
  item.oldSeries = true;
  return item;
}
