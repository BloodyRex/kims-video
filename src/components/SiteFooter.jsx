import { Fragment } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useLocale } from "../i18n";

/* 站点统一页脚：固定 6 个入口，首页置首（2026-12-31），其余顺序与首页板块一致
   （AI 推荐 → 周情报 → 影视墙 → 音乐墙 → 电影节）；当前页 aria-current="page" + cyan 高亮。
   移动端：链接两端对齐（justify-between）+ 白色竖线分隔（间距略小）；桌面端：居中 + 竖线分隔。 */
const FOOTER_LINKS = [
  { id: "index", key: "footer.index", to: "/" },
  { id: "home", key: "footer.home", to: "/search" },
  { id: "intel", key: "footer.intel", to: "/intelligence" },
  { id: "wall", key: "footer.wall", to: "/wall" },
  { id: "music", key: "footer.music", to: "/music-wall" },
  { id: "festivals", key: "footer.festivals", to: "/festivals" },
];

function isActive(link, pathname, searchParams, activeId) {
  if (activeId) return link.id === activeId;
  // 首页 = 开屏四宫格 "/"；「AI 推荐」指向独立路由 /search
  if (link.id === "index") {
    return pathname === "/";
  }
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
      {/* 手机端：admin 像素点绝对定位在右侧，不参与链接的两端对齐；桌面端：回到链接末尾居中排列 */}
      <div className="relative flex w-full sm:w-auto flex-nowrap items-center justify-between sm:justify-center gap-0.5 sm:gap-3 pr-4 sm:pr-0 sm:mx-auto sm:min-w-max">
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
                <span className="inline text-gray-600 mx-0.5 sm:mx-2 leading-none font-black" aria-hidden="true">|</span>
              )}
            </Fragment>
          );
        })}
        {/* Admin entry — visually a near-invisible 2px pixel dot (dark on black),
            still tappable via a 20×20 hit area; reveals yellow only on hover. */}
        <Link
          to="/admin"
          aria-label="Admin"
          title="Admin"
          className="absolute right-0 top-1/2 -translate-y-1/2 sm:static sm:right-auto sm:top-auto sm:translate-y-0 group inline-flex items-center justify-center w-4 h-5 sm:w-5 sm:h-5 flex-shrink-0 transition-colors"
        >
          <span className="block w-0.5 h-0.5 bg-gray-800 group-hover:bg-[#ffff00] transition-colors" />
        </Link>
      </div>
    </footer>
  );
}
