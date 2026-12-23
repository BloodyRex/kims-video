import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useLocale } from "../i18n";
import { Icons } from "./Icons";
import MyDataPanel from "./MyDataPanel";

/**
 * NewSplash — 四宫格沉浸式开屏（2026-08 新主页设计）
 * 移植自 kim_s_video_application.html 的 renderSplash。
 * AI Search 卡片进入引擎（onEnterAI），其余三张链接到现有路由。
 */
// Card order = homepage section order SEC.01–04 (Rex 2026-12-22: 周情报 and
// 影视墙 swapped; Music Wall is now live and links to /music-wall).
const CARDS = [
  {
    id: "ai-search",
    targetStep: "input",
    // Rex 2026-08-25: fixed bilingual pairing — big EN title + small CN subtitle,
    // identical in BOTH languages (does not switch with the language toggle)
    title: "AI recommend",
    subtitleZh: "AI 推荐",
    descZh: "输入喜欢的电影，AI 为你精准推荐合口味的作品。",
    descEn: "Tell us what you love, get AI-matched picks.",
    bgImg: "https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&w=1200&q=80",
    h: "/entry/ai-search-h.png",
    v: "/entry/ai-search-v.png",
    badgeBg: "bg-[#ff00ff]",
    shadowColor: "#ffff00",
    accent: "text-[#ffffff]",
    to: null, // handled by onEnterAI
  },
  {
    id: "intelligence",
    targetStep: "intelligence",
    title: "Intelligence",
    subtitleZh: "周情报",
    descZh: "每周影讯与剧集情报速览，一页看懂本周看点。",
    descEn: "Your weekly briefing on films and TV.",
    bgImg: "https://images.unsplash.com/photo-1536440136628-849c177e76a1?auto=format&fit=crop&w=1200&q=80",
    h: "/entry/intelligence-h.png",
    v: "/entry/intelligence-v.png",
    badgeBg: "bg-[#ffff00]",
    shadowColor: "#ffff00",
    accent: "text-[#ffffff]",
    to: "/intelligence",
  },
  {
    id: "movie-wall",
    targetStep: "wall",
    title: "Movie Wall",
    subtitleZh: "影视墙",
    descZh: "电影、剧集与社区，三墙合一。",
    descEn: "Movies, TV & community — three walls in one.",
    descNowrap: true,
    bgImg: "https://images.unsplash.com/photo-1574375927938-d5a98e8ffe85?auto=format&fit=crop&w=1200&q=80",
    h: "/entry/wall-h.png",
    v: "/entry/wall-v.png",
    badgeBg: "bg-[#00dd00]",
    shadowColor: "#ffff00",
    accent: "text-[#ffffff]",
    to: "/wall",
  },
  {
    id: "music-wall",
    targetStep: "music-wall",
    title: "Music Wall",
    subtitleZh: "音乐墙",
    descZh: "每日音乐精选、新作发现与专题，一墙尽览。",
    descEn: "Daily music picks, new releases & features.",
    bgImg: "https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&w=1200&q=80",
    h: "/entry/discover-h.png",
    v: "/entry/discover-v.png",
    badgeBg: "bg-[#00ffff]",
    shadowColor: "#ffff00",
    accent: "text-[#ffffff]",
    to: "/music-wall",
  },
];

// Festival entry copy (2026-10-14; renamed 电影节 2026-12-22) — same fields as CARDS.
const FESTIVAL_ENTRY = {
  title: "Festival Calendar",
  subtitleZh: "电影节",
  descZh: "全球电影节排片日历 · 官方一手数据。",
  descEn: "Global film festival schedules, straight from official sources.",
};

