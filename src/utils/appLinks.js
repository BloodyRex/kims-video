/**
 * Mobile app deep-link helpers for external platforms (Rex 2026-12-22;
 * region-aware Apple links + resolved entity links 2026-12-23).
 *
 * Goal: on phones, tapping Spotify / Apple Music / NetEase Cloud Music /
 * Bandcamp / Bilibili / YouTube buttons should open the installed native app;
 * when the app is missing (or on desktop / in-app browsers that block schemes),
 * it falls back to the web page.
 *
 * Strategy per platform:
 *  · Apple Music:
 *      - direct album URL when resolved by the Music Wall resolver (CN/US/TW/…)
 *      - otherwise region-aware `/search?term=` (mainland → /cn, TW → /tw, …);
 *        Apple redirects mismatched `/us/` links to its local landing page.
 *  · NetEase:
 *      - direct song/album entity URLs only (mobile web search redirects to the
 *        download page); app scheme `orpheus://{song|album}/{id}` with web fallback.
 *  · iOS: Spotify / Apple Music / Bandcamp / YouTube use plain https (Universal
 *    Links). NetEase/Bilibili try app scheme + timed web fallback.
 *  · Android: `intent://` pinned to the app package with web fallback.
 *  · Desktop / in-app browsers (WeChat, QQ, Weibo, etc.): plain https web URL.
 */

/** Apple Music storefront from explicit option → timezone → language. */
export function detectAppleStorefront(options = {}) {
  if (options.storefront) return options.storefront;
  const tz = typeof options.timeZone === "string"
    ? options.timeZone
    : (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "");
  if (/Asia\/(Shanghai|Chongqing|Harbin|Urumqi)/i.test(tz)) return "cn";
  if (/Asia\/(Hong_Kong|Macau)/i.test(tz)) return "hk";
  if (/Asia\/Taipei/i.test(tz)) return "tw";
  if (/Asia\/Tokyo/i.test(tz)) return "jp";
  const lang = String(
    options.language ?? (typeof navigator !== "undefined" ? navigator.language : "") ?? ""
  ).toLowerCase();
  if (/^zh-(tw|hant)/.test(lang)) return "tw";
  if (/^zh-(hk|mo)/.test(lang)) return "hk";
  if (/^zh/.test(lang)) return "cn";
  if (/^ja/.test(lang)) return "jp";
  return "us";
}

/**
 * Pick the Apple Music direct album URL for the visitor's storefront.
 * `apple.storefronts` maps each storefront to `{albumUrl}` or null; when no
 * direct link exists for that region (or legacy data has no map and the source
 * region differs), returns null so callers fall back to a local search URL.
 */
export function pickAppleMusicUrl(apple, options = {}) {
  if (!apple) return null;
  const sf = detectAppleStorefront({ ...options, storefront: options.storefront || undefined });
  const mapped = apple.storefronts && typeof apple.storefronts === "object"
    ? apple.storefronts[sf]?.albumUrl || ""
    : "";
  if (mapped) return mapped;
  if (apple.albumUrl && apple.storefront === sf) return apple.albumUrl;
  return null;
}

