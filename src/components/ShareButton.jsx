import { useState, useCallback, useRef, useEffect } from "react";
import { Icons } from "./Icons";
import { getActiveDetailShare } from "../utils/detailShare";
import { buildQrSvg } from "../utils/qrCode";

/** 微信内置浏览器（MicroMessenger）检测 */
const isWeChatBrowser = () =>
  typeof navigator !== "undefined" && /MicroMessenger/i.test(navigator.userAgent || "");
const isMobileDevice = () =>
  typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
const canNativeShare = () =>
  typeof navigator !== "undefined" && typeof navigator.share === "function";
const canNativeFileShare = () => {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [new File(["x"], "test.png", { type: "image/png" })] });
  } catch { return false; }
};
const canCopyImage = () =>
  typeof navigator !== "undefined" && !!navigator.clipboard?.write && typeof window !== "undefined" && typeof window.ClipboardItem !== "undefined";

const DEFAULT_SHARE_IMAGE = "/og-image.png";

const QQIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
    <circle cx="12" cy="12" r="10" fill="#12B7F5" />
    <text x="12" y="15.5" textAnchor="middle" fontSize="9" fontWeight="900" fill="#fff" fontFamily="Arial, sans-serif">QQ</text>
  </svg>
);

/**
 * 分享平台/动作清单（精简后）：
 *  · 删除：QQ空间、GitHub 仓库、联系作者（不是「分享当前内容」的动作）；
 *  · 合并：「保存卡片图片」+「分享卡片图片」→ 一个「卡片图片」，
 *    点开预览后可选 复制 / 保存 / 系统分享（详见卡片图片弹窗）。
 */
const PLATFORMS = [
  {
    id: "wechat",
    label: { zh: "微信", en: "WeChat" },
    icon: () => (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="#07C160">
        <path d="M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.045c.134 0 .24-.11.24-.245 0-.06-.024-.12-.04-.178l-.325-1.233a.49.49 0 0 1 .178-.554C23.028 18.48 24 16.82 24 14.98c0-3.21-3.187-5.882-7.062-6.122zm-2.18 2.655c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.36 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982z"/>
      </svg>
    ),
  },
  {
    id: "qq",
    label: { zh: "QQ", en: "QQ" },
    icon: QQIcon,
  },
  {
    id: "weibo",
    label: { zh: "微博", en: "Weibo" },
    icon: () => (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="#E6162D">
        <path d="M10.098 20.323c-3.977.391-7.414-1.406-7.672-4.02-.259-2.609 2.759-5.047 6.74-5.441 3.979-.394 7.413 1.404 7.671 4.018.259 2.6-2.759 5.049-6.739 5.443zM7.895 14.18c-2.955.546-4.026 3.2-2.39 5.926 1.637 2.726 5.272 4.535 8.286 3.93 2.956-.545 4.026-3.198 2.39-5.926-1.637-2.726-5.272-4.474-8.286-3.93z" opacity="0.6"/>
        <circle cx="10.2" cy="17.86" r="1.57" opacity="0.6"/>
        <path d="M20.095 6.107c.373.583-.122 1.33-.698 1.643-.575.313-2.215.18-2.215.18s1.69 1.044 1.317 2.085c-.372 1.04-1.873 1.58-1.873 1.58s2.215.399 2.215 1.66c0 1.26-.886 1.873-.886 1.873s3.63 1.731 2.568 5.92c-1.062 4.188-6.165 6.235-11.466 5.408-5.301-.828-9.065-4.67-8.26-8.685.805-4.015 3.256-5.445 3.256-5.445s-1.104.248-1.717.031c-.613-.217-1.06-.886-.852-1.564.208-.678 1.129-1.209 1.129-1.209s-1.098-.43-.758-1.105c.34-.676 1.5-.976 1.5-.976s-1.6-.735-1.163-1.488c.436-.753 2.5-.83 2.5-.83S6.81 2.49 8.564 2.17c5.04-.916 9.372 2.935 9.372 2.935s1.784-.999 2.159-.998z" opacity="0.6"/>
      </svg>
    ),
  },
  {
    id: "twitter",
    label: { zh: "X", en: "X" },
    icon: () => (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="#ffffff">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
      </svg>
    ),
  },
  {
    id: "telegram",
    label: { zh: "Telegram", en: "Telegram" },
    icon: () => (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="#0088cc">
        <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/>
      </svg>
    ),
  },
  {
    id: "copy",
    label: { zh: "复制链接", en: "Copy Link" },
    icon: () => (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
      </svg>
    ),
  },
  {
    id: "native",
    label: { zh: "系统分享", en: "Share…" },
    nativeOnly: true,
    icon: () => (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
      </svg>
    ),
  },
  {
    id: "cardImage",
    label: { zh: "卡片图片", en: "Card Image" },
    detailOnly: true,
    icon: () => (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>
      </svg>
    ),
  },
  {
    id: "github",
    label: { zh: "GitHub 仓库", en: "GitHub" },
    icon: () => (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="#ffffff">
        <path d="M12 0C5.37 0 0 5.37 0 12c0 5.3 3.438 9.8 8.205 11.387.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.73.083-.73 1.205.085 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 21.795 24 17.295 24 12 24 5.37 18.63 0 12 0z"/>
      </svg>
    ),
    href: "https://github.com/BloodyRex/kims-video",
    external: true,
  },
];

