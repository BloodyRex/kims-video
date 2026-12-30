/**
 * resource-match.mjs — 资源名称解析 / 匹配 / 排序（纯函数，无 IO、无 env）
 *
 * 供 workers/resources.js（Cue 网关检索）和 tests/unit/resource-match.test.mjs 共用。
 * 所有标签都只从资源名（及网关给出的 resolution 字段）里**真实出现**的关键字得出，
 * 不做任何推断（需求：标签必须有实际数据支持）。
 */

const CJK_RE = /[\u4e00-\u9fff]/;

/** 标题比对用规范化：NFKC + 小写 + 去掉所有非字母数字字符 */
export function normalizeMatchText(s) {
  return String(s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/* ── 各类正则 ─────────────────────────────────────────────────────── */

// 中括号里带媒体/站点/体积信息的段落（"【蓝光原盘BDMV 78.68 GB 】"、"【DIY简繁双语字幕】"…）
const BRACKET_MEDIA_RE =
  /[\[【][^\]】]*(?:字幕|音轨|国语|国英|粤语|双语|简繁|中字|中英|特效|帧|高码|版本|杜比|HDR|原盘|BDMV|ISO|BDISO|DIY|全\s*[\d一二三四五六七八九十]+\s*[集期话季]|更至|更新|完结|集|4ksj|cmct|rarbg|dreamhd|parkhd|chd|frds|www\.|\.com|\.cn|\.net|\d+(?:\.\d+)?\s*[GGT M]B?)[^\]】]*[\]】]/gi;

// 技术标记（标题在此处结束）
const TECH_TOKEN_RE =
  /(?:^|[\s._\-\[\]【】()]|(?<=[\u4e00-\u9fff]))(?:2160p|1080[pi]|720p|480p|4K|UHD|ULTRAHD|Blu-?Ray|BDMV|BDISO|BDRip|WEB-?DL|WEBRip|HDTV|REMUX|HEVC|AVC|x264|x265|H\.?26[45]|Atmos|TrueHD|DTS(?:-HD)?|DDP?[\d.]*|DoVi|DV|HDR\d*\+?|120fps|60fps|Repack|Proper|Complete)(?![A-Za-z0-9])/i;

