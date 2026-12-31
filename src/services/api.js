import { API_BASE_URL } from "./config";
import { parseJSON } from "../utils/parseJSON";
import { titlesLikelySame } from "../utils/mediaType";

// 单次请求超时保护：避免上游偶发挂起时调用方（如豆瓣片单批量匹配）一直等待
const timeoutSignal = (ms) => {
  try {
    return typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
  } catch (_) {
    return undefined;
  }
};

export const generateAIContent = async (
  prompt,
  systemInstruction,
  responseSchema = null,
  locale = "zh"
) => {
  // Retry once on network/API failure (DeepSeek is flaky); 120s timeout guard
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500));
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 120000);
      const response = await fetch(API_BASE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          systemInstruction,
          responseSchema,
          language: locale === "en" ? "en-US" : "zh-CN",
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!response.ok) {
        throw new Error(`API Error ${response.status}`);
      }

      const result = await response.json();

      if (result.error) {
        throw new Error(result.error);
      }

      return result.content;
    } catch (e) {
      if (attempt === 1) throw e;
    }
  }
};

export const fetchMovieByTmdbId = async (tmdbId, locale = "zh", type = null) => {
  try {
    const response = await fetch(API_BASE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tmdbId: Number(tmdbId),
        language: locale === "en" ? "en-US" : "zh-CN",
        ...(type === "tv" || type === "movie" ? { type } : {}),
      }),
      signal: timeoutSignal(12000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data.content || null;
  } catch (e) {
    return null;
  }
};

/**
 * 带类型纠错的详情读取：AI 推荐条目的类型标签（"电影"/"剧集"）偶尔标错，而 TMDB 的
 * movie / tv 是两套 id 空间（同数字 id 可能是另一部作品）。先用 preferredKind 取；
 * 标题对不上（或根本没数据）时再试另一种类型，取对得上的那个。
 * @returns {Promise<{data: object|null, kind: "movie"|"tv"}>}
 */
export const fetchMovieByTmdbIdSmart = async (tmdbId, locale = "zh", preferredKind = "movie", expectedTitle = "") => {
  const firstKind = preferredKind === "tv" ? "tv" : "movie";
  const otherKind = firstKind === "tv" ? "movie" : "tv";
  const first = await fetchMovieByTmdbId(tmdbId, locale, firstKind);
  const matches = (d) => d && (!expectedTitle || titlesLikelySame(d.title, expectedTitle) || titlesLikelySame(d.originalTitle, expectedTitle));
  if (matches(first)) return { data: first, kind: firstKind };
  if (!first) {
    const second = await fetchMovieByTmdbId(tmdbId, locale, otherKind);
    if (second) return { data: second, kind: otherKind };
    return { data: null, kind: firstKind };
  }
  // 有数据但标题对不上：试另一种类型，对得上就换
  const second = await fetchMovieByTmdbId(tmdbId, locale, otherKind);
  if (second && matches(second)) return { data: second, kind: otherKind };
  return { data: first, kind: firstKind };
};

export const fetchMovieSuggestions = async (query, locale = "zh") => {
  try {
    const response = await fetch(API_BASE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        searchQuery: query,
        language: locale === "en" ? "en-US" : "zh-CN",
      }),
      signal: timeoutSignal(12000),
    });
    if (!response.ok) return [];
    const data = await response.json();
    return Array.isArray(data.content) ? data.content : [];
  } catch (e) {
    return [];
  }
};

export const verifyMovieTmdbId = async (title, year, locale = "zh") => {
  try {
    const response = await fetch(API_BASE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        searchTitle: title,
        searchYear: year || "",
        language: locale === "en" ? "en-US" : "zh-CN",
      }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data.content || null;
  } catch (_) {
    return null;
  }
};

export const repairRecommendationFields = async (rec, generateAIContent, locale = "zh") => {
  const missingFields = [];

  if (!rec.director) missingFields.push("director");
  if (!rec.year) missingFields.push("year");
  if (!rec.originalTitle) missingFields.push("originalTitle");
  if (!rec.type) missingFields.push("type");

  if (missingFields.length === 0) return rec;

  const prompt = locale === "en"
    ? `Please fill in the following movie/TV information (must be based on real knowledge, do not fabricate):

Film: ${rec.title}
${rec.reason ? "Description: " + rec.reason : ""}
${rec.year ? "Year: " + rec.year : ""}
${rec.type ? "Known type: " + rec.type : ""}

Missing fields: ${missingFields.join(",")}

Use the "Description" above to accurately identify which work this is, do not guess based on title only.

Output strict JSON only:
{
  "director": "",
  "year": "",
  "originalTitle": "",
  "type": ""
}`
    : `请补全以下影视信息（必须基于真实常识，不允许编造明显错误）：

影片：${rec.title}
${rec.reason ? "背景描述：" + rec.reason : ""}
${rec.year ? "年份：" + rec.year : ""}
${rec.type ? "已知类型：" + rec.type : ""}

缺失字段：${missingFields.join(",")}

根据以上"背景描述"准确定位是哪一部作品，不要仅根据中文名联想。

只输出严格JSON：
{
  "director": "",
  "year": "",
  "originalTitle": "",
  "type": ""
}`;

  const responseText = await generateAIContent(
    prompt,
    locale === "en" ? "You are a film information verification system. Output JSON only." : "你是影视信息校对系统，只输出JSON。",
    {
      type: "object",
      properties: {
        director: { type: "string" },
        year: { type: "string" },
        originalTitle: { type: "string" },
        type: { type: "string", description: locale === "en" ? "Movie or TV Series" : "电影 或 剧集" },
      },
    },
    locale
  );

  const fixed = parseJSON(responseText);

  const result = { ...rec };
  if (fixed && typeof fixed === "object") {
    if (missingFields.includes("director") && fixed.director)
      result.director = fixed.director;
    if (missingFields.includes("year") && fixed.year) result.year = fixed.year;
    if (missingFields.includes("originalTitle") && fixed.originalTitle)
      result.originalTitle = fixed.originalTitle;
    if (missingFields.includes("type") && fixed.type) result.type = fixed.type;
  }
  return result;
};
