import { useState, useRef, useCallback } from "react";
import { generateAIContent, verifyMovieTmdbId, repairRecommendationFields, fetchMovieSuggestions } from "../services/api";
import { getAiConfig } from "../services/aiConfig";
import { parseJSON } from "../utils/parseJSON";
import { saveResultsToCache, loadResultsFromCache } from "../utils/cache";
import { addSearch } from "../utils/personalStore";
import { updateUrl } from "../utils/url";
import { injectStructuredData, resetSeo } from "../services/seo";
import {
  buildSearchPrompt,
  searchSchema,
  buildQuestionPrompt,
  questionSchema,
  buildRecommendationPrompt,
  recommendationSchema,
  buildFillPrompt,
  fillSchema,
  buildReplacePrompt,
  replaceSchema,
} from "../services/prompts";
import { useLocale } from "../i18n";

export function useMovieEngine() {
  const [step, setStep] = useState("input");
  const [primaryMovie, setPrimaryMovie] = useState({ title: "", year: "" });
  const [secondaryMovie, setSecondaryMovie] = useState({ title: "", year: "" });

  const [primarySuggestions, setPrimarySuggestions] = useState([]);
  const [secondarySuggestions, setSecondarySuggestions] = useState([]);
  const [isSearchingPrimary, setIsSearchingPrimary] = useState(false);
  const [isSearchingSecondary, setIsSearchingSecondary] = useState(false);
  const [showPrimaryDropdown, setShowPrimaryDropdown] = useState(false);
  const [showSecondaryDropdown, setShowSecondaryDropdown] = useState(false);

  const [questions, setQuestions] = useState([]);
  const [currentQIndex, setCurrentQIndex] = useState(0);
  const [userAnswers, setUserAnswers] = useState([]);

  const [recommendations, setRecommendations] = useState([]);
  const [error, setError] = useState("");

  const [replacingIndexes, setReplacingIndexes] = useState({});
  const [everShownTitles, setEverShownTitles] = useState([]);

  const searchIdRef = useRef(0);
  const [isCapturing, setIsCapturing] = useState(false);
  const [showSaveLayout, setShowSaveLayout] = useState(false);

  const [sourceTmdbId, setSourceTmdbId] = useState(null);
  const [detailMovieId, setDetailMovieId] = useState(null);
  // 详情类型：AI 推荐详情固定 movie；邮件/分享深链带 ?type=tv 时按剧集读取
  const [detailMediaType, setDetailMediaType] = useState("movie");
  const [detailData, setDetailData] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const currentYear = new Date().getFullYear();
  const { t, locale } = useLocale();

  const normalizeQuestion = useCallback((q) => ({
    ...q,
    text: q.text || q.question || "",
  }));

  const searchMovie = useCallback(async (query, type) => {
    const isPrimary = type === "primary";
    const setSuggestions = isPrimary ? setPrimarySuggestions : setSecondarySuggestions;
    const setIsSearching = isPrimary ? setIsSearchingPrimary : setIsSearchingSecondary;
    const setShowDropdown = isPrimary ? setShowPrimaryDropdown : setShowSecondaryDropdown;

    const id = ++searchIdRef.current;

    if (!query || query.trim().length === 0) {
      setSuggestions([]);
      setShowDropdown(false);
      return;
    }
    setIsSearching(true);
    setShowDropdown(true);

    try {
      // ① TMDB 搜索优先（秒回，结果真实）
      let list = await fetchMovieSuggestions(query, locale);

      // ② 兜底：TMDB 搜不到时降级原 AI 联想，功能不退化
      if (!list.length) {
        const responseText = await generateAIContent(
          buildSearchPrompt(query, locale),
          locale === "en"
            ? "You are a movie database search API. Return real movie/TV titles matching the keywords as a JSON array."
            : "你是一个影视数据库查询API，根据关键词联想匹配的真实影视作品名称，以JSON数组返回。",
          searchSchema(locale),
          locale
        );
        const parsedData = parseJSON(responseText);
        list = Array.isArray(parsedData) ? parsedData.filter((item) => item.title) : [];
      }

      if (id !== searchIdRef.current) return;

      setSuggestions(list);
    } catch (error) {
      if (id !== searchIdRef.current) return;
      console.error("Search failed", error);
      setSuggestions([]);
    } finally {
      setIsSearching(false);
    }
  });

  const selectMovie = (movie, type) => {
    // 记录“搜索历史”：只有确定选择的片种（主要/次要）才算一次有效搜索，
    // 避免把输入框里的半截字打进历史。永不抛错。
    if (movie?.title) {
      addSearch({
        scope: "intelligence",
        query: movie.year ? `${movie.title} (${movie.year})` : movie.title,
        tmdbId: movie.tmdbId || null,
      }).catch(() => {});
    }
    if (type === "primary") {
      setPrimaryMovie({ title: movie.title, year: movie.year, tmdbId: movie.tmdbId || null, type: movie.type || "" });
      setShowPrimaryDropdown(false);
    } else {
      setSecondaryMovie({ title: movie.title, year: movie.year, tmdbId: movie.tmdbId || null, type: movie.type || "" });
      setShowSecondaryDropdown(false);
    }
    verifyMovieTmdbId(movie.title, movie.year, locale).then((result) => {
      if (result?.tmdbId) {
        if (type === "primary") {
          setPrimaryMovie((prev) => ({ ...prev, tmdbId: result.tmdbId, type: prev.type || result.type || "" }));
        } else {
          setSecondaryMovie((prev) => ({ ...prev, tmdbId: result.tmdbId, type: prev.type || result.type || "" }));
        }
      }
    });
  };

  const handleGenerateQuestions = async () => {
    if (!primaryMovie.title || !primaryMovie.year) {
      setError(t("error.required"));
      return;
    }
    if (primaryMovie.year < 1895 || primaryMovie.year > currentYear) {
      setError(t("error.year"));
      return;
    }

    setError("");
    setStep("loading_questions");
    // Reset QA state for a fresh session (fixes bug where stale currentQIndex
    // from a previous session caused the QA page to jump to the last question)
    setCurrentQIndex(0);
    setUserAnswers([]);
    setQuestions([]);

    try {
      const responseText = await generateAIContent(
        buildQuestionPrompt(primaryMovie, secondaryMovie, locale),
        locale === "en" ? "You are a professional film and TV recommendation expert. All output must be in English only." : "你是一个专业的影视剧集推荐专家。",
        questionSchema(locale),
        locale
      );
      const parsedData = parseJSON(responseText);
      if (Array.isArray(parsedData)) {
        setQuestions(parsedData.slice(0, 8).map(normalizeQuestion));
        setStep("qa");
      } else if (parsedData.questions && parsedData.questions.length >= 3) {
        const count = parsedData.questionCount || parsedData.questions.length;
        setQuestions(parsedData.questions.slice(0, count).map(normalizeQuestion));
        setStep("qa");
      } else {
        throw new Error(locale === "en" ? "Insufficient questions generated or format error" : "生成的问题数量不足或格式错误");
      }
    } catch (err) {
      setError(t("error.qa_failed") + " " + err.message);
      setStep("input");
    }
  };

  const handleAnswer = async (answerText) => {
    const currentQuestion = questions[currentQIndex];
    const newAnswers = [
      ...userAnswers,
      { question: currentQuestion.text, answer: answerText, feature: currentQuestion.feature },
    ];
    setUserAnswers(newAnswers);

    if (currentQIndex < questions.length - 1) {
      setCurrentQIndex(currentQIndex + 1);
    } else {
      await generateRecommendations(newAnswers);
    }
  };

  const generateRecommendations = async (finalAnswers) => {
    setStep("loading_results");

    const featLabel = locale === "en" ? "Feature dimension" : "特征维度";
    const choiceLabel = locale === "en" ? "User choice" : "用户选择";
    const answersText = finalAnswers.map((a) =>
      `\n${featLabel}: ${a.feature}\n\n${choiceLabel}:\n${a.answer}\n`
    ).join("\n");

    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 1500));
        try {
                  const ai = await getAiConfig();
                  const responseText = await generateAIContent(
                    buildRecommendationPrompt(primaryMovie, secondaryMovie, answersText, locale, ai),
                    locale === "en" ? "You are an insightful film recommendation expert." : "你是一个极具洞察力的专业影视推荐达人。",
                    recommendationSchema(locale, ai),
                    locale
                  );
          const parsedData = parseJSON(responseText);
          const list = parsedData?.recommendations || [];
          if (!Array.isArray(list) || list.length === 0) throw new Error(locale === "en" ? "Failed to generate valid recommendations" : "未能生成有效的推荐列表");

          let recs = await Promise.all(list.map((r) => repairRecommendationFields(r, generateAIContent, locale)));

          const userMovieTitles = [primaryMovie.title, secondaryMovie.title].filter(Boolean);
          const userTmdbIds = [primaryMovie.tmdbId, secondaryMovie.tmdbId].filter(Boolean);
          let finalRecs = recs.filter((r) => {
            if (userMovieTitles.includes(r.title)) return false;
            if (r.tmdbId && userTmdbIds.includes(r.tmdbId)) return false;
            return true;
          });

          const everShownSet = new Set();
          for (const t of userMovieTitles) everShownSet.add(t);
          for (const id of userTmdbIds) everShownSet.add(`tmdb:${id}`);
          for (const r of recs) {
            everShownSet.add(r.title);
            if (r.tmdbId) everShownSet.add(`tmdb:${r.tmdbId}`);
          }
          const everShown = [...everShownSet];

          if (finalRecs.length < 5) {
                      for (let i = finalRecs.length; i < 5; i++) {
                        const excludeStr = everShown.map((t) => `《${t}》`).join("、");
                        try {
                          const fillResult = await generateAIContent(
                            buildFillPrompt(excludeStr, i, locale, ai),
                  locale === "en" ? "You are a strict movie database API. Output JSON only. No explanation. No fabrication." : "你是一个严格的影视数据库查询API。只输出JSON，不解释。不编造。",
                  fillSchema(locale),
                  locale
                );
                const fillData = parseJSON(fillResult);
                const fillMovie = fillData?.recommendations?.[0];
                if (fillMovie && fillMovie.title) {
                  const repaired = await repairRecommendationFields(
                    { ...fillMovie, poster: fillMovie.poster || null, tmdbId: fillMovie.tmdbId || null },
                    generateAIContent,
                    locale
                  );
                  finalRecs.push(repaired);
                  everShown.push(fillMovie.title);
                  if (fillMovie.tmdbId) everShown.push(`tmdb:${fillMovie.tmdbId}`);
                }
              } catch (_) {}
            }
          }

          setRecommendations(finalRecs);
          setEverShownTitles(everShown);
          setStep("results");

          gtag?.("event", "generate_recommendation", {
            source_title: primaryMovie.title,
            source_year: primaryMovie.year,
            rec_count: finalRecs.length,
          });

          if (finalRecs.length > 0) {
            const sourceId = primaryMovie?.tmdbId
              ? Number(primaryMovie.tmdbId)
              : sourceTmdbId || (finalRecs[0]?.tmdbId ? Number(finalRecs[0].tmdbId) : null);
            if (sourceId) {
              if (!sourceTmdbId) setSourceTmdbId(sourceId);
              const urlSourceIds = [sourceId, secondaryMovie?.tmdbId ? Number(secondaryMovie.tmdbId) : null].filter(Boolean);
              updateUrl(urlSourceIds);
              saveResultsToCache(sourceId, { primaryMovie, recommendations: finalRecs });
            }
            injectStructuredData(primaryMovie);
          }

          break;
        } catch (innerErr) {
          if (attempt === 1) throw innerErr;
        }
      }
    } catch (err) {
      setError(t("error.rec_failed") + " " + err.message);
      setStep("qa");
      setCurrentQIndex(questions.length - 1);
      setUserAnswers(userAnswers.slice(0, -1));
    }
  };

  const replaceOneRecommendation = async (index) => {
    if (replacingIndexes[index]) return;
    setReplacingIndexes((prev) => ({ ...prev, [index]: true }));

    const isNiche = index >= 2 && index <= 3;
    const isControversial = index === 4;
    const excludeSet = new Set([
      ...everShownTitles,
      primaryMovie.title,
      ...(secondaryMovie?.title ? [secondaryMovie.title] : []),
      ...(primaryMovie.tmdbId ? [`tmdb:${primaryMovie.tmdbId}`] : []),
      ...(secondaryMovie?.tmdbId ? [`tmdb:${secondaryMovie.tmdbId}`] : []),
    ]);

    const featLabel2 = locale === "en" ? "Feature dimension" : "特征维度";
    const choiceLabel2 = locale === "en" ? "User choice" : "用户选择";
    const answersText = userAnswers.map((a) =>
      `\n${featLabel2}: ${a.feature}\n\n${choiceLabel2}:\n${a.answer}\n`
    ).join("\n");

    let safeRec = null;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const excludeList = [...excludeSet].map((t) => `《${t}》`).join("、");
          const result = await generateAIContent(
            buildReplacePrompt(primaryMovie, secondaryMovie, answersText, excludeList, isNiche, isControversial, locale),
            locale === "en" ? "You are a strict movie database API. Output JSON only. No explanation. No fabrication." : "你是一个严格的影视数据库查询API。只输出JSON，不解释。不编造。",
            replaceSchema(locale),
            locale
          );
          const parsedData = parseJSON(result);
          const rawRec = parsedData?.recommendations?.[0];

          if (!rawRec || !rawRec.title) {
            if (attempt < 2) continue;
            break;
          }

          if (excludeSet.has(rawRec.title) || (rawRec.tmdbId && excludeSet.has(`tmdb:${rawRec.tmdbId}`))) {
            excludeSet.add(rawRec.title);
            if (rawRec.tmdbId) excludeSet.add(`tmdb:${rawRec.tmdbId}`);
            if (attempt < 2) continue;
            break;
          }

          safeRec = {
            title: rawRec.title,
            originalTitle: rawRec.originalTitle || "",
            year: String(rawRec.year || ""),
            director: rawRec.director || "",
            type: rawRec.type || "",
            reason: rawRec.reason || rawRec.description || "",
            matchedTags: rawRec.matchedTags || [],
            doubanKeyword: rawRec.doubanKeyword || rawRec.title,
            poster: rawRec.poster || null,
            tmdbId: rawRec.tmdbId || null,
          };
          break;
        } catch (innerErr) {
          if (attempt < 2) continue;
          throw innerErr;
        }
      }
    } catch (err) {
      console.error("replaceOneRecommendation failed", err);
    }

    if (safeRec) {
      setRecommendations((prev) => {
        const updated = [...prev];
        updated[index] = safeRec;
        return updated;
      });
      setEverShownTitles((prev) => [...prev, safeRec.title, ...(safeRec.tmdbId ? [`tmdb:${safeRec.tmdbId}`] : [])]);
    }

    setReplacingIndexes((prev) => ({ ...prev, [index]: false }));
  };

  const resetApp = () => {
    resetSeo(locale);
    setStep("input");
    setPrimaryMovie({ title: "", year: "" });
    setSecondaryMovie({ title: "", year: "" });
    setQuestions([]);
    setCurrentQIndex(0);
    setUserAnswers([]);
    setRecommendations([]);
    setReplacingIndexes({});
    setEverShownTitles([]);
    setError("");
    setSourceTmdbId(null);
    setDetailMovieId(null);
    setDetailData(null);
    updateUrl(null);
  };

  const handleSaveImage = () => {
    setShowSaveLayout(true);
    setIsCapturing(true);
  };

  const handleViewDetail = (recTmdbId, recType) => {
    if (!recTmdbId) return;
    // 推荐条目的类型来自 AI 文本（"电影" / "剧集"）。以前一律按 movie 取详情，
    // 剧集条目会解析成同 tmdbId 的另一部电影（如 无敌少侠 95557 → The Music Box Kid）。
    const s = String(recType || "");
    const isTv = /剧集|电视剧|连续剧|剧集版|迷你剧|动画剧/i.test(s)
      ? true
      : /电影|短片|Movie|Film/i.test(s)
      ? false
      : /tv\s*series|\btv\b|series/i.test(s);
    const kind = isTv ? "tv" : "movie";
    setDetailMediaType(kind);
    setDetailMovieId(String(recTmdbId));
    setDetailData(null);
    const sourceTmdbIds = [
      sourceTmdbId ? Number(sourceTmdbId) : null,
      secondaryMovie?.tmdbId ? Number(secondaryMovie.tmdbId) : null,
    ].filter(Boolean);
    updateUrl(sourceTmdbIds, recTmdbId, kind);
    setStep("detail");
  };

  // 进入详情页时回到页面顶部：推荐结果页很长，手机上点靠下的「完整资料」，
  // 换页后浏览器保留原滚动位置 → 详情页停在最底部。深链打开详情也走这里。
  useEffect(() => {
    if (step !== "detail") return;
    try {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    } catch (_) {}
  }, [step, detailMovieId]);

  const handleShare = async () => {
    const currentUrl = window.location.href;
    const shareData = {
      title: "Kim's Video",
      text: t("share.text", {
        primary: primaryMovie.title,
        secondary: secondaryMovie.title ? `《${secondaryMovie.title}》` : "",
      }),
      url: currentUrl,
    };
    if (navigator.share) {
      try { await navigator.share(shareData); } catch (_) {}
    } else {
      try {
        await navigator.clipboard.writeText(currentUrl);
        alert(t("share.copied"));
      } catch (_) {
        prompt(t("share.prompt"), "https://bloodyrex.xyz");
      }
    }
  };

  const handleBackToResults = () => {
    const curParams = new URLSearchParams(window.location.search);
    if (curParams.get("discover") === "1") {
      window.location.href = "/wall?type=community";
      return;
    }
    resetSeo(locale);
    const fromParam = curParams.get("from");
    // Only keep real numeric ids — non-numeric sources (e.g. email deep links
    // ?from=digest&r=123) would otherwise map to [NaN] and break the fallback
    const resultSourceIds = (fromParam?.split(",").filter(Boolean).map(Number).filter(Number.isFinite) || []);

    const urlIds = resultSourceIds.length > 0 ? resultSourceIds : [sourceTmdbId].filter(Boolean);
    if (urlIds.length > 0) {
      updateUrl(urlIds);
    } else {
      updateUrl(null);
    }

    setDetailMovieId(null);
    setDetailData(null);
    // Only stay on results when there is actual data — deep links without a
    // generated session (email links, shared links on a fresh device) have no
    // recommendations; sending them to results renders the empty state page.
    if (recommendations?.length > 0) {
      setStep("results");
    } else {
      setStep("input");
      setPrimaryMovie({ title: "", year: "" });
    }
  };

  const handleDetailShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      gtag?.("event", "share_movie", {
        url: window.location.href,
        movie_id: detailMovieId,
      });
      alert(t("share.copied"));
    } catch (_) {
      prompt(t("share.prompt"), window.location.href);
    }
  };

  return {
    // State
    step, setStep,
    primaryMovie, setPrimaryMovie,
    secondaryMovie, setSecondaryMovie,
    primarySuggestions, setPrimarySuggestions,
    secondarySuggestions, setSecondarySuggestions,
    isSearchingPrimary, isSearchingSecondary,
    showPrimaryDropdown, setShowPrimaryDropdown,
    showSecondaryDropdown, setShowSecondaryDropdown,
    questions, setQuestions,
    currentQIndex, setCurrentQIndex,
    userAnswers, setUserAnswers,
    recommendations, setRecommendations,
    error, setError,
    replacingIndexes,
    isCapturing,
    showSaveLayout, setShowSaveLayout,
    everShownTitles, setEverShownTitles,
    sourceTmdbId, setSourceTmdbId,
    detailMovieId, setDetailMovieId,
    detailMediaType, setDetailMediaType,
    detailData, setDetailData,
    detailLoading, setDetailLoading,
    currentYear,

    // Handlers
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
  };
}