// 论坛编号前缀（"2200."、"0356."）
const LEADING_INDEX_RE = /^\s*\d{3,6}[\s._\-]+(?=[A-Za-z\u4e00-\u9fff\[【(])/;

const SEASON_MARK_RE = /\bS\d{1,2}(?:E\d{1,3})?\b|第\s*[一二三四五六七八九十\d]{1,3}\s*季/i;
const EP_SINGLE_RE =
  /(?:(?<![A-Za-z0-9])|(?<=[\u4e00-\u9fff]))(?:S\d{1,2}E\d{1,3}(?!\s*[-~])|EP?\s*\d{1,3})(?![A-Za-z0-9])|第\s*\d{1,4}\s*[集话期]/i;
const EP_RANGE_RE = /第\s*\d{1,4}\s*[-~至]\s*\d{1,4}\s*[集话期]|S\d{1,2}E\d{1,3}\s*[-~]\s*E?\d{1,3}/i;
const FULL_PACK_RE =
  /全\s*[一二三四五六七八九十\d]{1,4}\s*[集话期季]|完结|合集|更至\s*\d+|更新至\s*\d+|(?<![A-Za-z0-9])Complete(?![A-Za-z0-9])|(?<![A-Za-z0-9])S\d{1,2}\s*[-~]\s*S?\d{1,2}(?![A-Za-z0-9])/i;

const RAW_DISC_RE = /(?<![A-Za-z0-9])(?:BDMV|ISO|BDISO|DVDiso)(?![A-Za-z0-9])|蓝光原盘|原盘\s*(?:BDMV|DIY|ISO)|[\[【]原盘/i;
const REMUX_RE = /(?<![A-Za-z0-9])REMUX(?![A-Za-z0-9])/i;
const BLURAY_RE = /Blu-?Ray|蓝光|BDMV|BDISO|BDJ/i;
const WEBDL_RE = /WEB-?DL/i;
const WEBRIP_RE = /WEB-?Rip/i;
const HDTV_RE = /HDTV/i;

const DV_RE = /杜比视界|Dolby\s*Vision|(?<![A-Za-z])(?:DoVi|DV)(?![A-Za-z])/i;
const HDR10P_RE = /HDR10\+/i;
const HDR_RE = /(?<![A-Za-z0-9])HDR(?:10)?(?![A-Za-z0-9])/i;

const ATMOS_RE = /Atmos|全景声/i;
const TRUEHD_RE = /TrueHD/i;
const DTSHD_RE = /DTS-?HD/i;
const DTS_RE = /(?<![A-Za-z0-9])DTS(?![A-Za-z0-9\-])/i;
const DDP_RE = /DDP|E-?AC-?3/i;
const AC3_RE = /(?<![A-Za-z0-9])AC-?3(?![A-Za-z0-9])/i;
const AAC_RE = /(?<![A-Za-z0-9])AAC(?![A-Za-z0-9])/i;

const ZH_SUB_RE =
  /中文字幕|中字|简繁|简体中文|简体|繁体|中英双字|简繁英|繁英字幕|简英字幕|中英字幕|双语字幕|特效字幕|官中/;
const EN_SUB_RE = /英文字幕|ENSUBBED|ENG\s*SUB/i;

const SIZE_RE = /(\d+(?:\.\d+)?)\s*(TB|GB|MB)(?![A-Za-z])/i;

// 中文名里不属于片名的噪词（比较中文片名前先清掉）
const CJK_NOISE_RE =
  /国语配音|国语音轨|国语|粤语|国英|双语|中英|中文字幕|中字|字幕|特效|简繁英|简繁|简体|繁体|高码版|导演剪辑版|加长版|未删减版|重制版|蓝光|原盘|版本|全集|正片/g;
const CJK_TITLE_RE = /[\u4e00-\u9fff]/;

/* ── 小工具 ─────────────────────────────────────────────────────── */

function cnNum(s) {
  const map = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const str = String(s || "");
  if (/^\d+$/.test(str)) return Number(str);
  if (map[str] != null) return map[str];
  // 十一 / 十二 / 二十 …
  const m = str.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) return (m[1] ? map[m[1]] : 1) * 10 + (m[2] ? map[m[2]] : 0);
  return NaN;
}

/** magnet → 40 位 hex info_hash（支持 base32 形式），解析失败返回 "" */
export function infoHashOf(magnet) {
  const s = String(magnet || "");
  const hex = s.match(/xt=urn:btih:([a-fA-F0-9]{40})\b/);
  if (hex) return hex[1].toLowerCase();
  const b32 = s.match(/xt=urn:btih:([a-zA-Z2-7]{32})\b/);
  if (!b32) return "";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of b32[1].toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) return "";
    bits += idx.toString(2).padStart(5, "0");
  }
  let out = "";
  for (let i = 0; i + 4 <= 160; i += 4) out += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return out;
}

