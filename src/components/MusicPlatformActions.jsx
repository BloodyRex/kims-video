import React, { useEffect, useRef, useState } from "react";
import { Icons } from "./Icons";
import PlatformLink from "./PlatformLink";
import { isInAppBrowser, detectAppleStorefront, pickAppleMusicUrl } from "../utils/appLinks";

const BTN = "flex items-center justify-center w-10 h-10 border-4 border-black transition-colors flex-shrink-0 overflow-hidden shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none";
const BTN_WHITE = `${BTN} bg-white hover:bg-gray-100`;
const BTN_NETEASE = `${BTN} bg-[#C20C0C] hover:bg-[#a00a0a]`;

function DisabledPlatform({ label, children, zh }) {
  return (
    <button
      type="button"
      disabled
      aria-label={`${label} ${zh ? "(暂无匹配)" : "(no match)"}`}
      title={zh ? `${label} 暂未找到匹配作品` : `${label}: no matching release found`}
      className={`${BTN} bg-gray-100 opacity-35 cursor-not-allowed shadow-none`}
    >
      {children}
    </button>
  );
}

function PreviewButton({ previewUrl, zh }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => () => {
    const a = audioRef.current;
    if (a) {
      a.pause();
      a.removeAttribute("src");
    }
  }, [previewUrl]);

  const toggle = async () => {
    const a = audioRef.current;
    if (!a) return;
    setError(false);
    if (playing) {
      a.pause();
      return;
    }
    try {
      setLoading(true);
      await a.play();
    } catch {
      setError(true);
      setPlaying(false);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        title={error
          ? (zh ? "试听加载失败，请稍后重试" : "Preview failed to load — try again")
          : (zh ? "试听 30 秒预览（Apple Music）" : "Play 30s Apple Music preview")}
        aria-label={zh ? "试听 30 秒" : "Play 30-second preview"}
        className={`flex items-center gap-1.5 h-10 px-3 border-4 border-black font-black text-xs sm:text-sm flex-shrink-0 transition-colors shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none ${
          playing || loading ? "bg-[#00ffff] text-black" : "bg-[#ffff00] text-black hover:bg-[#ffff99]"
        }`}
      >
        {loading
          ? <Icons.Loader2 className="w-4 h-4 animate-spin" />
          : playing ? <Icons.Pause className="w-4 h-4" /> : <Icons.Play className="w-4 h-4" />}
        <span className="whitespace-nowrap">
          {zh ? (playing ? "暂停" : "试听 30 秒") : (playing ? "Pause" : "Preview 30s")}
        </span>
      </button>
      <audio
        ref={audioRef}
        src={previewUrl}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => { setError(true); setPlaying(false); setLoading(false); }}
      />
    </>
  );
}

/**
 * Shared music-platform action row for both Music Wall detail and the
 * Intelligence/favorites album detail. Renders resolved direct links
 * (`work.links.apple/netease`), disables platforms verified as having no
 * match, offers the Apple 30-second preview when available, and explains
 * when an in-app browser blocks app hand-off.
 */
export default function MusicPlatformActions({ work, query, locale }) {
  const zh = locale === "zh";
  const links = work?.links && typeof work.links === "object" ? work.links : null;
  const q = String(query || `${work?.artist || ""} ${work?.title || ""}`).trim();
  const apple = links?.apple || null;
  const netease = links?.netease || null;
  const bandcamp = links?.bandcamp || null;
  const appleMissing = !apple && !!(links && links.appleCheckedAt);
  const neteaseMissing = !netease && !!(links && links.neteaseCheckedAt);
  const bandcampMissing = !bandcamp && !!(links && links.bandcampCheckedAt);
  const [inApp, setInApp] = useState(false);
  useEffect(() => {
    try { setInApp(isInAppBrowser(typeof navigator !== "undefined" ? navigator.userAgent : "")); } catch { setInApp(false); }
  }, []);
  // Apple Music is region-sensitive: non-local storefront album URLs redirect
  // to the visitor's homepage. Pick the resolved link for the visitor's own
  // storefront; if the album is not sold there, fall back to local search.
  let appleStorefront = "us";
  try { appleStorefront = detectAppleStorefront(); } catch { /* keep default */ }
  const appleDirectUrl = pickAppleMusicUrl(apple, { storefront: appleStorefront });
  const appleLinkTitle = !apple ? "" : appleDirectUrl
    ? (zh ? "在 Apple Music 打开" : "Open in Apple Music")
    : (zh ? "当前区域暂无直链，在 Apple Music 搜索" : "No direct link in this region — search Apple Music");
  const noDirectPlatform = appleMissing && neteaseMissing && bandcampMissing;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {apple?.previewUrl && <PreviewButton previewUrl={apple.previewUrl} zh={zh} />}

        <PlatformLink service="spotify" query={q}
          className={BTN_WHITE} title={zh ? "在 Spotify 搜索" : "Open in Spotify"}>
          <Icons.Spotify className="w-full h-full" />
        </PlatformLink>

        {appleMissing ? (
          <DisabledPlatform label="Apple Music" zh={zh}>
            <Icons.AppleMusic className="w-full h-full" />
          </DisabledPlatform>
        ) : (
          <PlatformLink service="appleMusic" query={q}
            directUrl={appleDirectUrl || undefined}
            storefront={appleStorefront}
            className={`${BTN_WHITE}`} title={appleLinkTitle}>
            <Icons.AppleMusic className="w-full h-full" />
          </PlatformLink>
        )}

        {neteaseMissing ? (
          <DisabledPlatform label={zh ? "网易云音乐" : "NetEase Cloud Music"} zh={zh}>
            <Icons.NeteaseCloudMusic className="w-full h-full" />
          </DisabledPlatform>
        ) : (
          <PlatformLink service="netease" query={q}
            directUrl={netease?.url || undefined}
            entityType={netease?.kind || undefined}
            entityId={netease?.id || undefined}
            className={BTN_NETEASE} title={zh ? "在网易云音乐打开" : "Open in NetEase Cloud Music"}>
            <Icons.NeteaseCloudMusic className="w-full h-full" />
          </PlatformLink>
        )}

        {bandcampMissing ? (
          <DisabledPlatform label="Bandcamp" zh={zh}>
            <Icons.Bandcamp className="w-full h-full" />
          </DisabledPlatform>
        ) : (
          <PlatformLink service="bandcamp" query={q}
            directUrl={bandcamp?.url || undefined}
            className={`${BTN} bg-[#1DA0C3] hover:bg-[#1788a8]`}
            title={bandcamp?.url
              ? (zh ? "在 Bandcamp 打开作品" : "Open on Bandcamp")
              : (zh ? "在 Bandcamp 搜索" : "Search on Bandcamp")}>
            <Icons.Bandcamp className="w-full h-full" />
          </PlatformLink>
        )}
      </div>

      {noDirectPlatform && (
        <p className="text-[11px] font-bold text-gray-500">
          {zh ? "暂未在 Apple Music / 网易云音乐 / Bandcamp 找到匹配作品（可能尚未上架），可通过下方来源记录查看。" : "No Apple Music / NetEase / Bandcamp match found (the release may not be streaming yet) — see the source records below."}
        </p>
      )}
      {inApp && !noDirectPlatform && (
        <p className="text-[11px] font-bold text-[#b45309]">
          {zh ? "当前在内置浏览器中：可能无法唤起音乐 App，可点右上角「在浏览器打开」。" : "In-app browser detected: app hand-off may be blocked — open this page in your browser."}
        </p>
      )}
    </div>
  );
}