function getPageShareContent(locale, pathname, search = "") {
  const zh = locale === "zh";
  const wallType = new URLSearchParams(search).get("type");
  if (pathname === "/" || pathname.startsWith("/search")) {
    return zh
      ? {
          title: "Kim's Video — AI 电影推荐",
          description: "输入你喜欢的电影，AI 帮你发现冷门佳作、口碑争议片。基于 DeepSeek 与 TMDB 的智能影视推荐引擎。",
        }
      : {
          title: "Kim's Video — AI Movie Recommender",
          description: "Enter movies you love and let AI discover hidden gems and cult classics. Powered by DeepSeek & TMDB.",
        };
  }
  if (pathname.startsWith("/intelligence")) {
    return zh
      ? {
          title: "Kim's Video 每日影音情报",
          description: "电影、剧集与音乐每日推荐：整合 TMDB 与影评/剧评 RSS 信息源，发现本周上映、即将播出与正在热播的作品。",
        }
      : {
          title: "Kim's Video Daily Intelligence",
          description: "Daily movie, TV and music picks: TMDB + editorial RSS sources for this week, upcoming and now-playing discoveries.",
        };
  }
  if (pathname.startsWith("/music-wall")) {
    return zh
      ? {
          title: "Kim's Video 音乐墙",
          description: "音乐发现与每日精选：热门趋势、编辑推荐、隐藏宝石、环球音乐，直达 Apple Music、网易云音乐与 Bandcamp。",
        }
      : {
          title: "Kim's Video Music Wall",
          description: "Music discovery and daily picks: trending, editor's picks, hidden gems and world music, with Apple Music, NetEase and Bandcamp links.",
        };
  }
  if (pathname.startsWith("/wall")) {
    if (wallType === "tv") return zh
      ? { title: "Kim's Video 剧集墙", description: "按热度、上线时间与剧集更新排列的影视剧集墙。" }
      : { title: "Kim's Video TV Wall", description: "A curated TV wall ranked by heat, premiere dates and latest episodes." };
    if (wallType === "community") return zh
      ? { title: "Kim's Video 社区墙", description: "社区成员共同推荐的电影与剧集收藏墙。" }
      : { title: "Kim's Video Community Wall", description: "Movies and shows recommended by the Kim's Video community." };
    return zh
      ? { title: "Kim's Video 影视墙", description: "精选电影与剧集档案，按上映时间、热度与收藏状态浏览。" }
      : { title: "Kim's Video Movie Wall", description: "Curated film and TV archive sorted by release date, heat and favorites." };
  }
  if (pathname.startsWith("/festivals")) {
    return zh
      ? { title: "Kim's Video 全球电影节排片日历", description: "全球主要电影节官方排片日历、获奖与今日精选。" }
      : { title: "Kim's Video Global Festival Calendar", description: "Official screening calendars, awards and daily picks from major film festivals worldwide." };
  }
  return zh
    ? { title: "Kim's Video — AI 电影推荐", description: "发现值得一看的电影、剧集与音乐。" }
    : { title: "Kim's Video — AI Movie Recommender", description: "Discover movies, TV shows and music worth your time." };
}