/** 从资源名里抽候选标题（多种切法，提高召回，降低误配靠年份/季数把门） */
export function extractCandidateTitles(item) {
  const out = [];
  const push = (t) => {
    const s = String(t || "").replace(/\s+/g, " ").trim();
    if (s && s.length <= 90 && !out.includes(s)) out.push(s);
  };
  for (const field of [item?.title, item?.name]) {
    const base = String(field || "").replace(/\.torrent$/i, "").trim();
    if (!base) continue;
    const stripped = base.replace(LEADING_INDEX_RE, "");
    const variants = stripped !== base ? [stripped, base] : [base];
    // 以中括号开头的资源名（"[老友记.第七季.全24集]Friends.S07…"）先"拆括号"：把括号里的内容摊平，
    // 否则中文片名会被整段删掉 → 标题对不上。
    const leadBracket = stripped.match(/^[\[【]([^\]】]+)[\]】]/);
    if (leadBracket) variants.push(`${leadBracket[1]} ${stripped.slice(leadBracket[0].length)}`);
    for (const variant of variants) {
      let t = variant.replace(BRACKET_MEDIA_RE, " ").replace(/[\[【][^\]】]*[\]】]/g, " ");
      const techIdx = t.search(TECH_TOKEN_RE);
      if (techIdx > 0) t = t.slice(0, techIdx);
      t = t
        .replace(/[._\-\s]+(?:19|20)\d{2}[\s._\-]*$/, " ")
        .replace(
          /(?:全\s*[一二三四五六七八九十\d]+\s*[集季]|第\s*[一二三四五六七八九十\d]+\s*[季集]|更新至\s*\d+\s*[集期]|更至\s*\d+\s*[集期])/g,
          " "
        )
        .replace(/(?<=[\u4e00-\u9fff])(?:4k|2160p|1080[pi]|720p|uhd)(?![A-Za-z0-9])/gi, " ")
        .replace(/[._\-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!t) continue;
      push(t);
      // 中文部分（"沙丘2 Dune Part Two" → "沙丘2"）
      const mixed = t.match(/^(.*?[\u4e00-\u9fff\d])\s+[A-Za-z][A-Za-z0-9 :'&\-]*$/);
      if (mixed) push(mixed[1]);
      // 片名开头的连续中文段（"流浪地球2 国语中字 …" → "流浪地球2"）
      if (CJK_RE.test(t)) {
        const lead = t.match(/^[\u4e00-\u9fff\d：:·\- ]*[\u4e00-\u9fff\d]/);
        if (lead) {
          push(lead[0].trim());
          const cleaned = lead[0].replace(CJK_NOISE_RE, " ").replace(/[\s：:·\-]+$/, "").trim();
          if (cleaned) push(cleaned);
        }
      }
    }
  }
  return out;
}

/** 规范化 token（用于数字片名 "1917"/"2046" 这种切法） */
function extractTitleTokens(item) {
  const base = String(item?.name || item?.title || "").replace(/\.torrent$/i, "").trim();
  const stripped = base.replace(LEADING_INDEX_RE, "");
  let t = stripped.replace(BRACKET_MEDIA_RE, " ").replace(/[\[【][^\]】]*[\]】]/g, " ");
  const techIdx = t.search(TECH_TOKEN_RE);
  if (techIdx > 0) t = t.slice(0, techIdx);
  t = t.replace(/[._\-]+/g, " ");
  return t
    .split(/\s+/)
    .map((x) => normalizeMatchText(x))
    .filter(Boolean)
    .slice(0, 4);
}

/** 年份：优先网关字段；否则取"技术标记之前最后一个 19xx/20xx"（避免把片名里的 1917/2049 当年份） */
export function extractReleaseYear(item) {
  const y = Number(item?.year);
  if (y >= 1900 && y <= 2100) return y;
  const base = String(item?.name || item?.title || "")
    .replace(/\.torrent$/i, "")
    .replace(LEADING_INDEX_RE, "")
    .replace(BRACKET_MEDIA_RE, " ")
    .replace(/[\[【][^\]】]*[\]】]/g, " ");
  // 取"后面紧跟着技术标记"的最后一个年份；片名里的 1917/2049/2001 后面接的是片名文字，不会被选中
  const re = /(?<!\d)((?:19|20)\d{2})(?!\d)/g;
  let best = null;
  let any = null;
  let m;
  while ((m = re.exec(base))) {
    any = m[1];
    const tail = base.slice(m.index + m[0].length).replace(/^[\s._\-\]\)】]+/, "");
    if (TECH_TOKEN_RE.test(tail.slice(0, 14))) best = m[1];
  }
  const out = Number(best || any);
  return out >= 1900 && out <= 2100 ? out : null;
}

