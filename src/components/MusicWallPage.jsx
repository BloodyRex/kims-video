import React, { useEffect } from "react";
import { Link } from "react-router-dom";
import { Icons } from "./Icons";
import { useLocale } from "../i18n";
import { setCanonical } from "../services/seo";
import SiteFooter from "./SiteFooter";
import InstallAppButton from "./InstallAppButton";

/**
 * Music Wall — reserved test page (Rex 2026-12-22).
 * The former /discover route was renamed here; the actual Music Wall content is
 * the next work item, so this page is an intentional "under construction".
 */
const MusicWallPage = () => {
  const { locale, toggleLocale } = useLocale();
  const zh = locale === "zh";

  useEffect(() => {
    document.title = zh ? "音乐墙 | Music Wall | Kim's Video" : "Music Wall | Kim's Video";
    setCanonical("https://bloodyrex.xyz/music-wall/");
  }, [zh]);

  return (
    <div className={`min-h-screen graffiti-bg text-black pb-32 locale-${locale}`}>
      <header className="relative z-10 flex flex-col items-center py-4 mb-10 bg-black border-b-8 border-[#ff00ff] shadow-[0_8px_0_0_rgba(0,255,255,1)]">
        <Link to="/" className="flex items-center justify-center hover:opacity-80 transition-opacity">
          <div className="bg-[#ffff00] p-2 border-4 border-black mr-4 transform -rotate-6">
            <span className="text-black transform rotate-90"><Icons.Play /></span>
          </div>
          <h1 className="text-base sm:text-2xl font-black text-white pixel-font uppercase tracking-widest drop-shadow-[4px_4px_0_#ff00ff] max-sm:whitespace-normal sm:whitespace-nowrap break-words leading-tight">
            KIM'S <span className="text-[#00ffff]">VIDEO</span>
          </h1>
        </Link>
      </header>

      <main className="max-w-3xl mx-auto px-4">
        <section className="border-4 border-black bg-black text-white p-6 sm:p-10 text-center shadow-[12px_12px_0_0_#ff00ff]">
          <p className="text-[10px] pixel-font text-[#00ffff] uppercase tracking-widest mb-3">SEC.04 · TEST PAGE</p>
          <h2 className="text-2xl sm:text-4xl font-black pixel-font uppercase drop-shadow-[3px_3px_0_#ff00ff]">
            {zh ? "🎵 音乐墙" : "🎵 MUSIC WALL"}
          </h2>
          <p className="text-gray-300 text-sm mt-4 leading-relaxed">
            {zh
              ? "音乐墙是新的测试页面，正式内容与交互将在下一步构建。"
              : "Music Wall is a new test page — its content and interactions will be built next."}
          </p>
          <p className="inline-block mt-6 px-4 py-1.5 bg-[#ffff00] text-black border-2 border-black font-black pixel-font text-xs uppercase shadow-[4px_4px_0_0_#000]">
            {zh ? "即将上线 · COMING SOON" : "COMING SOON"}
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link to="/wall" className="px-5 py-2 bg-white text-black border-4 border-black font-black pixel-font text-[10px] uppercase shadow-[4px_4px_0_0_#00ffff] hover:translate-y-0.5 transition-all">
              {zh ? "← 前往影视墙" : "← GO TO WALL"}
            </Link>
            <Link to="/" className="px-5 py-2 bg-[#ffff00] text-black border-4 border-black font-black pixel-font text-[10px] uppercase shadow-[4px_4px_0_0_#ff00ff] hover:translate-y-0.5 transition-all">
              {zh ? "返回首页" : "HOME"}
            </Link>
          </div>
        </section>
      </main>

      <div className="fixed bottom-[116px] sm:bottom-[120px] right-3 sm:right-4 z-40 flex flex-col gap-2">
        <InstallAppButton locale={locale} />
        <button
          onClick={toggleLocale}
          className="w-7 h-7 sm:w-8 sm:h-8 bg-[#ff00ff] border-2 border-black text-black flex items-center justify-center hover:bg-black hover:text-[#ff00ff] transition-colors font-black text-[10px] sm:text-xs shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none"
        >
          {zh ? "En" : "中"}
        </button>
      </div>

      <SiteFooter locale={locale} />
    </div>
  );
};

export default MusicWallPage;