const SERVICES = {
  spotify: {
    web: (q) => `https://open.spotify.com/search/${encodeURIComponent(q)}`,
    androidPackage: "com.spotify.music",
    iosScheme: null,
  },
  appleMusic: {
    web: (q, opts = {}) => {
      if (opts.directUrl) return opts.directUrl;
      const sf = opts.storefront || detectAppleStorefront(opts);
      return `https://music.apple.com/${sf}/search?term=${encodeURIComponent(q)}`;
    },
    androidPackage: "com.apple.android.music",
    iosScheme: null,
  },
  netease: {
    // Desktop search fallback; mobile search pages are gated to download by NetEase.
    web: (q, opts = {}) => opts.directUrl || `https://music.163.com/#/search/m/?s=${encodeURIComponent(q)}`,
    androidPackage: "com.netease.cloudmusic",
    androidScheme: (q, web, opts = {}) => {
      if (!opts.entityId || !opts.entityType) return null;
      const path = `${opts.entityType}/${encodeURIComponent(opts.entityId)}`;
      return `intent://${path}#Intent;scheme=orpheus;package=com.netease.cloudmusic;S.browser_fallback_url=${encodeURIComponent(web)};end`;
    },
    iosScheme: (q, opts = {}) => {
      if (!opts.entityId || !opts.entityType) return null;
      return `orpheus://${opts.entityType}/${encodeURIComponent(opts.entityId)}`;
    },
  },
  bandcamp: {
    web: (q, opts = {}) =>
      opts.directUrl || `https://bandcamp.com/search?q=${encodeURIComponent(q)}`,
    androidPackage: "com.bandcamp.android",
    iosScheme: null,
  },
  bilibili: {
    web: (q) => `https://search.bilibili.com/all?keyword=${encodeURIComponent(q)}`,
    androidPackage: "tv.danmaku.bili",
    androidScheme: (q, web) =>
      `intent://search?keyword=${encodeURIComponent(q)}#Intent;scheme=bilibili;package=tv.danmaku.bili;S.browser_fallback_url=${encodeURIComponent(web)};end`,
    iosScheme: (q) => `bilibili://search?keyword=${encodeURIComponent(q)}`,
  },
  youtube: {
    web: (q, opts = {}) =>
      opts.videoId
        ? `https://www.youtube.com/watch?v=${encodeURIComponent(opts.videoId)}`
        : `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
    androidPackage: "com.google.android.youtube",
    iosScheme: null,
  },
};

export function detectPlatform(ua, maxTouchPoints = 0) {
  const s = String(ua || "");
  if (!s) return "desktop";
  if (/iPhone|iPad|iPod/i.test(s) || (/Macintosh/i.test(s) && Number(maxTouchPoints) > 1)) return "ios";
  if (/Android/i.test(s)) return "android";
  return "desktop";
}

export function isInAppBrowser(ua) {
  return /MicroMessenger|QQ\/|Weibo|DingTalk|AlipayClient|Douyin|TikTok/i.test(String(ua || ""));
}

/** Convert an https URL into an Android Chrome intent URL pinned to a package. */
export function androidHttpsIntent(webUrl, packageName) {
  if (!packageName) return webUrl;
  try {
    const u = new URL(webUrl);
    return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.replace(":", "")};package=${packageName};S.browser_fallback_url=${encodeURIComponent(webUrl)};end`;
  } catch {
    return webUrl;
  }
}

/**
 * Build the link target for a service. Options allow tests / special cases:
 *   { platform, ua, maxTouchPoints, inApp, videoId, directUrl, entityType,
 *     entityId, storefront, timeZone, language }
 */
export function buildPlatformLink(serviceId, query, options = {}) {
  const svc = SERVICES[serviceId];
  if (!svc) return { service: serviceId, web: "#", href: "#", mode: "web" };
  const q = String(query || "").trim();
  const opts = { ...options };
  if (serviceId === "appleMusic") opts.storefront = detectAppleStorefront(options);
  const web = svc.web(q, opts);
  const platform = options.platform || detectPlatform(
    options.ua ?? (typeof navigator !== "undefined" ? navigator.userAgent : ""),
    options.maxTouchPoints ?? (typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0)
  );
  const inApp = options.inApp ?? isInAppBrowser(
    options.ua ?? (typeof navigator !== "undefined" ? navigator.userAgent : "")
  );
  if (platform === "desktop" || inApp) {
    return { service: serviceId, web, href: web, mode: platform === "desktop" ? "desktop" : "web" };
  }
  if (platform === "android") {
    const custom = svc.androidScheme ? svc.androidScheme(q, web, opts) : null;
    const href = custom || androidHttpsIntent(web, svc.androidPackage);
    return { service: serviceId, web, href, app: href, mode: "android-intent" };
  }
  // iOS
  const appScheme = svc.iosScheme ? svc.iosScheme(q, opts) : null;
  if (appScheme) {
    return { service: serviceId, web, href: appScheme, app: appScheme, mode: "ios-scheme" };
  }
  return { service: serviceId, web, href: web, mode: "ios-web" };
}