/** 季数集合（S01 / 第一季 / 全4季 → 展开） */
export function extractSeasons(text) {
  const t = String(text || "").normalize("NFKC");
  const set = new Set();
  for (const m of t.matchAll(/(?:^|[\s._\-\[\]【】()]|(?<=[\u4e00-\u9fff]))S(\d{1,2})(?:E\d{1,3}|(?![A-Za-z0-9]))/gi)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 50) set.add(n);
  }
  for (const m of t.matchAll(/第\s*([一二三四五六七八九十\d]{1,3})\s*季/g)) {
    const n = cnNum(m[1]);
    if (n >= 1 && n <= 50) set.add(n);
  }
  for (const m of t.matchAll(/全\s*([一二三四五六七八九十\d]{1,2})\s*季/g)) {
    const n = cnNum(m[1]);
    for (let i = 1; i <= Math.min(n || 0, 20); i++) set.add(i);
  }
  return [...set].sort((a, b) => a - b);
}

/** 解析一条网关结果 → 结构化候选（所有字段均来自名字/网关字段本身） */
export function parseRelease(item) {
  const name = String(item?.name || "");
  const text = `${name} ${String(item?.title || "")}`;

  let res = Number(item?.resolution) || 0;
  if (!res) {
    if (/(?:(?<![A-Za-z0-9])|(?<=[\u4e00-\u9fff]))(?:2160p|4k|uhd)(?![A-Za-z0-9])/i.test(name)) res = 2160;
    else if (/(?<![A-Za-z0-9])1080[pi](?![A-Za-z0-9])/i.test(name)) res = 1080;
    else if (/(?<![A-Za-z0-9])720p(?![A-Za-z0-9])/i.test(name)) res = 720;
    else if (/(?<![A-Za-z0-9])480p(?![A-Za-z0-9])/i.test(name)) res = 480;
  }

  const rawDisc = RAW_DISC_RE.test(name);
  let source = "other";
  if (REMUX_RE.test(name)) source = "remux";
  else if (BLURAY_RE.test(name) || rawDisc) source = "bluray";
  else if (WEBDL_RE.test(name)) source = "webdl";
  else if (WEBRIP_RE.test(name)) source = "webrip";
  else if (HDTV_RE.test(name)) source = "hdtv";

  const hdr = DV_RE.test(name) ? "dv" : HDR10P_RE.test(name) ? "hdr10plus" : HDR_RE.test(name) ? "hdr" : null;

  const audio = {
    atmos: ATMOS_RE.test(name),
    truehd: TRUEHD_RE.test(name),
    dtshd: DTSHD_RE.test(name),
    dts: !DTSHD_RE.test(name) && DTS_RE.test(name),
    ddp: DDP_RE.test(name),
    ac3: AC3_RE.test(name),
    aac: AAC_RE.test(name),
  };

  const subs = ZH_SUB_RE.test(name) ? "zh" : EN_SUB_RE.test(name) ? "en" : null;

  let sizeBytes = Number(item?.size) || 0;
  if (!sizeBytes) {
    const m = name.match(SIZE_RE);
    if (m) {
      const v = parseFloat(m[1]);
      const u = m[2].toUpperCase();
      sizeBytes = Math.round(v * (u === "TB" ? 1024 ** 4 : u === "GB" ? 1024 ** 3 : 1024 ** 2));
    }
  }

  const seasons = extractSeasons(text);
  const fullPack = FULL_PACK_RE.test(text);
  const epRange = EP_RANGE_RE.test(text);
  const singleEpisode = !fullPack && !epRange && EP_SINGLE_RE.test(text);
  const partialPack = epRange && !fullPack;
  const seriesShape = seasons.length > 0 || fullPack || epRange || /第\s*\d{1,4}\s*[集话期]|更至|更新至/i.test(text);

  const totalEpMatch = name.match(/全\s*([一二三四五六七八九十\d]{1,4})\s*集/);
  const episodes = totalEpMatch ? cnNum(totalEpMatch[1]) || null : null;

  const magnet = typeof item?.magnet === "string" && /^magnet:\?/i.test(item.magnet) ? item.magnet : "";
  const titles = extractCandidateTitles(item);
  // 候选的中文片名（去掉"国语配音/中文字幕/高码版"这类非片名噪词），用于"中文名对不上就不是同一部"的冲突闸门
  const cjkTitles = [];
  for (const t of titles) {
    if (!CJK_RE.test(t)) continue;
    const cleaned = normalizeMatchText(t.replace(CJK_NOISE_RE, " "));
    if (cleaned && cleaned.length <= 24 && !cjkTitles.includes(cleaned)) cjkTitles.push(cleaned);
  }

  return {
    name,
    title: String(item?.title || ""),
    res,
    source,
    hdr,
    audio,
    subs,
    rawDisc,
    sizeBytes,
    year: extractReleaseYear(item),
    seasons,
    episodes,
    fullPack,
    partialPack,
    singleEpisode,
    seriesShape,
    magnet,
    ref: typeof item?.ref === "string" ? item.ref : "",
    infoHash: infoHashOf(magnet),
    titles,
    cjkTitles,
    normTitles: titles.map(normalizeMatchText).filter(Boolean),
    normTokens: extractTitleTokens(item),
  };
}