function absUrl(url) {
  try { return new URL(url || DEFAULT_SHARE_IMAGE, window.location.origin).href; }
  catch { return `${window.location.origin}${DEFAULT_SHARE_IMAGE}`; }
}

/** Build share payload: active card detail > locale-matched page meta > localized page fallback. */
function getShareInfo(locale, detail = null) {
  const url = typeof window !== "undefined" ? window.location.href : "https://bloodyrex.xyz/";
  if (detail) {
    const title = detail.title ? `${detail.title} | Kim's Video` : "Kim's Video";
    return { url, title, description: detail.description || title, image: absUrl(detail.image) };
  }
  if (typeof window === "undefined") return { url, ...getPageShareContent(locale, "/"), image: absUrl(DEFAULT_SHARE_IMAGE) };
  const meta = (key) =>
    document.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute("content") || "";
  const fallback = getPageShareContent(locale, window.location.pathname, window.location.search);
  const ds = document.documentElement.dataset;
  const sameLocale = ds.socialLocale === locale
    && ds.socialPath === `${window.location.pathname}${window.location.search}`;
  const title = (sameLocale ? meta("og:title") : "") || fallback.title;
  const description = (sameLocale ? meta("og:description") : "") || fallback.description;
  const image = absUrl((sameLocale ? meta("og:image") : "") || DEFAULT_SHARE_IMAGE);
  return { url, title, description, image };
}

