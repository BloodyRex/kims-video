/**
 * 电影节影片海报 / TMDB 元数据映射（共享工具）
 *
 * 电影节官方排片 JSON 里没有海报字段（只有片名/导演/单元）。为了让「本周」与
 * 「影片目录」能显示小海报并支持点击打开影片详情，我们用 TMDB（经 intel worker 的
 * /intelligence/festival-resolve）解析海报与 TMDB id，并把结果缓存在
 * data/festivals/film-posters.json（随 data/festivals 一起提交，增量解析）。
 *
 * 键：规范化片名 + "|" + 届次年份（同一片名在不同届次/年份可指向不同影片）。
 * 发布时（run.mjs）把 poster / tmdbId / titleEn / year 合并进 detail.films 与今日排片条目。
 */

/** 规范化片名：去变音符号、转小写、标点转空格（保留 CJK 与数字）。 */
export function normFilmTitle(s) {
  return String(s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, " ")
    .trim();
}

export function posterKey(title, year) {
  return `${normFilmTitle(title)}|${year == null ? "" : String(year)}`;
}

/** 从缓存 entries 里查影片海报（无命中/未解析返回 null）。 */
export function lookupFilmPoster(entries, film, editionYear) {
  if (!film || !film.title || !entries) return null;
  const hit = entries[posterKey(film.title, editionYear)];
  return hit && hit.found && hit.poster ? hit.poster : null;
}

/**
 * 查影片的 TMDB 元数据（poster / tmdbId / titleEn / year）。
 * 未命中或没有海报的条目返回 null（前端保持「尽量显示」）。
 */
export function lookupFilmMeta(entries, film, editionYear) {
  if (!film || !film.title || !entries) return null;
  const hit = entries[posterKey(film.title, editionYear)];
  if (!hit || !hit.found || !hit.poster) return null;
  const meta = { poster: hit.poster };
  if (hit.tmdbId) meta.tmdbId = hit.tmdbId;
  if (hit.titleEn) meta.titleEn = hit.titleEn;
  if (hit.year) meta.year = String(hit.year);
  return meta;
}

/**
 * 返回带 poster / tmdbId / titleEn / year 字段的 store 副本（不改原对象）：
 * films 里能匹配到 TMDB 的条目追加元数据，匹配不到保持原样。
 */
export function withFilmPosters(store, entries) {
  if (!store) return store;
  const year = store.edition?.year;
  const films = (store.films || []).map((f) => {
    const meta = lookupFilmMeta(entries, f, year);
    if (!meta) return f;
    const next = { ...f, poster: meta.poster };
    if (meta.tmdbId != null) next.tmdbId = meta.tmdbId;
    if (meta.titleEn && meta.titleEn !== f.title) next.titleEn = meta.titleEn;
    if (meta.year) next.year = meta.year;
    return next;
  });
  return { ...store, films };
}
