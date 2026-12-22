/**
 * Mobile app deep-link helpers for external platforms (Rex 2026-12-22).
 *
 * Goal: on phones, tapping Spotify / Apple Music / NetEase Cloud Music /
 * Bandcamp / Bilibili / YouTube buttons should open the installed native app; when the
 * app is missing (or on desktop / in-app browsers that block schemes), it
 * falls back to the existing web search page.
 *
 * Strategy per platform:
 *  · iOS:
 *      - Spotify / Apple Music / Bandcamp / YouTube: plain https URL (same
 *        tab) — these services support Universal Links and already hand off
 *        to the app.
 *      - NetEase Cloud Music / Bilibili: their web search pages do NOT open
 *        the app, so we try the app URL scheme (orpheus:// / bilibili://) and
 *        fall back to the web URL after a short timeout if the page stays
 *        visible.
 *  · Android:
 *      - Chrome `intent://` URLs pinned to the app package with
 *        `S.browser_fallback_url` — opens the installed app and natively
 *        falls back to the web page when the app is missing.
 *  · Desktop / in-app browsers (WeChat, QQ, Weibo, etc.):
 *      - plain https web URL (schemes are blocked in those WebViews).
 */

const SERVICES = {
  spotify: {
    web: (q) => `https://open.spotify.com/search/${encodeURIComponent(q)}`,
    androidPackage: "com.spotify.music",
    iosScheme: null,
  },
  appleMusic: {
    web: (q) => `https://music.apple.com/us/search?term=${encodeURIComponent(q)}`,
    androidPackage: "com.apple.android.music",
    iosScheme: null,
  },
  netease: {
    web: (q) => `https://music.163.com/#/search/m/?s=${encodeURIComponent(q)}`,
    androidPackage: "com.netease.cloudmusic",
    androidScheme: (q, web) =>
      `intent://search?keyword=${encodeURIComponent(q)}#Intent;scheme=orpheus;package=com.netease.cloudmusic;S.browser_fallback_url=${encodeURIComponent(web)};end`,
    iosScheme: (q) => `orpheus://search?keyword=${encodeURIComponent(q)}`,
  },
  bandcamp: {
    web: (q) => `https://bandcamp.com/search?q=${encodeURIComponent(q)}`,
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
 *   { platform: "ios"|"android"|"desktop", ua, maxTouchPoints, inApp, videoId }
 */
export function buildPlatformLink(serviceId, query, options = {}) {
  const svc = SERVICES[serviceId];
  if (!svc) return { service: serviceId, web: "#", href: "#", mode: "web" };
  const q = String(query || "").trim();
  const web = svc.web(q, options);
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
    const href = svc.androidScheme ? svc.androidScheme(q, web) : androidHttpsIntent(web, svc.androidPackage);
    return { service: serviceId, web, href, app: href, mode: "android-intent" };
  }
  // iOS
  if (svc.iosScheme) {
    const app = svc.iosScheme(q);
    return { service: serviceId, web, href: app, app, mode: "ios-scheme" };
  }
  return { service: serviceId, web, href: web, mode: "ios-web" };
}
