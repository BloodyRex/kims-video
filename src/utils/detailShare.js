/**
 * Shared metadata for card detail share actions (2026-12-24).
 *
 * Detail components render their full card with `data-share-detail="true"` and
 * these attributes. The App-level ShareButton reads them directly from the DOM
 * when a card overlay is open, so no page-to-App state plumbing is needed and
 * closing the overlay automatically switches sharing back to the page.
 */

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** Build JSX attributes for a detail card root. */
export function detailShareAttrs({
  locale = "zh",
  title = "",
  titleEn = "",
  year = "",
  typeLabel = "",
  subtitle = "",
  summary = "",
  rating = null,
  releaseDate = "",
  genres = [],
  sourceCount = 0,
  image = "",
} = {}) {
  const zh = locale === "zh";
  const displayTitle = clean(title || titleEn) || "Kim's Video";
  const meta = [];
  if (year) meta.push(String(year));
  if (typeLabel) meta.push(clean(typeLabel));
  if (subtitle) meta.push(clean(subtitle));
  const numRating = Number(rating);
  if (Number.isFinite(numRating) && numRating > 0) {
    meta.push(zh ? `评分 ${numRating.toFixed(1)}` : `Rating ${numRating.toFixed(1)}`);
  }
  if (releaseDate) meta.push(zh ? `日期 ${releaseDate}` : `Date ${releaseDate}`);
  const genreList = Array.isArray(genres) ? genres : (genres ? [genres] : []);
  if (genreList.length) meta.push(genreList.slice(0, 3).map(clean).filter(Boolean).join(" / "));
  if (Number(sourceCount) > 0) meta.push(zh ? `${sourceCount} 个推荐来源` : `${sourceCount} source(s)`);

  let description = zh ? `《${displayTitle}》` : `"${displayTitle}"`;
  if (titleEn && titleEn !== displayTitle) description += ` (${clean(titleEn)})`;
  if (meta.length) description += ` — ${meta.join(" · ")}`;
  const synopsis = clean(summary);
  if (synopsis) {
    description += (zh ? " 简介：" : " Synopsis: ") + (synopsis.length > 120 ? `${synopsis.slice(0, 120)}…` : synopsis);
  }

  return {
    "data-share-detail": "true",
    "data-share-title": year ? `${displayTitle} (${year})` : displayTitle,
    "data-share-description": description,
    "data-share-image": clean(image),
  };
}

/** Read the currently open card detail (or null when no detail overlay is open). */
export function getActiveDetailShare() {
  if (typeof document === "undefined") return null;
  // 取 DOM 里最后一个匹配节点：后打开的浮层（如购物车内再点开的详情）在文档顺序里靠后，
  // 分享应指向最上层那个。
  const nodes = document.querySelectorAll('[data-share-detail="true"]');
  const node = nodes.length ? nodes[nodes.length - 1] : null;
  if (!node) return null;
  return {
    node,
    title: node.getAttribute("data-share-title") || "",
    description: node.getAttribute("data-share-description") || "",
    image: node.getAttribute("data-share-image") || "",
    url: window.location.href,
  };
}
