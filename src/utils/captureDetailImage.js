import domtoimage from "dom-to-image-more";
import { drawQrToCanvas } from "./qrCode";

/** Simple branded PNG placeholder (canvas-generated, no SVG-in-SVG recursion). */
function placeholderImage(alt = "") {
  const c = document.createElement("canvas");
  c.width = 480;
  c.height = 480;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#05050a";
  ctx.fillRect(0, 0, 480, 480);
  const grad = ctx.createLinearGradient(0, 0, 480, 480);
  grad.addColorStop(0, "#ff00ff");
  grad.addColorStop(1, "#00ffff");
  ctx.strokeStyle = grad;
  ctx.lineWidth = 8;
  ctx.strokeRect(16, 16, 448, 448);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 26px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(String(alt || "KIM'S VIDEO").slice(0, 24), 240, 250);
  return c.toDataURL("image/png");
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);
}

const PROXY_BASE = "https://api.bloodyrex.xyz/poster-proxy?url=";

async function fetchAsDataUrl(url, timeout = 6000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit", signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 把 <img> 变成 data URL。
 * 直连失败（大多数音乐来源 CDN 如 pitchfork / thequietus / bandcamp 不发 CORS 头，
 * 或在国内网络直接不可达）→ 退到自家 poster-proxy（Worker 侧取图 + 允许跨域），
 * 两者都失败才用品牌占位图。这是「音乐卡片生成图片时封面丢失」的修复点。
 */
async function inlineImage(img) {
  const src = img.getAttribute("src") || "";
  if (!src || src.startsWith("data:")) return;
  let dataUrl = "";
  if (!/^https?:/i.test(src)) {
    // 站内相对路径（如 /og-image.png）
    try { dataUrl = await fetchAsDataUrl(src); } catch { /* fall through */ }
  } else if (src.includes("/poster-proxy?")) {
    // 已走代理的图（TMDB 等）：直接取即可
    try { dataUrl = await fetchAsDataUrl(src); } catch { /* fall through */ }
  } else {
    try { dataUrl = await fetchAsDataUrl(src); } catch { /* try proxy next */ }
    if (!dataUrl) {
      try { dataUrl = await fetchAsDataUrl(PROXY_BASE + encodeURIComponent(src)); } catch { /* placeholder */ }
    }
  }
  img.setAttribute("src", dataUrl || placeholderImage(img.getAttribute("alt") || ""));
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function blobToFile(blob, filename) {
  return new File([blob], filename, { type: "image/png" });
}

export function safeImageFilename(title = "") {
  const slug = String(title || "card")
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `kims-video-card-${slug || "card"}.png`;
}

/**
 * 文本徽章（演员名/导演/类型标签等）在手机端截图时文字溢出黑框：
 * dom-to-image 会把每个元素的 computed width/height 固定成 px 写进 SVG，
 * 而 SVG 光栅化时的字体度量和测量时不一致（字体回退/emoji 更宽），
 * 固定宽度的盒子就装不下重排后的文字。
 *
 * 对策：
 *  1) filterStyles 里对「纯文本的 inline 徽章」不再写死 width/height，让它按
 *     实际文字宽度自适应；
 *  2) 克隆前把 leading-none（line-height:1）的多行文本抬高到 1.35，避免折行重叠。
 */
function relaxTextBadges(originalRoot, cloneRoot) {
  const origEls = [originalRoot, ...originalRoot.querySelectorAll("*")];
  const cloneEls = [cloneRoot, ...cloneRoot.querySelectorAll("*")];
  const isBadgeLike = (orig, clone) => {
    if (!clone || clone.tagName !== "SPAN") return false;
    if (clone.querySelector("img")) return false;
    const txt = (clone.textContent || "").trim();
    if (!txt) return false;
    return true;
  };
  for (let i = 0; i < origEls.length && i < cloneEls.length; i++) {
    const orig = origEls[i];
    const clone = cloneEls[i];
    if (!isBadgeLike(orig, clone)) continue;
    try {
      const cs = window.getComputedStyle(orig);
      const lh = parseFloat(cs.lineHeight);
      const fs = parseFloat(cs.fontSize);
      if (Number.isFinite(fs) && (!Number.isFinite(lh) || lh < fs * 1.25)) {
        clone.style.lineHeight = "1.35";
      }
      // 「有色块/边框的徽章」（演员名、导演、类型标签等）不允许折行：
      // 手机端渲染字体会比测量时略宽，一旦允许 normal 换行，长名字就会在徽章里
      // 折成两行并被行盒裁掉（Rex 2026-12-25 剧集《哈利·波特》复现）。
      // 徽章整体作为一个 flex 项，放不下就整块换到下一行；flexShrink:0 防止被压扁
      // 后文字溢出黑框。纯文本 span（来源标题等）仍允许正常换行。
      const bg = cs.backgroundColor || "";
      const hasBg = bg && bg !== "transparent" && !/rgba\(0, 0, 0, 0\)/.test(bg);
      const bw = Math.max(
        parseFloat(cs.borderTopWidth) || 0, parseFloat(cs.borderRightWidth) || 0,
        parseFloat(cs.borderBottomWidth) || 0, parseFloat(cs.borderLeftWidth) || 0,
      );
      const isChip = hasBg || bw > 0.5;
      if (isChip) {
        clone.style.whiteSpace = "nowrap";
        clone.style.overflowWrap = "normal";
        clone.style.flexShrink = "0";
      } else {
        clone.style.whiteSpace = "normal";
        clone.style.overflowWrap = "anywhere";
      }
      clone.style.maxWidth = "100%";
    } catch { /* ignore */ }
  }
}

function filterStyleForBadges(el, prop) {
  if (prop !== "width" && prop !== "height") return true;
  if (!el || el.tagName !== "SPAN") return true;
  if (el.querySelector && el.querySelector("img")) return true;
  const txt = (el.textContent || "").trim();
  if (!txt) return true;
  return false; // 文本徽章不写死尺寸，交给渲染端按实际字体重新排版
}

/* ───────────── 统一「电脑端布局」 ─────────────
 * 截图克隆体长在真实文档里，媒体查询按视口（手机 390px）判断：
 * md:flex-row / md:w-48 不生效、max-sm:* 反而生效 → 海报变成整宽大图、文字被挤小。
 * 对策（只作用于克隆体，不动页面）：
 *   1) 去掉克隆体上的 max-sm:/max-md: 等「小屏专用」变体类；
 *   2) 把 min-width ≤ 768px 的媒体查询规则按文档顺序内联到命中的克隆节点上
 *      （等价于在桌面断点下的计算样式，且内联优先级高于原有 base 类）。
 */
const DESKTOP_MAX_BREAKPOINT_PX = 768;

function stripSmallScreenVariantClasses(root) {
  const els = [root, ...root.querySelectorAll("*")];
  for (const el of els) {
    const cls = el.getAttribute && el.getAttribute("class");
    if (!cls || cls.indexOf("max-") < 0) continue;
    const kept = cls.split(/\s+/).filter((c) => c && !/^max-(sm|md|lg|xl|2xl):/.test(c)).join(" ");
    el.setAttribute("class", kept);
  }
}

function collectDesktopRules() {
  const rules = [];
  const isMediaRule = (rule) => rule && (rule.type === 4 || (typeof rule.conditionText === "string" && rule.media));
  const takeStyleRules = (list) => {
    for (const r of list || []) {
      if (r && r.selectorText && r.style) rules.push(r);
      else if (r && r.cssRules && !r.selectorText) takeStyleRules(r.cssRules); // 嵌套 @layer/@supports
    }
  };
  const walk = (list) => {
    for (const rule of list || []) {
      if (!rule) continue;
      if (isMediaRule(rule)) {
        const cond = String(rule.conditionText || rule.media?.mediaText || "").trim();
        const m = cond.match(/^\(\s*min-width\s*:\s*([\d.]+)(rem|px)\s*\)$/i);
        if (!m) continue; // max-width / "not all and (...)" 等小屏规则一律不应用
        const px = m[2].toLowerCase() === "rem" ? parseFloat(m[1]) * 16 : parseFloat(m[1]);
        if (px <= DESKTOP_MAX_BREAKPOINT_PX) takeStyleRules(rule.cssRules);
        continue;
      }
      if (rule.cssRules && !rule.selectorText) walk(rule.cssRules); // @layer 等分组规则
    }
  };
  for (const sheet of Array.from(document.styleSheets || [])) {
    let list;
    try { list = sheet.cssRules; } catch { continue; } // 跨域样式表跳过
    if (list) walk(list);
  }
  return rules;
}

// 选择器里所有 class 片段的快速预筛：命中的规则才做 matches()。
// Tailwind 的每个 sm:/md: 工具类就是一个 class 选择器，克隆体里没有这个 class 时
// 该规则不可能命中 —— 用集合判断替代「每条规则 × 每个元素」的全量 matches()。
// 收藏列表这种上千元素的截图，这一步能从秒级降到百毫秒级（Rex 2026-12-29 卡片图片失败排查）。
function selectorClasses(sel) {
  const out = [];
  const re = /\.((?:\\.|[A-Za-z0-9_-])+)/g;
  let m;
  while ((m = re.exec(sel))) {
    out.push(m[1].replace(/\\(.)/g, "$1"));
  }
  return out;
}

function applyDesktopRules(root, rules) {
  const els = [root, ...root.querySelectorAll("*")];
  const classSet = new Set();
  for (const el of els) {
    const cls = el.getAttribute && el.getAttribute("class");
    if (!cls) continue;
    for (const c of cls.split(/\s+/)) if (c) classSet.add(c);
  }
  for (const rule of rules) {
    const sel = rule.selectorText;
    if (!sel || /:(hover|focus|focus-visible|focus-within|active|visited|disabled)\b/.test(sel)) continue;
    const classes = selectorClasses(sel);
    if (classes.length && !classes.some((c) => classSet.has(c))) continue; // 克隆体里没有用到这个类
    let matched;
    try { matched = els.filter((el) => el.matches && el.matches(sel)); } catch { continue; }
    if (!matched.length) continue;
    for (const el of matched) {
      for (let i = 0; i < rule.style.length; i++) {
        const prop = rule.style[i];
        try { el.style.setProperty(prop, rule.style.getPropertyValue(prop), rule.style.getPropertyPriority(prop)); } catch { /* ignore */ }
      }
    }
  }
}

/** 文本盒子只允许「更高」不允许被固定高度裁掉：height:auto + min-height:原高度。 */
function relaxTextBlocks(clone) {
  const els = [clone, ...clone.querySelectorAll("*")];
  for (const el of els) {
    if (!el.tagName) continue;
    const tag = el.tagName.toUpperCase();
    if (["IMG", "SVG", "PATH", "INPUT", "TEXTAREA", "BR", "HR"].includes(tag)) continue;
    const hasOwnText = Array.from(el.childNodes || []).some((n) => n.nodeType === 3 && (n.textContent || "").trim());
    if (!hasOwnText) continue;
    try {
      const cs = window.getComputedStyle(el);
      const h = parseFloat(cs.height);
      const fs = parseFloat(cs.fontSize);
      const lh = parseFloat(cs.lineHeight);
      if (Number.isFinite(h) && h > 0) {
        el.style.height = "auto";
        el.style.minHeight = `${Math.ceil(h)}px`;
      }
      if (cs.overflow === "hidden" || cs.overflowY === "hidden") el.style.overflow = "visible";
      if (Number.isFinite(fs) && (!Number.isFinite(lh) || lh < fs * 1.25)) el.style.lineHeight = "1.35";
      // 兜底：徽章比所在列还宽（极端长名字）→ 才允许折行，且按字符断行 + 行高 1.35，
      // 配合上面的 height:auto/min-height 保证折出来的行都完整显示
      if (el.style.whiteSpace === "nowrap") {
        const parentW = el.parentElement ? el.parentElement.clientWidth : 0;
        if (parentW > 0 && el.scrollWidth > parentW - 4) {
          el.style.whiteSpace = "normal";
          el.style.overflowWrap = "anywhere";
          el.style.lineHeight = "1.35";
        }
      }
    } catch { /* ignore */ }
  }
}

/**
 * 在图片底部拼一条信息栏：左侧站名 + 标题/链接，右下角二维码。
 * 导出供 AI 推荐结果页海报（SaveContent，baseWidth=800）复用同款信息栏。
 * @param {HTMLCanvasElement} canvas 已画好的海报画布
 * @param {{url: string, title?: string, caption?: string, baseWidth?: number}} opts
 */
export function appendQrFooter(canvas, { url, title = "", caption = "", baseWidth = 760 } = {}) {
  const capturedHeight = canvas.height;
  const scale = canvas.width / baseWidth;
  const footerLogical = 104;
  const footerH = Math.round(footerLogical * scale);
  const out = document.createElement("canvas");
  out.width = canvas.width;
  out.height = capturedHeight + footerH;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#05050a";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0);

  // 顶部分隔线（像素风双线）
  ctx.fillStyle = "#ff00ff";
  ctx.fillRect(0, capturedHeight, out.width, Math.max(2, Math.round(4 * scale)));
  ctx.fillStyle = "#ffff00";
  ctx.fillRect(0, capturedHeight + Math.round(4 * scale), out.width, Math.max(1, Math.round(2 * scale)));

  const padX = Math.round(26 * scale);
  const qrSize = Math.round(84 * scale);
  const qrX = out.width - padX - qrSize;
  const qrY = capturedHeight + Math.round((footerH - qrSize) / 2);
  // 白色二维码底板（静区由 drawQrToCanvas 内部留白提供）
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(qrX - Math.round(4 * scale), qrY - Math.round(4 * scale), qrSize + Math.round(8 * scale), qrSize + Math.round(8 * scale));
  drawQrToCanvas(ctx, url, { x: qrX, y: qrY, size: qrSize, dark: "#000000", light: "#ffffff" });

  const textMaxWidth = qrX - padX - Math.round(18 * scale);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ff00ff";
  ctx.font = `900 ${Math.round(22 * scale)}px "Courier New", monospace`;
  ctx.fillText("KIM'S VIDEO", padX, capturedHeight + Math.round(38 * scale));

  ctx.fillStyle = "#ffffff";
  ctx.font = `bold ${Math.round(15 * scale)}px system-ui, -apple-system, "Microsoft YaHei", sans-serif`;
  const line2 = String(title || caption || "").trim();
  if (line2) {
    let t = line2;
    while (t.length > 4 && ctx.measureText(t).width > textMaxWidth) t = t.slice(0, -1);
    if (t !== line2) t = `${t.slice(0, -1)}…`;
    ctx.fillText(t, padX, capturedHeight + Math.round(64 * scale));
  }

  ctx.fillStyle = "#9a9a9a";
  ctx.font = `${Math.round(12 * scale)}px system-ui, -apple-system, "Microsoft YaHei", sans-serif`;
  let u = String(url || "").replace(/^https?:\/\//, "");
  while (u.length > 8 && ctx.measureText(u).width > textMaxWidth) u = u.slice(0, -1);
  ctx.fillText(u, padX, capturedHeight + Math.round(86 * scale));

  return out;
}

/**
 * Render a full card detail DOM node to a high-resolution PNG.
 * - External images are inlined first so dom-to-image-more does not fail on CORS;
 * - audio/video nodes are removed because they block SVG serialization;
 * - 文本徽章不写死尺寸（避免手机端字体度量差异导致文字溢出）；
 * - opts.qrText 提供时，在图片底部拼一条带二维码的信息栏（右下角扫码直达）。
 * @returns {Promise<{blob: Blob, dataUrl: string, qrText: string}>}
 */
export async function captureDetailPng(node, { width = 760, scale = 2, qrText = "", title = "", caption = "" } = {}) {
  if (!node) throw new Error("No detail element");
  const originals = Array.from(node.querySelectorAll("img"));
  // 关闭懒加载再等：详情里的封面可能是 loading="lazy"，刚打开就截图时会拿到空图
  originals.forEach((img) => { try { img.loading = "eager"; } catch { /* ignore */ } });
  await Promise.all(originals.map((img) => img.complete
    ? Promise.resolve()
    : new Promise((resolve) => {
        const timer = setTimeout(resolve, 4500);
        img.addEventListener("load", () => { clearTimeout(timer); resolve(); }, { once: true });
        img.addEventListener("error", () => { clearTimeout(timer); resolve(); }, { once: true });
      })));

  const clone = node.cloneNode(true);
  relaxTextBadges(node, clone);
  // 统一按电脑端布局渲染（手机视口下的 md: 断点不生效、max-sm: 生效）
  stripSmallScreenVariantClasses(clone);
  applyDesktopRules(clone, collectDesktopRules());
  clone.querySelectorAll("audio, video, iframe, script, object, embed").forEach((el) => el.remove());
  // 截图里不出现的交互装饰（大图/小图切换条、每张卡的 ✕ / 分类切换按钮）——
  // 组件上打 data-capture-hide 即可（必须在 relaxTextBadges 配对之后删，否则索引错位）。
  clone.querySelectorAll("[data-capture-hide]").forEach((el) => el.remove());
  clone.style.width = `${width}px`;
  clone.style.maxWidth = "none";
  clone.style.margin = "0";
  clone.style.position = "relative";
  clone.style.left = "auto";
  clone.style.top = "auto";
  clone.style.transform = "none";
  clone.querySelectorAll("[style*='position: sticky']").forEach((el) => { el.style.position = "static"; });

  const cloneImgs = Array.from(clone.querySelectorAll("img"));
  // 一张一张尝试：直连 → poster-proxy → 占位图（见 inlineImage）
  await Promise.all(cloneImgs.map((img) => inlineImage(img)));

  // Replace <img> with CSS background spans so dom-to-image never fetches or
  // re-encodes image resources (the source of first-render stalls).
  cloneImgs.forEach((img, i) => {
    const src = img.getAttribute("src") || "";
    if (!src) { img.remove(); return; }
    const span = document.createElement("span");
    const cls = img.getAttribute("class") || "";
    if (cls) span.setAttribute("class", cls);
    const fit = /object-contain/.test(cls) ? "contain" : /object-cover/.test(cls) ? "cover" : "contain";
    const hasPad = /\bp-\d/.test(cls);
    span.setAttribute("style", [
      img.getAttribute("style") || "",
      "display:inline-block",
      "flex-shrink:0",
      `background-image:url("${src.replace(/"/g, "%22")}")`,
      "background-repeat:no-repeat",
      "background-position:center",
      `background-size:${fit}`,
      `background-origin:${hasPad ? "content-box" : "border-box"}`,
      `background-clip:${hasPad ? "content-box" : "border-box"}`,
    ].filter(Boolean).join(";"));
    const orig = originals[i];
    if (/\bh-auto\b/.test(cls) && orig?.naturalWidth && orig?.naturalHeight) {
      span.style.aspectRatio = `${orig.naturalWidth} / ${orig.naturalHeight}`;
    }
    img.replaceWith(span);
  });

  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;background:#05050a;z-index:-1;pointer-events:none;`;
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    // 克隆体已进入文档并带上桌面端样式 → 此时量到的文字盒子高度才是最终的
    relaxTextBlocks(clone);
    const svgOptions = {
      width,
      height: Math.max(clone.scrollHeight, 320),
      httpTimeout: 2500,
      filterStyles: filterStyleForBadges,
      filter: (el) => !(el && el.tagName && ["SCRIPT", "AUDIO", "VIDEO", "IFRAME", "OBJECT", "EMBED"].includes(String(el.tagName).toUpperCase())),
    };
    let svgDataUrl;
    try {
      svgDataUrl = await withTimeout(domtoimage.toSvg(clone, svgOptions), 20000, "SVG render");
    } catch (e) {
      // Some browsers stall the first stylesheet/resource pass on complex
      // nodes; one retry normally resolves from the warmed cache.
      // 收藏列表可能很长，首轮超时后给更宽的第二次机会。
      if (!e || e.message !== "SVG render timed out") throw e;
      svgDataUrl = await withTimeout(domtoimage.toSvg(clone, svgOptions), 30000, "SVG render retry");
    }
    // ⚠️ 必须直接把 SVG data URL 交给 Image：试过 blob: URL（fetch(dataURL)→blob→
    // createObjectURL），Chrome 会把 blob 里的 SVG 视作跨源图 → drawImage 后画布
    // 被标脏、toBlob 抛 "Tainted canvases may not be exported"（空收藏购物车实测必现）。
    const img = new Image();
    img.src = svgDataUrl;
    await img.decode();

    // 画布尺寸保护：手机 Safari 画布上限约 16.7M 像素、单边 16384；收藏很多时
    // 整张长图按 scale=2 会超限 → toBlob 返回 null（历史上“生成失败”的主因）。
    // 统一按最保守的平台上限自动降采样（至少 0.5x），保证任何设备都能导出。
    const outH = Math.max(img.naturalHeight || 0, 320);
    const MAX_AREA = 12_000_000;
    const MAX_SIDE = 16000;
    const fitted = Math.min(scale, MAX_SIDE / outH, Math.sqrt(MAX_AREA / ((img.naturalWidth || width) * outH)));
    const effScale = Math.max(0.5, fitted);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * effScale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * effScale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#05050a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    // 右下角二维码：在图片底部追加信息栏（不遮挡卡片正文）
    let finalCanvas = canvas;
    const qrUrl = String(qrText || "").trim();
    if (qrUrl) {
      finalCanvas = appendQrFooter(canvas, { url: qrUrl, title, caption, baseWidth: 760 });
    }
    const blob = await new Promise((resolve) => finalCanvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNG export failed");
    return { blob, dataUrl: finalCanvas.toDataURL("image/png"), qrText: qrUrl };
  } finally {
    document.body.removeChild(host);
  }
}