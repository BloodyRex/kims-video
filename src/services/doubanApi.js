import { API_BASE_URL } from "./config";

// 豆瓣公开片单读取（经 resources worker 代理，避免浏览器跨域；不带任何豆瓣账号凭证）。
// 成功返回 { ok, uid, status, total, start, nextStart, items: [{ doubanId, title, year, cover, altTitles? }], pages, totalPages }；
// nextStart 不为 null 时表示还有后续条目，前端以 start=nextStart 继续请求即可读完整个片单（见 readAllDoubanWish）。
// 失败抛出 Error，message 为错误码：blocked / not_public / not_found / bad_uid / fetch_failed / network。
export async function fetchDoubanWish(uid, status = "wish", { start = 0, pages = 4 } = {}) {
  const base = API_BASE_URL.endsWith("/") ? API_BASE_URL : API_BASE_URL + "/";
  const qs = new URLSearchParams({
    uid: String(uid || "").trim(),
    status: String(status || "wish").toLowerCase(),
    start: String(Math.max(0, Number(start) || 0)),
    pages: String(pages),
  });
  let r;
  try {
    r = await fetch(`${base}resources/douban/wish?${qs.toString()}`);
  } catch (_) {
    throw new Error("network");
  }
  const j = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
  if (!j || j.ok !== true) throw new Error(j && j.error ? String(j.error) : "fetch_failed");
  return j;
}
