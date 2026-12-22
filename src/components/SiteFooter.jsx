import { Fragment } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useLocale } from "../i18n";

/* 站点统一页脚：固定 5 个入口，顺序与首页板块一致（AI 推荐 → 周情报 → 影视墙 → 音乐墙 → 电影节）；
   当前页 aria-current="page" + cyan 高亮 */
const FOOTER_LINKS = [
  { id: "home", key: "footer.home", to: "/search" },
  { id: "intel", key: "footer.intel", to: "/intelligence" },
  { id: "wall", key: "footer.wall", to: "/wall" },
  { id: "music", key: "footer.music", to: "/music-wall" },
  { id: "festivals", key: "footer.festivals", to: "/festivals" },
];

function isActive(link, pathname, searchParams, activeId) {
  if (activeId) return link.id === activeId;
  // 「AI 推荐」指向独立路由 /search；首页 splash 为 /
  if (link.id === "home") {
    return pathname === "/search";
  }
  return pathname === link.to || pathname.startsWith(`${link.to}/`);
}

export default function SiteFooter({ locale, activeId } = {}) {
  const { t, locale: ctxLocale } = useLocale();
  const loc = locale || ctxLocale;
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const zh = loc === "zh";

  return (
    <footer
      className={`fixed bottom-0 left-0 w-full z-20 flex flex-nowrap items-center px-1.5 sm:px-4 py-2 sm:py-3 border-t-4 border-[#ffff00] bg-black overflow-x-auto ${zh ? "text-xs sm:text-sm" : "pixel-font text-[9px] sm:text-[10px] uppercase tracking-normal sm:tracking-widest"}`}
    >
      <div className="flex flex-nowrap items-center justify-center gap-0.5 sm:gap-3 mx-auto min-w-max">
        {FOOTER_LINKS.map((link, i) => {
          const active = isActive(link, pathname, searchParams, activeId);
          return (
            <Fragment key={link.id}>
              <Link
                to={link.to}
                aria-current={active ? "page" : undefined}
                className={`transition-colors whitespace-nowrap flex-shrink-0 leading-none py-1 font-black ${active ? "text-[#00ffff]" : "text-white hover:text-[#ffff00]"}`}
              >
                {t(link.key)}
              </Link>
              {i < FOOTER_LINKS.length - 1 && (
                <span className="text-gray-600 mx-0 sm:mx-2 leading-none font-black">|</span>
              )}
            </Fragment>
          );
        })}
        {/* Admin entry — a single dot with a real tap target (was a 2px-wide
            dot next to a decorative dot, so clicks often hit the non-link dot). */}
        <Link
          to="/admin"
          aria-label="Admin"
          title="Admin"
          className="group inline-flex items-center justify-center w-5 h-5 flex-shrink-0 transition-colors"
        >
          <span className="block w-1.5 h-1.5 rounded-full bg-gray-600 group-hover:bg-[#ffff00] transition-colors" />
        </Link>
      </div>
    </footer>
  );
}
