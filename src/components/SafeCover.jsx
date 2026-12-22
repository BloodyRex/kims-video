import React, { useEffect, useState } from "react";
import { Icons } from "./Icons";

/**
 * Image with graceful fallback for external covers (Bandcamp / Pitchfork /
 * The Quietus / Stereogum etc can fail or be hotlink-blocked on mobile).
 * On missing src or load error shows a branded gradient placeholder with an
 * icon + short label instead of a dead black block.
 */
export default function SafeCover({ src, alt = "", className = "", icon = "film", label = "", ...rest }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);

  if (!src || failed) {
    return (
      <div className={`${className} bg-gradient-to-br from-[#ff00ff] via-[#111] to-[#00ffff] flex flex-col items-center justify-center text-white text-center p-1.5 overflow-hidden`}>
        {icon === "music"
          ? <Icons.Music className="w-6 h-6 opacity-80 flex-shrink-0" />
          : <Icons.Film className="w-6 h-6 opacity-80 flex-shrink-0" />}
        {label ? (
          <span className="text-[9px] font-black leading-tight line-clamp-2 mt-1 break-words w-full">{label}</span>
        ) : null}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={className}
      {...rest}
    />
  );
}
