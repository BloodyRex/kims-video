/**
 * Intelligence data pipeline configuration.
 * Music discovery now lives entirely in the Music Wall pipeline
 * (Bandcamp / Pitchfork / The Quietus / Stereogum / Blow / Modern Jazz Today /
 * Apple Music charts) — the old music-picks pipeline is gone.
 */
export const INTELLIGENCE_CONFIG = {
  releaseWindowDays: 30,
  // ── Weekly continuity (Rex 2026-09-30) ──
  // 每周第一天（周一）入选的作品本周内固定保留；周二起只增量新增，不重新筛选；
  // 下周一重置。仅作用于依赖上线时间窗口的栏目（见 scripts/weekly-continuity.js
  // 的 WEEKLY_SCOPE）。enabled=false 即回退到原每日规则。
  weeklyContinuity: {
    enabled: true,
    cap: 25, // 全局安全阀：每栏目累计显示上限
    caps: {
      // Raised 2026-12-23 to leave room for editorial RSS discoveries alongside
      // the TMDB selections (movie nowPlaying 20 + ~16 RSS, TV ongoing 13 + ~11 RSS).
      "movies.json.releasedThisWeek": 40,
      "movies.json.nowPlaying": 50,
      "tv.json.premieresThisWeek": 35,
      "tv.json.ongoing": 40,
      "coming.json.next30Days": 50,
    },
  },
};
