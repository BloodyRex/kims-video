/**
 * Kim's Video — service worker (PWA shell, v2)
 *
 * 2026-12-08 rewrite. The old SW precached "/" and "/index.html" at install
 * under a fixed cache name (kims-shell-v1) and never refreshed them, so a
 * network hiccup could serve an app shell from months earlier (observed: an
 * Oct 28 shell still cached on Dec 8, referencing an old hashed bundle).
 *
 * New rules:
 *  - never cache HTML; navigations are network-only with a short timeout;
 *  - offline navigation returns a neutral offline page, never an old app shell;
 *  - only Vite hashed /assets/* and static images are cached;
 *  - cache name is bumped to v2; activate deletes every older cache.
 *
 * 2026-12-30 (v4): + /api/*.json stale-while-revalidate（先用缓存，后台拉新写回）
 *                  + api.bloodyrex.xyz/poster-proxy cache-first（海报，上限 400 张）
 *                  目的：中国大陆重复访问 / 弱网下不再每次跨洋下载。
 *
 * Registered as /sw.js?v=5 with { updateViaCache: "none" } so the old
 * 4-hour HTTP cache on /sw.js cannot delay this migration.
 */
const CACHE = "kims-shell-v5";
// 2026-12-30（中国大陆体验优化）：SW 额外接管两类跨洋请求 ——
//   1) /api/*.json 每日数据：stale-while-revalidate（先用缓存秒开，后台拉新写回）；
//   2) api.bloodyrex.xyz/poster-proxy 海报：cache-first（海报基本不变），上限 400 张。
// 目的：中国大陆用户第一次打开要跨洋取几百 KB JSON + 几十张海报，第二次起必须接近瞬时；
// 网络抖动时也能用上次的数据把页面撑起来。
//
// ⚠️ 2026-12-30 事故教训：Cloudflare Pages 的 SPA 回退（/* /index.html 200）会让
// 「还没部署到边缘的 /assets/xxx.js」返回 200 + text/html 的 index.html。
// 旧实现只要 resp.ok 就写进 cache-first 的 /assets/ 缓存 → 模块加载失败、整页白屏，
// 而且因为 immutable 永远自愈不了。现在所有缓存写入/命中都校验 Content-Type：
// 期望 JS/CSS/JSON 却拿到 text/html（回退页）一律不缓存、命中到也当未命中重取。
const API_ORIGIN = "https://api.bloodyrex.xyz";
const POSTER_MAX = 400;
const CORE = [
  "/manifest.webmanifest",
  "/favicon.svg",
  "/pwa-192.png",
  "/pwa-512.png",
];