/* ── 匹配闸门 ─────────────────────────────────────────────────────── */

/**
 * 两个规范化片名是否"可视为同一部"：完全相同，或前缀包含且
 *   - 长度比 ≥ 0.75，或
 *   - 长度比 ≥ 0.5 且短串 ≥ 4 个字符（索引站省略副标题：利刃出鞘2 ↔ 利刃出鞘2：抽丝剥茧）。
 * 短串 < 4 的前缀不算（"沙丘"↔"沙丘2"、"繁花"↔"一路繁花2"、"老友记"↔"快乐老友记"）。
 */
function titlesCompatible(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length < 2 || !longer.startsWith(shorter)) return false;
  const ratio = shorter.length / longer.length;
  if (ratio >= 0.75) return true;
  return ratio >= 0.5 && shorter.length >= 4;
}

/**
 * @param {{mediaType:"movie"|"tv", titles:string[], year?:number, season?:number}} target
 * @param cand parseRelease() 结果
 * @returns {{ok:true, tier:number, titleHit:number, yearState:string, seasonMatched:boolean} | {ok:false, reason:string, otherSeason?:boolean}}
 */
export function matchCandidate(target, cand) {
  const ts = (target?.titles || []).map(normalizeMatchText).filter(Boolean);
  const cs = cand.normTitles || [];
  if (!ts.length || !cs.length) return { ok: false, reason: "title" };

  let titleHit = 0;
  for (const c of cs) {
    if (ts.includes(c)) { titleHit = 3; break; }
  }
  if (!titleHit) {
    for (const c of cs) {
      for (const t of ts) {
        if (c.length >= 2 && titlesCompatible(c, t)) titleHit = Math.max(titleHit, 2);
        // 数字片名（1917 / 2046）在开头 token 里命中
        if (/^\d{3,4}$/.test(t) && (cand.normTokens || []).slice(0, 3).includes(t)) {
          titleHit = 3;
        }
      }
    }
  }
  if (!titleHit) return { ok: false, reason: "title" };

  // 中文片名冲突闸门：双方都有中文名但对不上 → 不是同一部（拦住"快乐老友记 Friends.S02"这类错标）
  const tCjk = ts.filter((t) => CJK_TITLE_RE.test(t));
  const cCjk = cand.cjkTitles || [];
  if (tCjk.length && cCjk.length) {
    const cjkOk = cCjk.some((c) => tCjk.some((t) => titlesCompatible(c, t)));
    if (!cjkOk) return { ok: false, reason: "cjk-mismatch" };
  }

  // 年份闸门
  let yearState = "unknown";
  const ty = Number(target?.year) || 0;
  const cy = Number(cand.year) || 0;
  if (ty && cy) {
    if (target.mediaType === "tv") {
      // 剧集：候选里的年份通常是"这一季的播出年"，只会 >= 首播年 → 允许晚于首播年，早于首播年才淘汰
      if (cy < ty - 1) return { ok: false, reason: "year" };
      yearState = cy === ty ? "exact" : "later";
    } else {
      const diff = Math.abs(ty - cy);
      if (diff > 1) return { ok: false, reason: "year" };
      yearState = diff === 0 ? "exact" : "near";
    }
  }
  // 弱标题匹配（前缀/简称）必须靠年份坐实
  if (titleHit < 3 && (yearState === "unknown" || yearState === "later")) return { ok: false, reason: "weak-title" };

  if (target.mediaType === "tv") {
    if (cand.singleEpisode) return { ok: false, reason: "single-episode" };
    if (!cand.seriesShape) return { ok: false, reason: "not-series" };
    const want = Number(target.season) || 0;
    if (want && cand.seasons.length && !cand.seasons.includes(want)) {
      return { ok: false, reason: "season", otherSeason: true };
    }
    return {
      ok: true,
      tier: titleHit === 3 ? (yearState === "exact" ? 5 : 4) : 3,
      titleHit,
      yearState,
      seasonMatched: !!(want && cand.seasons.includes(want)),
    };
  }

  // 电影：带季/集合形态的整季包不算电影资源
  if (cand.seriesShape || cand.seasons.length) return { ok: false, reason: "series-name" };
  return {
    ok: true,
    tier: titleHit === 3 ? (yearState === "exact" ? 5 : 4) : 3,
    titleHit,
    yearState,
    seasonMatched: false,
  };
}

