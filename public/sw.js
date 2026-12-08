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
 * Registered as /sw.js?v=2 with { updateViaCache: "none" } so the old
 * 4-hour HTTP cache on /sw.js cannot delay this migration.
 */
const CACHE = "kims-shell-v2";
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

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  // Navigations: always go to the network; never serve a cached app shell.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 3500);
        try {
          return await fetch(req, { cache: "no-store", signal: ac.signal });
        } catch (_) {
          return new Response(OFFLINE_HTML, {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            },
          });
        } finally {
          clearTimeout(timer);
        }
      })()
    );
    return;
  }

  const url = new URL(req.url);
  if (!isCacheableAsset(url)) return; // browser/network handles APIs, HTML, sw.js, etc.

  // Hashed assets: cache-first (immutable). Images: stale-while-revalidate.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) {
        if (!url.pathname.startsWith("/assets/")) {
          fetch(req)
            .then((resp) => {
              if (resp && resp.ok) cache.put(req, resp.clone()).catch(() => {});
            })
            .catch(() => {});
        }
        return hit;
      }
      try {
        const resp = await fetch(req);
        if (resp && resp.ok) cache.put(req, resp.clone()).catch(() => {});
        return resp;
      } catch (_) {
        return (await cache.match(req)) || Response.error();
      }
    })()
  );
});