export default function ShareButton({ locale = "zh", raised = false }) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeDetail, setActiveDetail] = useState(null);
  const [showQr, setShowQr] = useState(false);
  const [qrSvg, setQrSvg] = useState("");
  const [showWeChatGuide, setShowWeChatGuide] = useState(false);
  const [cardImage, setCardImage] = useState(null); // { blob, dataUrl, filename }
  const [capturing, setCapturing] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);
  const copiedTimer = useRef(null);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2400);
  }, []);

  const handleOpen = useCallback((e) => {
    e.stopPropagation();
    setIsOpen((o) => {
      if (!o) setActiveDetail(getActiveDetailShare());
      else setActiveDetail(null);
      return !o;
    });
  }, []);

  const closePanel = useCallback(() => {
    setIsOpen(false);
    setActiveDetail(null);
  }, []);

  const copyLink = useCallback(async (text, asShareText = false) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* ignore */ }
      document.body.removeChild(ta);
    }
    showToast(asShareText
      ? (locale === "zh" ? "分享文案已复制" : "Share text copied")
      : (locale === "zh" ? "链接已复制" : "Link copied"));
  }, [locale, showToast]);

  /** 生成卡片图片（带右下角二维码）→ 打开预览弹窗（复制 / 保存 / 系统分享） */
  const generateCardImage = useCallback(async (detail, mode) => {
    if (!detail?.node) return;
    setCapturing(true);
    showToast(locale === "zh" ? "正在生成卡片图片…" : "Creating card image…");
    try {
      // 截图模块（含 dom-to-image-more）按需加载，不进首屏包（2026-12-30）
      const { captureDetailPng, blobToFile, safeImageFilename } = await import("../utils/captureDetailImage");
      const info = getShareInfo(locale, detail);
      const { blob, dataUrl } = await captureDetailPng(detail.node, {
        qrText: info.url,
        title: detail.title || info.title,
        caption: locale === "zh" ? "扫码打开此页" : "Scan to open",
      });
      const filename = safeImageFilename(detail.title);
      if (mode === "native" && canNativeFileShare()) {
        const file = blobToFile(blob, filename);
        await navigator.share({ files: [file], title: info.title, text: info.description });
      } else {
        setCopiedImage(false);
        setCardImage({ blob, dataUrl, filename });
      }
    } catch (e) {
      if (e?.name !== "AbortError") console.error("Card image export failed", e);
      const reason = e?.message ? `：${e.message}` : "";
      showToast(locale === "zh" ? `卡片图片生成失败${reason}` : `Failed to create card image: ${e?.message || "unknown"}`);
    } finally {
      setCapturing(false);
    }
  }, [locale, showToast]);

  /** 复制图片到剪贴板（PNG）——桌面端可直接粘贴进微信/QQ 发送 */
  const copyCardImage = useCallback(async () => {
    if (!cardImage?.blob) return;
    const zh = locale === "zh";
    const markCopied = () => {
      setCopiedImage(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopiedImage(false), 1800);
    };
    if (!canCopyImage()) {
      showToast(zh ? "当前浏览器不支持复制图片，请用「保存图片」" : "This browser can't copy images — use Save Image");
      return;
    }
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ "image/png": cardImage.blob })]);
      showToast(zh ? "图片已复制，可直接粘贴到微信" : "Image copied — paste into WeChat");
      markCopied();
      return;
    } catch { /* Safari 需要 promise 形式，下面再试一次 */ }
    try {
      const blobPromise = Promise.resolve(cardImage.blob);
      await navigator.clipboard.write([new window.ClipboardItem({ "image/png": blobPromise })]);
      showToast(locale === "zh" ? "图片已复制，可直接粘贴到微信" : "Image copied — paste into WeChat");
      markCopied();
    } catch (e) {
      console.error("Copy image failed", e);
      showToast(locale === "zh" ? "复制图片失败，请改用「保存图片」" : "Copy failed — use Save Image instead");
    }
  }, [cardImage, locale, showToast]);

  const shareCardImageNative = useCallback(async () => {
    if (!cardImage?.blob || !canNativeFileShare()) return;
    const zh = locale === "zh";
    try {
      const { blobToFile } = await import("../utils/captureDetailImage");
      const detail = activeDetail || getActiveDetailShare();
      const info = getShareInfo(locale, detail);
      await navigator.share({
        files: [blobToFile(cardImage.blob, cardImage.filename)],
        title: info.title,
        text: info.description,
      });
    } catch (e) {
      if (e?.name !== "AbortError") {
        showToast(zh ? "系统分享失败，请长按图片保存" : "Share failed — long-press the image instead");
      }
    }
  }, [cardImage, activeDetail, locale, showToast]);

  const handlePlatform = useCallback((platform) => {
    if (capturing) return;
    if (platform.id === "cardImage") {
      const detail = activeDetail || getActiveDetailShare();
      closePanel();
      generateCardImage(detail, "save");
      return;
    }
    const { url, title, description, image } = getShareInfo(locale, activeDetail);
    const q = encodeURIComponent;

    if (platform.id === "wechat") {
      if (isWeChatBrowser()) {
        setShowWeChatGuide(true);
        closePanel();
        return;
      }
      if (isMobileDevice() && canNativeShare()) {
        navigator.share({ title, text: description || title, url }).catch(() => {});
        closePanel();
        return;
      }
      setQrSvg(buildQrSvg(url));
      setShowQr(true);
      closePanel();
      return;
    }
    if (platform.id === "native") {
      navigator.share({ title, text: description || title, url }).catch(() => {});
      closePanel();
      return;
    }
    if (platform.id === "copy") {
      copyLink(activeDetail ? `${title}\n${description}\n${url}` : url, !!activeDetail);
      closePanel();
      return;
    }
    let target = platform.href;
    if (platform.id === "twitter") {
      target = `https://twitter.com/intent/tweet?text=${q(title)}&url=${q(url)}`;
    } else if (platform.id === "weibo") {
      target = `https://service.weibo.com/share/share.php?url=${q(url)}&title=${q(title)}&pic=${q(image)}&summary=${q(description)}`;
    } else if (platform.id === "telegram") {
      target = `https://t.me/share/url?url=${q(url)}&text=${q(title)}`;
    } else if (platform.id === "qq") {
      target = `https://connect.qq.com/widget/shareqq/index.html?url=${q(url)}&title=${q(title)}&summary=${q(description)}&pics=${q(image)}`;
    }
    if (target) window.open(target, "_blank", "noopener,noreferrer,width=600,height=520");
    closePanel();
  }, [locale, activeDetail, copyLink, closePanel, generateCardImage, capturing]);

  const hasNative = canNativeShare();
  const hasNativeImageShare = canNativeFileShare();
  const platforms = PLATFORMS.filter((p) =>
    (!p.nativeOnly || hasNative)
    && (!p.detailOnly || !!activeDetail)
  );

  return (
    <>
      {/* FAB Button */}
      <button
        onClick={handleOpen}
        className={`fixed bottom-20 right-3 sm:right-4 ${raised ? "z-[55]" : "z-40"} w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center bg-[#ff00ff] border-2 border-black text-black shadow-[2px_2px_0_0_#000] hover:bg-black hover:text-[#ff00ff] active:translate-y-0.5 active:shadow-none transition-colors`}
        aria-label="Share"
        title={activeDetail ? (locale === "zh" ? "分享此卡片" : "Share this card") : (locale === "zh" ? "分享此页面" : "Share this page")}
      >
        {capturing
          ? <Icons.Loader2 className="text-current w-3.5 h-3.5 animate-spin" />
          : <Icons.Share2 className="text-current w-3.5 h-3.5 sm:w-4 sm:h-4" />}
      </button>

      {/* Share Panel — 紧凑图标网格：固定窄宽度，不再被长文案撑宽 */}
      {isOpen && (
        <>
          <div className={`fixed inset-0 ${raised ? "z-[55]" : "z-40"}`} onClick={closePanel} />
          <div className={`fixed bottom-[calc(24px_+_44px)] right-3 sm:right-4 ${raised ? "z-[56]" : "z-50"} w-[176px] sm:w-[188px] bg-black border-2 sm:border-4 border-[#ff00ff] shadow-[4px_4px_0_0_#000] p-1.5 sm:p-2`}>
            <p className="text-[9px] text-[#ff00ff] uppercase font-bold tracking-wider px-1 pb-1 border-b border-[#ff00ff]/30 mb-1 text-center truncate">
              {activeDetail
                ? (locale === "zh" ? "分享此卡片" : "SHARE THIS CARD")
                : (locale === "zh" ? "分享此页面" : "SHARE THIS PAGE")}
            </p>
            <div className="grid grid-cols-3 gap-1">
              {platforms.map((p) => (
                <button
                  key={p.id}
                  onClick={() => handlePlatform(p)}
                  title={p.label[locale] || p.label.en}
                  className="flex flex-col items-center justify-center gap-1 py-1.5 px-0.5 bg-black border border-[#ff00ff]/25 hover:bg-white/10 hover:border-[#ff00ff] transition-colors"
                >
                  <span className="w-5 h-5 flex items-center justify-center">{p.icon()}</span>
                  <span className="text-[8px] sm:text-[9px] font-bold text-white leading-tight text-center break-words w-full">
                    {p.label[locale] || p.label.en}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* WeChat in-app guide：微信内直接点右上角 ··· 分享（无需 JS-SDK） */}
      {showWeChatGuide && (
        <div className="fixed inset-0 z-[60] bg-black/85" onClick={() => setShowWeChatGuide(false)}>
          <div className="absolute top-2 right-3 text-white text-3xl animate-bounce" aria-hidden="true">↗</div>
          <div className="flex items-start justify-center pt-14 px-4" onClick={(e) => e.stopPropagation()}>
            <div className="relative bg-black border-4 border-[#07C160] shadow-[4px_4px_0_0_#000] p-5 max-w-[300px] text-center">
              <p className="text-[#07C160] font-black text-sm uppercase tracking-wider mb-2">
                {locale === "zh" ? "分享到微信" : "Share on WeChat"}
              </p>
              <p className="text-white text-sm leading-relaxed">
                {locale === "zh"
                  ? "点击右上角「···」，选择「发送给朋友」或「分享到朋友圈」"
                  : "Tap ••• in the top-right corner, then choose Send to Friend or Share to Moments"}
              </p>
              <p className="text-gray-400 text-[11px] mt-3 leading-relaxed">
                {locale === "zh"
                  ? "分享卡片会自动使用本页标题、简介与封面图"
                  : "The share card automatically uses this page's title, description and cover image"}
              </p>
              <button
                onClick={() => setShowWeChatGuide(false)}
                className="mt-4 bg-black border-2 border-[#07C160] text-[#07C160] px-6 py-1 text-sm font-bold hover:bg-[#07C160] hover:text-black transition-colors"
              >
                {locale === "zh" ? "知道了" : "GOT IT"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Code Modal（桌面端：本地生成二维码，不依赖第三方接口） */}
      {showQr && (
        <div className={`fixed inset-0 ${raised ? "z-[56]" : "z-50"} flex items-center justify-center bg-black/80`} onClick={() => setShowQr(false)}>
          <div className="bg-black border-4 border-[#ff00ff] shadow-[4px_4px_0_0_#000] p-6 text-center max-w-[300px]" onClick={(e) => e.stopPropagation()}>
            <p className="text-[#ff00ff] font-bold text-sm uppercase tracking-wider mb-3">
              {locale === "zh" ? "微信扫码分享" : "Scan with WeChat"}
            </p>
            <div
              className="mx-auto border-2 border-white bg-white p-2 w-[212px] h-[212px] [&>svg]:w-full [&>svg]:h-full"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <p className="text-gray-400 text-xs mt-3">
              {locale === "zh" ? "用微信扫一扫打开，再点右上角 ··· 分享给好友或朋友圈" : "Scan in WeChat, then tap ••• to share with friends or Moments"}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                onClick={() => copyLink(window.location.href)}
                className="bg-black border-2 border-[#00ffff] text-[#00ffff] px-4 py-1 text-sm font-bold hover:bg-[#00ffff] hover:text-black transition-colors"
              >
                {locale === "zh" ? "复制链接" : "COPY LINK"}
              </button>
              <button
                onClick={() => setShowQr(false)}
                className="bg-black border-2 border-[#ff00ff] text-[#ff00ff] px-4 py-1 text-sm font-bold hover:bg-[#ff00ff] hover:text-black transition-colors"
              >
                {locale === "zh" ? "关闭" : "CLOSE"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Card image preview modal — 复制图片（桌面粘贴到微信）/ 保存 PNG / 系统分享（手机） */}
      {cardImage && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/90 p-3 sm:p-6 overflow-y-auto" onClick={() => setCardImage(null)}>
          <div className="w-full max-w-[460px] bg-black border-4 border-[#ff00ff] shadow-[8px_8px_0_0_#00ffff] p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 border-b-2 border-[#ff00ff] pb-2 mb-3">
              <span className="text-[11px] font-black pixel-font text-[#ff00ff] uppercase truncate">
                {locale === "zh" ? "卡片图片" : "CARD IMAGE"}
              </span>
              <button onClick={() => setCardImage(null)} aria-label={locale === "zh" ? "关闭" : "Close"}
                className="w-8 h-8 bg-[#ff00ff] border-2 border-black text-black font-black flex items-center justify-center flex-shrink-0">X</button>
            </div>
            <div className="bg-[#05050a] flex justify-center items-start">
              <img
                src={cardImage.dataUrl}
                alt={cardImage.filename}
                className="block max-w-full max-h-[58vh] w-auto h-auto object-contain border-2 border-[#00ffff]"
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button onClick={copyCardImage}
                className={`inline-flex items-center gap-1.5 px-4 py-2 border-2 border-black text-xs font-black shadow-[3px_3px_0_0_#000] active:translate-y-0.5 active:shadow-none ${
                  copiedImage ? "bg-[#00ff87] text-black" : "bg-[#00ffff] text-black hover:bg-[#66ffff]"
                }`}>
                {copiedImage
                  ? (locale === "zh" ? "已复制 ✓" : "Copied ✓")
                  : (locale === "zh" ? "复制图片" : "Copy Image")}
              </button>
              <a href={cardImage.dataUrl} download={cardImage.filename}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#ffff00] text-black border-2 border-black text-xs font-black hover:bg-[#ffff99] shadow-[3px_3px_0_0_#000] active:translate-y-0.5 active:shadow-none">
                {locale === "zh" ? "保存图片 ↗" : "Save Image ↗"}
              </a>
              {hasNativeImageShare && (
                <button onClick={shareCardImageNative}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-black text-[#ff00ff] border-2 border-[#ff00ff] text-xs font-black hover:bg-[#ff00ff] hover:text-black transition-colors">
                  {locale === "zh" ? "系统分享" : "Share…"}
                </button>
              )}
              <button onClick={() => setCardImage(null)}
                className="px-4 py-2 bg-black text-[#ff00ff] border-2 border-[#ff00ff] text-xs font-black hover:bg-[#ff00ff] hover:text-black transition-colors">
                {locale === "zh" ? "关闭" : "CLOSE"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Copy toast —— 放在卡片图片弹窗(z-[90])之上，否则复制成功的提示会被盖住 */}
      {toast && (
        <div className="fixed bottom-28 left-1/2 -translate-x-1/2 z-[100] bg-black border-2 border-[#ffff00] text-[#ffff00] px-4 py-2 text-xs font-bold shadow-[3px_3px_0_0_#000] pointer-events-none">
          {toast}
        </div>
      )}
    </>
  );
}
