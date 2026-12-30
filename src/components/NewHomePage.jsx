import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Icons } from "./Icons";
import Loading from "./Loading";
import QAPage from "./QAPage";
import ResultsPage from "./ResultsPage";
import MovieDetail from "./MovieDetail";
import SaveContent from "./SaveContent";
import NewSplash from "./NewSplash";
import NewInputPage from "./NewInputPage";
import SplashPage from "./SplashPage";
import SubscribeSection from "./SubscribeSection";
import SiteFooter from "./SiteFooter";
import CardImageModal from "./CardImageModal";
import { fetchMovieByTmdbId, fetchMovieByTmdbIdSmart } from "../services/api";
import { loadResultsFromCache } from "../utils/cache";
import { updateUrl } from "../utils/url";
import { updateSeo, updateStructuredData, resetSeo } from "../services/seo";
import { useMovieEngine } from "../logic/useMovieEngine";
import { useLocale } from "../i18n";

/**
 * NewHomePage — 新主页（2026-08 设计）：四宫格开屏 → AI 搜索 → 问答 → 推荐。
 * 复用 useMovieEngine 全部逻辑；Discover/Intelligence/Wall 走现有路由。
 */
const NewHomePage = () => {
  const { t, locale } = useLocale();
  const saveContainerRef = useRef(null);
  const [showInfoModal, setShowInfoModal] = useState(false);
  // AI 推荐海报：生成后进预览弹窗（复制图片 / 保存 / 系统分享），不再自动下载
  const [savedPoster, setSavedPoster] = useState(null);

  const {
    step, setStep,
    primaryMovie, setPrimaryMovie,
    secondaryMovie, setSecondaryMovie,
    primarySuggestions, setPrimarySuggestions,
    secondarySuggestions, setSecondarySuggestions,
    isSearchingPrimary, isSearchingSecondary,
    showPrimaryDropdown, setShowPrimaryDropdown,
    showSecondaryDropdown, setShowSecondaryDropdown,
    questions, currentQIndex,
    recommendations, setRecommendations,
    error, setError,
    replacingIndexes, isCapturing,
    showSaveLayout, setShowSaveLayout,
    sourceTmdbId, setSourceTmdbId,
    detailMovieId, setDetailMovieId,
    detailMediaType, setDetailMediaType,
    detailData, setDetailData,
    detailLoading, setDetailLoading,
    currentYear,

    searchMovie,
    selectMovie,
    handleGenerateQuestions,
    handleAnswer,
    replaceOneRecommendation,
    resetApp,
    handleSaveImage,
    handleViewDetail,
    handleShare,
    handleBackToResults,
    handleDetailShare,
    setIsCapturing,
  } = useMovieEngine();

  // 初始步骤：四宫格开屏；/search 路由直达 AI search 输入页
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname === "/search") {
      setStep("input");
    } else {
      setStep("splash");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Browser back/forward — keep step in sync with the URL (Rex 2026-08-25:
  // previously the detail overlay stayed open when using the browser back button)
  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const sourceRaw = params.get("from");
      const detailId = params.get("r");
      // Only real numeric ids — non-numeric sources (email deep links) map to NaN
      const sourceId = (sourceRaw?.split(",").filter(Boolean).map(Number).filter(Number.isFinite) || [])[0];

      // 邮件/分享深链（from=digest&r=123&type=tv）：source 不是数字 id，同样要能打开详情
      if (detailId && !sourceId) {
        setDetailMovieId(detailId);
        setDetailMediaType(params.get("type") === "tv" ? "tv" : "movie");
        setDetailData(null);
        setStep("detail");
        return;
      }
      if (detailId && sourceId) {
        setSourceTmdbId(sourceId);
        setDetailMovieId(detailId);
        setDetailMediaType(params.get("type") === "tv" ? "tv" : "movie");
        setDetailData(null);
        const cached = loadResultsFromCache(sourceId);
        if (cached) {
          setPrimaryMovie(cached.primaryMovie);
          setRecommendations(cached.recommendations || []);
        }
        setStep("detail");
        return;
      }
      if (sourceId) {
        setSourceTmdbId(sourceId);
        setDetailMovieId(null);
        setDetailData(null);
        const cached = loadResultsFromCache(sourceId);
        if (cached) {
          setPrimaryMovie(cached.primaryMovie);
          setRecommendations(cached.recommendations || []);
          resetSeo(locale);
          setStep("results");
        } else {
          setStep("input");
        }
        return;
      }
      // Plain "/" — splash grid (or AI input when ?search=1)
      // ⚠️ 必须读 window.location.pathname 而不是闭包里的 pathname：这个监听只依赖
      // [locale] 建立，从 /search 进站再 navigate("/") 后闭包里还是 "/search"，
      // 关闭收藏详情（useBackClose 会 history.back() 触发 popstate）就会误跳回 AI 输入页。
      setDetailMovieId(null);
      setDetailData(null);
      setSourceTmdbId(null);
      setStep(window.location.pathname === "/search" ? "input" : "splash");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [locale]);

  // search debounce
  useEffect(() => {
    const timer = setTimeout(() => {
      if (primaryMovie.title && showPrimaryDropdown) {
        searchMovie(primaryMovie.title, "primary");
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [primaryMovie.title, showPrimaryDropdown]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (secondaryMovie.title && showSecondaryDropdown) {
        searchMovie(secondaryMovie.title, "secondary");
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [secondaryMovie.title, showSecondaryDropdown]);

  // URL param routing (deep links from old /discover/community wall or shared results)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sourceRaw = params.get("from");
    const detailId = params.get("r");
    const sourceTitle = params.get("s");
    const detailSourceTmdbIds = sourceRaw?.split(",").filter(Boolean).map(Number) || [];
    const sourceId = detailSourceTmdbIds[0];

    if (!sourceRaw && !detailId) return;

    if (detailId) {
      if (sourceId) setSourceTmdbId(sourceId);
      setDetailMovieId(detailId);
      // 邮件剧集链接带 &type=tv → 详情按剧集读取（此前固定按 movie 取，剧集打不开）
      setDetailMediaType(params.get("type") === "tv" ? "tv" : "movie");
      if (sourceId) {
        const cached = loadResultsFromCache(sourceId);
        if (cached) {
          setPrimaryMovie(cached.primaryMovie);
          setRecommendations(cached.recommendations || []);
        }
      }
      setStep("detail");
      return;
    }

    // from=... without detail: jump straight to input with the source title pre-filled
    if (sourceTitle) {
      const yearMatch = sourceTitle.match(/(\d{4})$/);
      setPrimaryMovie({
        title: yearMatch ? sourceTitle.slice(0, -5) : sourceTitle,
        year: yearMatch ? yearMatch[1] : "",
      });
    }
    setStep("input");
  }, [setSourceTmdbId, setDetailMovieId, setPrimaryMovie, setRecommendations, setStep]);

  // Init SEO
  useEffect(() => {
    resetSeo(locale);
  }, [locale]);

  // Screenshot capture effect (same as old AppContent)
  useEffect(() => {
    if (!showSaveLayout || !saveContainerRef.current) return;

    (async () => {
      try {
        const el = saveContainerRef.current;
        if (!el) return;
        const imgs = el.querySelectorAll("img");
        await Promise.all(
          Array.from(imgs).map((img) =>
            img.complete ? Promise.resolve() : new Promise((r) => {
              // 5s cap per image — a stalled poster must not hang the save flow
              const done = () => { img.onload = null; img.onerror = null; r(); };
              const timer = setTimeout(done, 5000);
              img.onload = () => { clearTimeout(timer); done(); };
              img.onerror = () => { clearTimeout(timer); done(); };
            })
          )
        );
        await new Promise((r) => setTimeout(r, 150));

        // 截图依赖按需加载（dom-to-image-more + captureDetailImage 不进首屏包）
        const [{ default: domtoimage }, { appendQrFooter }] = await Promise.all([
          import("dom-to-image-more"),
          import("../utils/captureDetailImage"),
        ]);
        const svgDataUrl = await domtoimage.toSvg(el, {
          width: 800,
          height: el.scrollHeight,
          style: { "background-color": "#111111" },
          disableEmbedFonts: true,
          httpTimeout: 10000,
        });

        const img = new Image();
        img.src = svgDataUrl;
        await img.decode();

        const scale = 2;
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth * scale;
        canvas.height = img.naturalHeight * scale;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        // 右下角二维码 + 底部信息栏（与详情卡片图片同款；原有版面一个像素都不动）
        const qrTitle = [primaryMovie?.title, primaryMovie?.year].filter(Boolean).join(" ");
        const qrUrl = sourceTmdbId
          ? `https://bloodyrex.xyz/?from=${sourceTmdbId}&s=${encodeURIComponent(qrTitle)}`
          : "https://bloodyrex.xyz/";
        const finalCanvas = appendQrFooter(canvas, {
          url: qrUrl,
          title: `《${primaryMovie.title}》AI 推荐片单`,
          caption: "扫码打开 Kim's Video",
          baseWidth: 800,
        });
        const blob = await new Promise((resolve) => finalCanvas.toBlob(resolve, "image/png"));
        setSavedPoster({
          blob,
          dataUrl: finalCanvas.toDataURL("image/png"),
          filename: `kims-video-${primaryMovie.title}-recommendations.png`,
        });
        gtag?.("event", "save_poster", { source_title: primaryMovie.title });
      } catch (err) {
        console.error("Save image failed", err);
        setError("保存图片失败: " + err.message);
      } finally {
        setShowSaveLayout(false);
        setIsCapturing(false);
      }
    })();
  }, [showSaveLayout, primaryMovie.title, primaryMovie.year, sourceTmdbId, setShowSaveLayout, setIsCapturing, setError]);

  // Detail data load
  useEffect(() => {
    if (step !== "detail" || !detailMovieId) return;
    setDetailLoading(true);
    let cancelled = false;
    (async () => {
      // 类型纠错：推荐条目的"电影/剧集"标签可能标错（TMDB movie/tv 是两套 id 空间）
      const expected = (recommendations || []).find((r) => String(r.tmdbId) === String(detailMovieId));
      const { data, kind } = await fetchMovieByTmdbIdSmart(detailMovieId, locale, detailMediaType, expected?.title || "");
      if (cancelled) return;
      setDetailData(data || null);
      setDetailLoading(false);
      if (kind !== detailMediaType) setDetailMediaType(kind);
      if (data?.title) {
        gtag?.("event", "view_movie_detail", { movie_title: data.title, movie_id: detailMovieId });
      }
    })();
    return () => { cancelled = true; };
  }, [step, detailMovieId, detailMediaType, setDetailLoading, setDetailData, locale, recommendations]);

  const navigate = useNavigate();
  const goToSplash = () => { navigate("/"); setStep("splash"); };

  return (
    <div className={`min-h-screen text-black selection:bg-[#ffff00] selection:text-black overflow-x-hidden pb-20 locale-${locale} graffiti-bg`}>
      {/* Header (hidden on splash — full-bleed cards) */}
      {step !== "splash" && (
        <header className="relative z-10 flex flex-col items-center py-4 mb-6 bg-black border-b-8 border-[#ff00ff] shadow-[0_8px_0_0_rgba(0,255,255,1)]">
          <div className="flex items-center justify-center cursor-pointer hover:opacity-80 transition-opacity" onClick={goToSplash}>
            <div className="bg-[#ffff00] p-2 border-4 border-black mr-4 transform -rotate-6">
              <span className="text-black transform rotate-90"><Icons.Play /></span>
            </div>
            <h1 className="text-lg sm:text-3xl font-black text-white pixel-font uppercase tracking-widest drop-shadow-[4px_4px_0_#ff00ff] max-sm:whitespace-normal sm:whitespace-nowrap break-words overflow-anywhere leading-tight">
              KIM'S <span className="text-[#00ffff]">VIDEO</span>
            </h1>
          </div>
          <p className="text-gray-500 text-xs pixel-font mt-1 tracking-wider">{t("tagline")}</p>
        </header>
      )}

      <main className="relative z-10 max-w-4xl mx-auto px-2 max-sm:px-3 sm:px-4 md:py-4">
        {step === "splash" && (
          <NewSplash
            onEnterAI={() => {
              navigate("/search");
              setError("");
              setStep("input");
            }}
          />
        )}

        {step === "input" && (
          <>
            <NewInputPage
              primaryMovie={primaryMovie}
              setPrimaryMovie={setPrimaryMovie}
              secondaryMovie={secondaryMovie}
              setSecondaryMovie={setSecondaryMovie}
              primarySuggestions={primarySuggestions}
              secondarySuggestions={secondarySuggestions}
              isSearchingPrimary={isSearchingPrimary}
              isSearchingSecondary={isSearchingSecondary}
              showPrimaryDropdown={showPrimaryDropdown}
              setShowPrimaryDropdown={setShowPrimaryDropdown}
              showSecondaryDropdown={showSecondaryDropdown}
              setShowSecondaryDropdown={setShowSecondaryDropdown}
              error={error}
              onGenerateQuestions={handleGenerateQuestions}
              onSelectMovie={selectMovie}
              onShowInfo={() => setShowInfoModal(true)}
              currentYear={currentYear}
              locale={locale}
            />
          </>
        )}

        {step === "loading_questions" && <Loading step={step} />}
        {step === "qa" && <QAPage questions={questions} currentQIndex={currentQIndex} onAnswer={handleAnswer} />}
        {step === "loading_results" && <Loading step={step} />}
        {step === "results" && (
          <ResultsPage
            recommendations={recommendations}
            primaryMovie={primaryMovie}
            secondaryMovie={secondaryMovie}
            replacingIndexes={replacingIndexes}
            isCapturing={isCapturing}
            onSaveImage={handleSaveImage}
            onShare={handleShare}
            onReplaceOne={replaceOneRecommendation}
            onViewDetail={handleViewDetail}
            onReset={resetApp}
          />
        )}
        {step === "detail" && (
          <MovieDetail
            detailData={detailData}
            detailLoading={detailLoading}
            detailMovieId={detailMovieId}
            detailType={detailMediaType}
            primaryMovie={primaryMovie}
            recommendations={recommendations}
            sourceTmdbId={sourceTmdbId}
            onBackToResults={handleBackToResults}
            onShare={handleDetailShare}
            onReset={resetApp}
          />
        )}
      </main>

      {/* Daily digest subscribe — always visible */}
      <SubscribeSection locale={locale} />

      {/* 语言切换按钮（与其他子页面一致） */}
      <SiteFooter />

      {showSaveLayout && (
        <div ref={saveContainerRef} style={{ position: "fixed", top: "-9999px", left: 0, width: "800px", zIndex: 9999 }}>
          <SaveContent recommendations={recommendations} primaryMovie={primaryMovie} secondaryMovie={secondaryMovie} />
        </div>
      )}

      {showInfoModal && (
        <SplashPage isModal onClose={() => setShowInfoModal(false)} />
      )}
      {savedPoster && <CardImageModal image={savedPoster} locale={locale} onClose={() => setSavedPoster(null)} />}
    </div>
  );
};

export default NewHomePage;