const NewSplash = ({ onEnterAI }) => {
  const { locale, tArray } = useLocale();
  const zh = locale === "zh";
  const quotes = tArray("loading.quotes");
  const [quoteIdx, setQuoteIdx] = useState(0);

  // 轮动句子（与 AI search 加载页一致，2.5~3.5s 随机切换）
  useEffect(() => {
    if (!quotes.length) return;
    let timer;
    const next = () => {
      setQuoteIdx((prev) => {
        if (quotes.length < 2) return prev;
        let n = prev;
        while (n === prev) n = Math.floor(Math.random() * quotes.length);
        return n;
      });
      timer = setTimeout(next, 2500 + Math.random() * 1000);
    };
    timer = setTimeout(next, 2500 + Math.random() * 1000);
    return () => clearTimeout(timer);
  }, [quotes]);

  const tagline = quotes.length ? quotes[quoteIdx] : "";

  const renderCard = (card, index) => {
    const inner = (
      <div
        className="group relative aspect-[3/2] sm:aspect-auto sm:h-[280px] border-4 border-[#ff00ff] overflow-hidden cursor-pointer transition-all duration-300 hover:-translate-y-2 bg-[#111]"
        style={{ boxShadow: `12px 12px 0 0 ${card.shadowColor}` }}
      >
        {/* Landscape (desktop) — 本地横屏图 */}
        <img
          src={card.h}
          alt={card.title}
          loading="lazy"
          className="hidden md:block w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
        />
        {/* Portrait (mobile) — 本地竖屏图 */}
        <img
          src={card.v}
          alt={card.title}
          loading="lazy"
          className="md:hidden w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/70 to-transparent"></div>
        <div className="absolute inset-0 border-2 border-transparent group-hover:border-[#ffff00] transition-colors pointer-events-none z-10"></div>

        <div className="absolute inset-0 p-4 pb-5 sm:p-6 md:p-8 flex flex-col justify-between sm:justify-start z-20">
          <div className="flex justify-between items-start gap-2">
            {/* Rex 2026-08-25: "ARCHIVE ENTRY" badge removed; the SEC.NN frame
                moved here (top-left) as its replacement */}
            <span className="text-white font-mono text-xs bg-black/80 px-2 py-1 border border-white/40">
              SEC.0{index + 1}
            </span>
            {card.soon && (
              <span className="text-black font-black text-[9px] sm:text-[10px] bg-[#ffff00] px-2 py-1 border border-black">
                {zh ? "即将上线 · COMING SOON" : "COMING SOON"}
              </span>
            )}
          </div>

          <div className="min-w-0 mt-[28px] max-sm:mt-0">
            {/* 固定双语搭配；break-words 允许超长单词按字符边界换行。字号对齐 SEC.05 My Data：手机端 clamp(26px,7.2vw,28px)，sm:text-3xl md:text-4xl（2026-12-23 手机端再增大一号） */}<h3 className="text-[clamp(26px,7.2vw,28px)] sm:text-3xl md:text-4xl font-black uppercase tracking-tight max-sm:tracking-[-0.06em] leading-tight pixel-font text-white drop-shadow-[3px_3px_0_#ff00ff] whitespace-normal break-words">
              {card.title}
            </h3>
            <h4 className={`text-sm md:text-base font-bold mb-3 text-[#00ffff]`}>
              {card.subtitleZh}
            </h4>
            <p className={`text-gray-300 text-xs md:text-sm font-medium bg-black/60 p-2.5 border-l-4 border-[#ff00ff] ${card.descNowrap ? "whitespace-nowrap overflow-hidden text-ellipsis" : "line-clamp-2"}`}>
              {zh ? card.descZh : card.descEn}
            </p>
          </div>
        </div>
      </div>
    );

    if (card.to) {
      return (
        <Link key={card.id} to={card.to} className="block">
          {inner}
        </Link>
      );
    }
    if (card.soon) {
      return (
        <div key={card.id} className="block cursor-default">
          {inner}
        </div>
      );
    }
    return (
      <div key={card.id} onClick={onEnterAI} className="block">
        {inner}
      </div>
    );
  };

  return (
    <div className="mx-auto py-8 min-h-[85vh] flex flex-col justify-center">
      {/* 顶栏精简标题 */}
      <div className="text-center mb-10">
        <h2
          className="text-2xl md:text-4xl font-black text-white tracking-wider uppercase pixel-font mb-6"
          style={{ textShadow: "3px 3px 0 #ff00ff" }}
        >
          KIM'S <span className="text-[#00ffff]">VIDEO ARCHIVE</span>
        </h2>
        <p
          key={quoteIdx}
          className="text-gray-400 text-xs md:text-sm font-bold bg-black inline-block px-3 py-1 border border-[#00ffff] transition-opacity duration-500 animate-[fadeIn_0.5s_ease]"
        >
          {tagline || (zh ? "四扇门，通往你想要的每一部电影。" : "Four doors. Every film you want, one click away.")}
        </p>
      </div>

      {/* 电影节日历入口（2026-10-08：让用户能从首页直接进入 Festival Calendar。
          放在标题区与四宫格之间，桌面端与移动端首屏即可见；沿用既有边框 / 硬阴影 /
          像素字体，不改动既有四张卡片。徽章用 NEW 而非 SEC.05，避免打乱 SEC.01–04 编号） */}
      <Link
        to="/festivals"
        className="group mb-10 relative flex flex-col items-stretch bg-black border-4 border-[#ff00ff] h-[120px] sm:h-[128px] md:h-[136px] transition-transform duration-300 hover:-translate-y-1"
        style={{ boxShadow: "12px 12px 0 0 #00ffff" }}
      >
        <div className="absolute inset-0 px-4 sm:px-5 md:px-8 py-2 sm:py-4 flex flex-col justify-center translate-y-[1px]">
          <div className="min-w-0">
            {/* Same type scale as the four SEC cards below; description moved
                inline after the 电影节 subtitle to save one text row. */}
            <h3 className="text-[clamp(26px,7.2vw,28px)] sm:text-3xl md:text-4xl font-black uppercase tracking-tight max-sm:tracking-[-0.06em] leading-tight pixel-font text-white drop-shadow-[3px_3px_0_#ff00ff] whitespace-normal break-words">
              {FESTIVAL_ENTRY.title}
            </h3>
            <div className="flex items-baseline gap-2 sm:gap-3 mt-0.5 sm:mt-1.5 min-w-0">
              <h4 className="text-sm md:text-base font-bold text-[#00ffff] whitespace-nowrap flex-shrink-0">
                {FESTIVAL_ENTRY.subtitleZh}
              </h4>
              <p className="text-gray-300 text-xs md:text-sm font-medium truncate min-w-0" title={zh ? FESTIVAL_ENTRY.descZh : FESTIVAL_ENTRY.descEn}>
                {zh ? FESTIVAL_ENTRY.descZh : FESTIVAL_ENTRY.descEn}
              </p>
            </div>
          </div>
        </div>
      </Link>

      {/* 四张全景满铺卡片网格 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-10">
        {CARDS.map((card, i) => renderCard(card, i))}
      </div>

      {/* 我的数据（2026-10-29）：默认持久化，不再走 footer 入口，直接内嵌首页最下方 */}
      <MyDataPanel />
    </div>
  );
};

export default NewSplash;
