import React from "react";
import { buildPlatformLink } from "../utils/appLinks";

/**
 * External platform link with mobile app hand-off:
 *  · desktop → https web page in a new tab
 *  · Android → intent:// pinned to the app package with web fallback
 *  · iOS → Universal Link (https) for Spotify/Apple Music/YouTube;
 *           app scheme + timed web fallback for NetEase/Bilibili
 *  · in-app browsers (WeChat etc.) → web URL
 */
export default function PlatformLink({ service, query, videoId, className, title, children, ...rest }) {
  const target = buildPlatformLink(service, query, videoId ? { videoId } : {});
  const isDesktop = target.mode === "desktop";

  const handleClick = (e) => {
    if (target.mode !== "ios-scheme") return; // other modes use the normal anchor href
    e.preventDefault();
    let leftPage = false;
    const onVisibility = () => {
      if (document.hidden) leftPage = true;
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.setTimeout(() => {
      document.removeEventListener("visibilitychange", onVisibility);
      // App not installed (or scheme blocked): fall back to the web page.
      if (!leftPage && !document.hidden && document.visibilityState === "visible") {
        window.location.href = target.web;
      }
    }, 1800);
    window.location.href = target.app;
  };

  return (
    <a
      href={target.href}
      target={isDesktop ? "_blank" : undefined}
      rel="noopener noreferrer"
      className={className}
      title={title}
      onClick={handleClick}
      {...rest}
    >
      {children}
    </a>
  );
}
