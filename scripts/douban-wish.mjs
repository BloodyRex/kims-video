// ═══════════════════════════════════════════════════════════════════
// 豆瓣公开「想看 / 在看 / 看过」片单解析（纯函数，无依赖）
// 被 workers/resources.js（GET /resources/douban/wish）与单元测试共用。
// 只读取豆瓣公开页面（movie.douban.com/people/<uid>/<status>），
// 不登录、不保存任何豆瓣个人标识。
// ═══════════════════════════════════════════════════════════════════

export const DOUBAN_STATUSES = ["wish", "do", "collect"];
export const DOUBAN_PAGE_SIZE = 15;
// 单次请求最多抓 4 页（60 条）；完整片单由前端用 start 游标循环读取，总上限 600 条
export const DOUBAN_MAX_ITEMS = 600;
export const DOUBAN_MAX_PAGES = 4;

/** 豆瓣用户 ID（个人主页路径里的那段）：字母 / 数字 / 下划线 / 连字符 / 点 */
export function isValidDoubanUid(uid) {
  return /^[A-Za-z0-9_.-]{1,64}$/.test(String(uid || "").trim());
}

export function doubanWishUrl(uid, status = "wish", start = 0) {
  const st = DOUBAN_STATUSES.includes(status) ? status : "wish";
  return `https://movie.douban.com/people/${encodeURIComponent(String(uid).trim())}/${st}?start=${start}&sort=time&rating=all&filter=all&mode=grid`;
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try {
        return String.fromCodePoint(parseInt(h, 16));
      } catch (_) {
        return "";
      }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try {
        return String.fromCodePoint(Number(d));
      } catch (_) {
        return "";
      }
    });
}

function stripTags(s) {
  return decodeEntities(String(s || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function splitTitleSegments(raw) {
  // 豆瓣片名格式：「中文名 / 原名 / 别名1 / 别名2(港)」→ 拆成多段
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return [];
  return text.split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
}

/** 别名尾部的地域/译名标注（如「(港)」「(台)」「(豆友译名)」）去掉，便于 TMDB 检索 */
function cleanAltTitle(s) {
  return String(s || "")
    .replace(/\s*[（(][^（）()]*[）)]\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const pickFirstTitle = (raw) => {
  const segs = splitTitleSegments(raw);
  return segs[0] || "";
};

function parseYearFromIntro(introHtml) {
  const text = stripTags(introHtml);
  if (!text) return null;
  const dm = text.match(/((?:19|20)\d{2})[-/.]\d{1,2}[-/.]\d{1,2}/);
  if (dm) return Number(dm[1]);
  const ym = text.match(/(?<!\d)((?:19|20)\d{2})(?!\d)/);
  return ym ? Number(ym[1]) : null;
}

/**
 * 解析豆瓣公开片单页 HTML（grid 模式）。
 * @returns {{ items: Array<{doubanId:string,title:string,year:number|null,cover:string}>, total: number|null, totalPages: number, blocked: boolean, empty: boolean }}
 */
export function parseDoubanWishHtml(rawHtml) {
  const html = String(rawHtml || "");
  const out = { items: [], total: null, totalPages: 1, blocked: false, empty: false };
  if (!html) return out;

  // 反爬 / 安全验证页：明确标记 blocked，交由前端提示降级为文字导入
  if (/captcha|安全验证|异常请求|有点像机器人|检测到有异常请求/i.test(html) && !/class="item\b/.test(html)) {
    out.blocked = true;
    return out;
  }

  const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "";
  const h1Text = stripTags(h1);
  const totalM = h1Text.match(/[（(]\s*(\d+)\s*[)）]/);
  if (totalM) out.total = Number(totalM[1]);
  const pagesM = html.match(/data-total-page="(\d+)"/);
  if (pagesM) out.totalPages = Math.max(1, Number(pagesM[1]));

  if (/还没有|尚未|还没有想看|还没有看过/.test(h1Text) || (!out.items.length && out.total === 0)) {
    out.empty = true;
    out.total = 0;
    out.totalPages = 1;
    return out;
  }

  const chunks = html.split(/<div class="item\b[^"]*"/).slice(1);
  const seen = new Set();
  for (const chunk of chunks) {
    // 只取当前条目自身的内容：遇到下一个条目 / 分页条就截断
    const body = chunk.split(/<div class="paginator"/)[0];
    const idM = body.match(/\/subject\/(\d+)\/?/);
    const doubanId = idM ? idM[1] : "";
    let title = "";
    const altTitles = [];
    const addAlt = (s) => {
      const cleaned = cleanAltTitle(s);
      if (!cleaned || cleaned === title) return;
      if (altTitles.some((x) => x.toLowerCase() === cleaned.toLowerCase())) return;
      if (altTitles.length < 6) altTitles.push(cleaned);
    };
    const titleLi = body.match(/<li class="title"[^>]*>([\s\S]*?)<\/li>/i);
    if (titleLi) {
      const a = titleLi[1].match(/<a[^>]*>([\s\S]*?)<\/a>/i);
      const segs = splitTitleSegments(stripTags(a ? a[1] : titleLi[1]).replace(/\s*\[可播放\]\s*/g, " "));
      if (segs.length) {
        title = segs[0];
        for (const s of segs.slice(1)) addAlt(s);
      }
      if (!title) {
        const em = titleLi[1].match(/<em[^>]*>([\s\S]*?)<\/em>/i);
        if (em) title = pickFirstTitle(stripTags(em[1]));
      }
    }
    const nbgM = body.match(/<a[^>]*class="nbg"[^>]*title="([^"]+)"/i) || body.match(/<a[^>]*title="([^"]+)"[^>]*class="nbg"/i);
    const nbgTitle = nbgM ? decodeEntities(nbgM[1]) : "";
    if (!title && nbgTitle) title = pickFirstTitle(nbgTitle);
    if (!title) {
      const alt = body.match(/<img[^>]*alt="([^"]+)"/i);
      if (alt) title = pickFirstTitle(decodeEntities(alt[1]));
    }
    if (!title) continue;
    // 封面 <a title="原名">（如「头号玩家」的 title 是 Ready Player One）也是可靠的检索别名
    if (nbgTitle && pickFirstTitle(nbgTitle) !== title) addAlt(pickFirstTitle(nbgTitle));

    const intro = body.match(/<li class="intro"[^>]*>([\s\S]*?)<\/li>/i);
    const year = intro ? parseYearFromIntro(intro[1]) : null;
    const coverM = body.match(/<img[^>]*src="([^"]+)"/i);
    const cover = coverM ? decodeEntities(coverM[1]) : "";

    const key = doubanId ? `d:${doubanId}` : `t:${title}|${year || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.items.push({ doubanId, title, year, cover, ...(altTitles.length ? { altTitles } : {}) });
  }
  if (!out.items.length && out.total !== 0) out.empty = out.total === 0;
  return out;
}