const OFFLINE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline · Kim's Video</title>
<style>
  html,body{margin:0;height:100%;background:#000;color:#fff;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
  .wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center}
  h1{font-size:20px;letter-spacing:2px;margin:0;color:#ffff00}
  p{font-size:13px;color:#aaa;margin:0;line-height:1.6}
  button{margin-top:8px;padding:10px 22px;background:#ff00ff;color:#000;border:3px solid #000;font-weight:900;letter-spacing:1px;cursor:pointer}
</style>
</head>
<body>
  <div class="wrap">
    <h1>离线 · OFFLINE</h1>
    <p>网络暂时不可用。恢复后点击重试。<br>Network unavailable. Retry when you're back online.</p>
    <button onclick="location.reload()">重试 · RETRY</button>
  </div>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(CORE))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

function isCacheableAsset(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return false;
  // Vite hashed bundles — safe to cache forever.
  if (url.pathname.startsWith("/assets/")) return true;
  // Static images/icons (not HTML, not the SW itself).
  return /\.(png|svg|ico|webp|woff2?)$/i.test(url.pathname);
}

function isApiJson(url) {
  return url.origin === self.location.origin && url.pathname.startsWith("/api/") && url.pathname.endsWith(".json");
}

function isPosterRequest(url) {
  return url.origin === API_ORIGIN && url.pathname === "/poster-proxy";
}

/** 期望类型校验：js/css/json 必须拿到对应 Content-Type；拿到 text/html 说明是 SPA 回退页。 */
function typeOk(resp, url) {
  const ct = (resp.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html")) return false;
  const p = url.pathname;
  if (p.endsWith(".js") || p.endsWith(".mjs")) return ct.includes("javascript");
  if (p.endsWith(".css")) return ct.includes("css");
  if (p.endsWith(".json")) return ct.includes("json");
  return true;
}

/** 海报缓存超过上限时，按写入顺序淘汰最早的（cache.keys() 按插入序返回）。 */
async function prunePosters(cache) {
  const keys = await cache.keys();
  const posters = keys.filter((k) => {
    try {
      const u = new URL(k.url);
      return u.origin === API_ORIGIN && u.pathname === "/poster-proxy";
    } catch {
      return false;
    }
  });
  if (posters.length <= POSTER_MAX) return;
  await Promise.all(posters.slice(0, posters.length - POSTER_MAX).map((k) => cache.delete(k)));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  // Navigations: always go to the network; never serve a cached app shell.
  // 2026-12-17 (Rex): 旧版这里带了 3.5s AbortController 超时 —— 中国大陆/移动网络
  // 首次进入常常 >3.5s，结果被当成"离线"直接吐 OFFLINE 页（网站看起来打不开）。
  // 现在不加超时：等网络自己返回/失败，只有真的网络错误才回退离线页。
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(req, { cache: "no-store" });
        } catch (_) {
          return new Response(OFFLINE_HTML, {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            },
          });
        }
      })()
    );
    return;
  }

  const url = new URL(req.url);

  // ── 每日数据 JSON：stale-while-revalidate ──
  // 有缓存先秒开（中国大陆跨洋取 200KB+ 要 1-2 秒），同时后台拉新写回；
  // 没缓存就走网络。只在「确实拿到新响应」时覆盖，避免把坏响应写进缓存。
  if (isApiJson(url)) {
    const refresh = caches.open(CACHE).then(async (cache) => {
      const resp = await fetch(req);
      if (resp && resp.ok && typeOk(resp, url)) {
        try { await cache.put(req, resp.clone()); } catch { /* quota */ }
      }
      return resp;
    });
    // waitUntil 必须在事件同步阶段调用，否则浏览器会抛 InvalidStateError
    event.waitUntil(refresh.catch(() => {}));
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const hit = await cache.match(req);
        if (hit && typeOk(hit, url)) return hit;
        if (hit) cache.delete(req).catch(() => {});
        try {
          return await refresh;
        } catch (_) {
          return Response.error();
        }
      })()
    );
    return;
  }

  // ── 海报（跨域 api.bloodyrex.xyz/poster-proxy）：cache-first ──
  // 只服务 no-cors（<img>）请求；cors 模式的 fetch（例如卡片截图里的 inlineImage）
  // 一律走网络，避免把不透明的 opaque 响应喂给需要读内容的代码。
  if (isPosterRequest(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        if (req.mode === "no-cors") {
          const hit = await cache.match(req);
          if (hit) return hit;
        }
        try {
          const resp = await fetch(req);
          if (req.mode === "no-cors" && resp && (resp.ok || resp.type === "opaque")) {
            try {
              await cache.put(req, resp.clone());
              await prunePosters(cache);
            } catch { /* quota / 不允许缓存 */ }
          }
          return resp;
        } catch (_) {
          const stale = await cache.match(req);
          return stale || Response.error();
        }
      })()
    );
    return;
  }

  if (!isCacheableAsset(url)) return; // browser/network handles the rest

  // Hashed assets: cache-first (immutable). Images: stale-while-revalidate.
  // ⚠️ Content-Type 校验：SPA 回退会把不存在的 /assets/xxx.js 返回成 200 + text/html，
  // 这种「回退页」绝不能写进缓存，命中到也要当未命中重取（见文件头 2026-12-30 注释）。
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      let hit = await cache.match(req);
      if (hit && !typeOk(hit, url)) {
        cache.delete(req).catch(() => {});
        hit = undefined;
      }
      if (hit) {
        if (!url.pathname.startsWith("/assets/")) {
          fetch(req)
            .then((resp) => {
              if (resp && resp.ok && typeOk(resp, url)) cache.put(req, resp.clone()).catch(() => {});
            })
            .catch(() => {});
        }
        return hit;
      }
      try {
        const resp = await fetch(req);
        if (resp && resp.ok && typeOk(resp, url)) cache.put(req, resp.clone()).catch(() => {});
        return resp;
      } catch (_) {
        return (await cache.match(req)) || Response.error();
      }
    })()
  );
});