/** 画质/版本/音频/字幕综合分（0–~110），与匹配档位分开算 */
export function qualityScore(c) {
  let q = 0;
  q += c.res >= 2160 ? 40 : c.res >= 1080 ? 24 : c.res >= 720 ? 12 : 4;
  q += { remux: 24, bluray: 18, webdl: 14, webrip: 8, hdtv: 4, other: 2 }[c.source] ?? 2;
  q += c.hdr === "dv" ? 12 : c.hdr === "hdr10plus" ? 10 : c.hdr === "hdr" ? 8 : 0;
  q += (c.audio.atmos ? 10 : 0) + (c.audio.truehd ? 6 : 0) + (c.audio.dtshd ? 4 : 0) + (c.audio.dts ? 2 : 0);
  q += c.subs === "zh" ? 12 : c.subs === "en" ? -6 : 0;
  if (c.rawDisc) q -= 10;
  // 剧集：整季包优先于"第01-04集"这种分段包
  if (c.fullPack) q += 6;
  else if (c.partialPack) q -= 6;
  if (c.sizeBytes) {
    const gb = c.sizeBytes / 1024 ** 3;
    if (c.res >= 2160) {
      if (gb >= 8 && gb <= 80) q += 3;
      else if (gb > 150) q -= 3;
    } else if (gb >= 2 && gb <= 25) q += 2;
  }
  return q;
}

/** 输出给前端的精简结构（不含网关 ref，磁力由调用方补齐） */
export function shapeItem(c) {
  return {
    id: c.infoHash || normalizeMatchText(c.name).slice(0, 40),
    name: c.name,
    res: c.res,
    source: c.source,
    hdr: c.hdr,
    audio: c.audio,
    subs: c.subs,
    rawDisc: c.rawDisc,
    sizeBytes: c.sizeBytes,
    year: c.year,
    seasons: c.seasons,
    episodes: c.episodes,
    magnet: c.magnet || "",
  };
}

/**
 * 排序：匹配档位（tier*100）主导，其次画质分、体积，最后按名字稳定排序。
 * 同一 info_hash 只保留分最高的一条。
 */
export function rankCandidates(target, items, { limit = 30, otherSeasonLimit = 12 } = {}) {
  const accepted = [];
  const otherSeasonCands = [];
  const stats = { raw: Array.isArray(items) ? items.length : 0, matched: 0, otherSeason: 0, rejected: {} };

  for (const raw of Array.isArray(items) ? items : []) {
    if (!raw || typeof raw !== "object") continue;
    const cand = parseRelease(raw);
    const m = matchCandidate(target, cand);
    if (!m.ok) {
      stats.rejected[m.reason] = (stats.rejected[m.reason] || 0) + 1;
      if (m.otherSeason) otherSeasonCands.push(cand);
      continue;
    }
    const quality = qualityScore(cand);
    accepted.push({ cand, tier: m.tier, quality, score: m.tier * 100 + quality });
  }

  accepted.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.cand.sizeBytes) - Number(a.cand.sizeBytes) ||
      a.cand.name.localeCompare(b.cand.name)
  );
  const seen = new Set();
  const unique = [];
  for (const row of accepted) {
    const key = row.cand.infoHash || `n:${normalizeMatchText(row.cand.name)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }

  otherSeasonCands.sort((a, b) => qualityScore(b) - qualityScore(a) || a.name.localeCompare(b.name));
  const seenOther = new Set();
  const otherItems = [];
  for (const c of otherSeasonCands) {
    const key = c.infoHash || `n:${normalizeMatchText(c.name)}`;
    if (seenOther.has(key) || seen.has(key)) continue;
    seenOther.add(key);
    otherItems.push(shapeItem(c));
    if (otherItems.length >= otherSeasonLimit) break;
  }

  stats.matched = unique.length;
  stats.otherSeason = otherItems.length;

  return {
    items: unique.slice(0, limit).map((r) => shapeItem(r.cand)),
    otherSeason: otherItems,
    stats,
  };
}

/* ── 查询词生成 ───────────────────────────────────────────────────── */

export function cleanQuery(q) {
  return String(q || "")
    .replace(/[《》「」『』【】"“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 主查询词（最多 2 个：中文名 + 原名）——首轮并行发出，绝大多数作品这俩就够了 */
export function buildQueryVariants(target) {
  const out = [];
  const push = (q) => {
    const s = cleanQuery(q);
    if (s.length >= 2 && s.length <= 60 && !out.includes(s)) out.push(s);
  };
  const titles = (target?.titles || []).map((t) => String(t || "").trim()).filter(Boolean);
  const primary = String(target?.title || "").trim();
  push(primary);
  push(String(target?.originalTitle || "").trim());
  if (out.length === 0) push(titles[0]);
  if (out.length === 0) push(titles.find((t) => CJK_RE.test(t)));
  return out.slice(0, 2);
}

/** 别名查询（首轮命中不足时才补：区名/台名别名，中英文各取一个） */
export function alternateQueries(target, used = []) {
  const out = [];
  const push = (q) => {
    const s = cleanQuery(q);
    if (s.length >= 2 && s.length <= 60 && !used.includes(s) && !out.includes(s)) out.push(s);
  };
  const titles = (target?.titles || []).map((t) => String(t || "").trim()).filter(Boolean);
  const primary = String(target?.title || "").trim();
  const original = String(target?.originalTitle || "").trim();
  push(titles.find((t) => CJK_RE.test(t) && t !== primary));
  push(titles.find((t) => !CJK_RE.test(t) && t !== original && t !== primary));
  return out.slice(0, 2);
}

/** 补查询（首轮 0 命中时才发）：冒号前半 / 去空格的紧凑写法 / 剧集"第N季"，中英文名各覆盖 */
export function fallbackQueries(target, firstRound) {
  const out = [];
  const push = (q) => {
    const s = cleanQuery(q);
    if (s.length >= 2 && s.length <= 60 && !firstRound?.includes(s) && !out.includes(s)) out.push(s);
  };
  const primary = String(target?.title || target?.titles?.[0] || "").trim();
  const original = String(target?.originalTitle || "").trim();
  for (const base of [primary, original]) {
    if (!base) continue;
    const colon = base.split(/[：:]| - /)[0];
    if (colon && colon !== base) push(colon);
    // "沙丘 2" → "沙丘2"：网关按空格分词，中文+数字带空格会丢主片源（Cue 同款处理）
    const compact = base.replace(/([\u4e00-\u9fff])\s+([\d]+)/g, "$1$2");
    if (compact !== base) push(compact);
    const noSpace = base.replace(/\s+/g, "");
    if (noSpace !== base && noSpace.length >= 2) push(noSpace);
  }
  const seasonNum = Number(target?.season) || 0;
  if (target?.mediaType === "tv" && primary) {
    const zhNums = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
    if (seasonNum >= 1 && seasonNum <= 10) push(`${primary} 第${zhNums[seasonNum]}季`);
    else if (seasonNum > 10) push(`${primary} 第${seasonNum}季`);
  }
  return out.slice(0, 4);
}
