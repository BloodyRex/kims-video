import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { Icons } from "./Icons";
import { useLocale } from "../i18n";
import { adminLogin, adminFetchResults, adminDeleteResult, adminPatchResult, adminSetAuthorization } from "../services/adminApi";
import { fetchMovieByTmdbId } from "../services/api";
import { posterUrl } from "../utils/poster";
import IntelConfigPanel from "./IntelConfigPanel";
import MusicWallAdminPanel from "./MusicWallAdminPanel";

const CATEGORIES = ["科幻", "悬疑", "恐怖", "动画", "战争", "犯罪", "剧情", "奇幻"];
const CATEGORY_EN = {
  科幻: "Sci-Fi", 悬疑: "Mystery", 恐怖: "Horror", 动画: "Animation",
  战争: "War", 犯罪: "Crime", 剧情: "Drama", 奇幻: "Fantasy",
};
const AUTH_STATUS = ["granted", "testing", "pending"];
const AUTH_LABEL = {
  granted: { zh: "已授权", en: "Granted" },
  testing: { zh: "测试中", en: "Testing" },
  pending: { zh: "待授权", en: "Pending" },
};
function adminErrorMessage(msg, locale) {
  const zh = locale !== "en";
  const map = {
    "Invalid password": { zh: "密码错误，请重试", en: "Incorrect password" },
    "Admin not configured": { zh: "后台密码尚未配置", en: "Admin password is not configured" },
    "Invalid JSON": { zh: "请求格式错误", en: "Invalid request" },
    "Unauthorized": { zh: "登录已过期，请重新登录", en: "Session expired — please sign in again" },
    "Connection failed": { zh: "网络连接失败，请重试", en: "Connection failed — please retry" },
    "KV not configured": { zh: "KV 存储尚未配置", en: "KV storage is not configured" },
    "GITHUB_TOKEN not configured": { zh: "GitHub Token 尚未配置", en: "GITHUB_TOKEN is not configured" },
  };
  return map[msg] ? map[msg][zh ? "zh" : "en"] : (msg || (zh ? "操作失败" : "Operation failed"));
}

// 电影节列表不再硬编码：从 /api/festivals.json 的 festivals[] 动态派生（与 /festivals 页同源），
// 新增第 8 届时授权面板会自动出现，无需改前端。字段：slug / name.{zh,en} / authorization。

const LANG_BUTTON_STYLE = {
  fontFamily: "'Press Start 2P', 'Courier New', Courier, monospace",
};

const AdminPage = () => {
  const { locale, toggleLocale } = useLocale();
  const [token, setToken] = useState(() => sessionStorage.getItem("kims_admin_token") || "");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [error, setError] = useState("");
  const [posterMap, setPosterMap] = useState({});
  const [view, setView] = useState("cards"); // "cards" | "config" | "festivals"
  const [authStatus, setAuthStatus] = useState({});
  const [authLoading, setAuthLoading] = useState({});
  const [authError, setAuthError] = useState("");
  const [authMsg, setAuthMsg] = useState("");
  // 电影节列表（Gap 3：动态派生，不再硬编码）+ 首次加载的真实授权状态
  const [festivals, setFestivals] = useState([]);
  const [festivalsLoading, setFestivalsLoading] = useState(false);

  // 从静态 JSON 拉取电影节卡片（slug / name.{zh,en} / authorization）。
  // 与 /festivals 页同源，新增届次无需改前端；失败时静默保持空列表。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setFestivalsLoading(true);
      try {
        const r = await fetch("/api/festivals.json");
        if (!r.ok) return;
        const d = await r.json();
        const list = Array.isArray(d?.festivals) ? d.festivals : [];
        if (cancelled) return;
        setFestivals(list);
        // 用公开卡片里的真实 authorization 预填状态，避免面板一律显示 "pending"
        const seeded = {};
        for (const f of list) if (f.slug && f.authorization) seeded[f.slug] = f.authorization;
        setAuthStatus(prev => ({ ...seeded, ...prev }));
      } catch { /* 保持空列表 */ }
      finally { if (!cancelled) setFestivalsLoading(false); }
    })();
    return () => { cancelled = true; };
  }, []);

  // Lazy-load TMDB posters for cards without uploaded thumbnails (same pattern as DiscoverPage, zero LLM tokens)
  useEffect(() => {
    if (!results.length) return;
    const ids = [...new Set(results.map(r => r.sourceMovies?.[0]?.tmdbId).filter(Boolean))];
    if (!ids.length) return;
    let cancelled = false;
    (async () => {
      const map = {};
      for (let i = 0; i < ids.length; i += 5) {
        const batch = ids.slice(i, i + 5);
        await Promise.allSettled(batch.map(async id => {
          const d = await fetchMovieByTmdbId(id, "zh");
          if (d?.poster && !cancelled) map[id] = d.poster;
        }));
      }
      if (!cancelled) setPosterMap(prev => ({ ...prev, ...map }));
    })();
    return () => { cancelled = true; };
  }, [results]);

  // Fetch results on mount if logged in
  useEffect(() => {
    if (token) fetchCards();
  }, [token]);

  const fetchCards = async () => {
    setLoading(true);
    try {
      const data = await adminFetchResults(token);
      if (data.error === "Unauthorized") {
        sessionStorage.removeItem("kims_admin_token");
        setToken("");
        return;
      }
      setResults(data.results || []);
    } catch (e) {
      setError(locale === "en" ? "Failed to fetch cards" : "加载卡片失败");
    }
    setLoading(false);
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError("");
    setLoading(true);
    try {
      const data = await adminLogin(password);
      if (data.error) { setLoginError(adminErrorMessage(data.error, locale)); return; }
      sessionStorage.setItem("kims_admin_token", data.token);
      setToken(data.token);
      setPassword("");
    } catch { setLoginError(adminErrorMessage("Connection failed", locale)); }
    setLoading(false);
  };

  const handleDelete = async (id) => {
    if (!confirm(locale === "en" ? "Delete this card?" : "确认删除此卡片？")) return;
    try {
      await adminDeleteResult(token, id);
      setResults(prev => prev.filter(r => r.id !== id));
    } catch { setError(locale === "en" ? "Delete failed" : "删除失败"); }
  };

  const handleGenreChange = async (id, newGenre) => {
    try {
      await adminPatchResult(token, id, newGenre);
      setResults(prev => prev.map(r => r.id === id ? { ...r, genre: newGenre } : r));
    } catch { setError(locale === "en" ? "Update failed" : "更新失败"); }
  };

  const handleLogout = () => {
    sessionStorage.removeItem("kims_admin_token");
    setToken("");
    setResults([]);
  };

  const handleSetAuth = async (editionId, newAuth) => {
    setAuthLoading(prev => ({ ...prev, [editionId]: true }));
    setAuthError("");
    setAuthMsg("");
    try {
      const res = await adminSetAuthorization(token, editionId, newAuth);
      if (res.error) {
        setAuthError(adminErrorMessage(res.error, locale));
      } else {
        setAuthStatus(prev => ({ ...prev, [editionId]: newAuth }));
        setAuthMsg(locale === "en"
          ? `Submitted: ${editionId} → ${AUTH_LABEL[newAuth].en}. The workflow updates the data shortly.`
          : `已提交：${editionId} → ${AUTH_LABEL[newAuth].zh}，工作流稍后更新数据。`);
      }
    } catch (e) {
      setAuthError(adminErrorMessage(e.message || "Connection failed", locale));
    }
    setAuthLoading(prev => ({ ...prev, [editionId]: false }));
  };

  // Login screen
  if (!token) {
    return (
      <div className="min-h-screen bg-[#111] flex items-center justify-center p-4">
        <div className="bg-white border-8 border-black p-8 shadow-[16px_16px_0_0_rgba(0,0,0,1)] max-w-sm w-full">
          <div className="flex items-center justify-center gap-3 mb-2">
            <div className="bg-[#ffff00] p-2 border-4 border-black transform -rotate-6">
              <span className="text-black transform rotate-90"><Icons.Play /></span>
            </div>
            <h1 className="text-lg font-black pixel-font uppercase">Admin</h1>
          </div>
          <p className="text-center text-xs text-gray-500 font-bold mb-6">
            {locale === "zh" ? "Kim's Video 后台管理登录" : "Kim's Video admin console"}
          </p>
          <form onSubmit={handleLogin}>
            <label className="block text-xs font-bold mb-2" htmlFor="admin-password">
              {locale === "zh" ? "管理员密码" : "Password"}
            </label>
            <input
              id="admin-password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder={locale === "zh" ? "请输入管理员密码" : "Enter admin password"}
              className="w-full border-4 border-black px-3 py-2 text-sm font-bold mb-3 focus:outline-none focus:bg-[#ffff00]"
              autoFocus
            />
            {loginError && <p className="text-red-600 text-xs font-bold mb-3">{loginError}</p>}
            <button
              type="submit"
              disabled={loading || !password}
              className="w-full bg-[#ff00ff] text-white border-4 border-black py-2.5 text-sm font-black pixel-font uppercase shadow-[4px_4px_0_0_#000] active:translate-y-1 active:shadow-none hover:bg-[#ff40ff] transition-colors disabled:opacity-50"
            >
              {loading ? "..." : (locale === "en" ? "Login" : "登录")}
            </button>
          </form>
          <Link to="/" className="block text-center mt-4 text-xs text-gray-500 hover:text-black transition-colors">
            {locale === "zh" ? "← 返回站点" : "← Back to site"}
          </Link>
        </div>
      </div>
    );
  }

  // Admin dashboard
  return (
    <div className="min-h-screen bg-[#111] text-white pb-20">
      <header className="bg-black border-b-8 border-[#ff00ff] shadow-[0_8px_0_0_rgba(0,255,255,1)]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 max-w-4xl mx-auto">
          <div className="flex items-center gap-3 min-w-0">
            <div className="bg-[#ffff00] p-1.5 border-2 border-black transform -rotate-6 flex-shrink-0">
              <span className="text-black transform rotate-90 text-xs"><Icons.Play /></span>
            </div>
            <h1 className="text-sm sm:text-lg font-black pixel-font uppercase truncate">KIM'S VIDEO <span className="text-[#ff00ff]">ADMIN</span></h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button onClick={toggleLocale} title={locale === "zh" ? "Switch to English" : "切换为中文"} className="w-7 h-7 bg-[#ff00ff] border-2 border-black text-black flex items-center justify-center font-black text-xs" style={LANG_BUTTON_STYLE}>{locale === "zh" ? "En" : "中"}</button>
            <Link to="/" className="text-xs text-gray-400 hover:text-[#ffff00] transition-colors whitespace-nowrap">← {locale === "zh" ? "站点" : "Site"}</Link>
            <button onClick={fetchCards} className="text-xs bg-[#00ffff] text-black border-2 border-black px-2 py-1 font-bold hover:bg-[#40ffff] transition-colors whitespace-nowrap">{locale === "zh" ? "刷新" : "Refresh"}</button>
            <button onClick={handleLogout} className="text-xs bg-red-500 text-white border-2 border-black px-2 py-1 font-bold hover:bg-red-600 transition-colors whitespace-nowrap">{locale === "zh" ? "退出" : "Logout"}</button>
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 py-6">
        {/* Tab switch */}
        <div className="flex flex-wrap gap-2 mb-5">
          <button
            onClick={() => setView("cards")}
            className={`px-4 py-1.5 text-xs font-black border-2 border-black uppercase transition-colors ${view === "cards" ? "bg-[#ffff00] text-black" : "bg-gray-800 text-gray-300 hover:bg-gray-700"}`}
          >
            {locale === "en" ? "Cards" : "卡片管理"}
          </button>
          <button
            onClick={() => setView("config")}
            className={`px-4 py-1.5 text-xs font-black border-2 border-black uppercase transition-colors ${view === "config" ? "bg-[#00ffff] text-black" : "bg-gray-800 text-gray-300 hover:bg-gray-700"}`}
          >
            {locale === "en" ? "Engine Config" : "参数配置"}
          </button>
          <button
            onClick={() => setView("festivals")}
            className={`px-4 py-1.5 text-xs font-black border-2 border-black uppercase transition-colors ${view === "festivals" ? "bg-[#ff00ff] text-black" : "bg-gray-800 text-gray-300 hover:bg-gray-700"}`}
          >
            {locale === "en" ? "Festivals" : "电影节授权"}
          </button>
          <button
            onClick={() => setView("music")}
            className={`px-4 py-1.5 text-xs font-black border-2 border-black uppercase transition-colors ${view === "music" ? "bg-[#ffff00] text-black" : "bg-gray-800 text-gray-300 hover:bg-gray-700"}`}
          >
            {locale === "en" ? "Music Wall" : "音乐墙"}
          </button>
        </div>

        {view === "config" ? (
          <IntelConfigPanel token={token} locale={locale} />
        ) : view === "music" ? (
          <MusicWallAdminPanel token={token} locale={locale} />
        ) : view === "festivals" ? (
          <div className="space-y-4">
            <div className="bg-white text-black border-4 border-black p-4">
              <h2 className="text-sm font-black uppercase mb-3">
                {locale === "en" ? "Festival Authorization" : "电影节授权状态"}
              </h2>
              <p className="text-xs text-gray-600 mb-4 leading-relaxed">
                {locale === "en"
                  ? "Set authorization status for each festival edition. 'granted' = officially authorized, 'testing' = test mode (allowed to publish), 'pending' = not yet authorized. Submitting dispatches a GitHub Actions workflow, so data updates shortly."
                  : "为每个电影节届次设置授权状态：已授权 = 已获正式授权，测试中 = 测试模式（允许发布），待授权 = 尚未授权。提交后会触发 GitHub Actions 工作流，稍后更新数据。"}
              </p>
              {authError && (
                <div className="bg-red-500 border-2 border-black p-2 text-white text-xs font-bold mb-3">{authError}</div>
              )}
              {authMsg && (
                <div className="bg-[#00ff88] border-2 border-black p-2 text-black text-xs font-bold mb-3">{authMsg}</div>
              )}
              <div className="space-y-2">
                {festivalsLoading && !festivals.length && (
                  <p className="text-xs text-gray-500 py-2">Loading...</p>
                )}
                {!festivalsLoading && !festivals.length && (
                  <p className="text-xs text-gray-500 py-2">
                    {locale === "en" ? "No festivals available." : "暂无电影节数据。"}
                  </p>
                )}
                {festivals.map(f => {
                  const id = f.slug;
                  const current = authStatus[id] || f.authorization || "pending";
                  const label = f.name ? (f.name[locale === "en" ? "en" : "zh"] || f.name.en || id) : id;
                  return (
                    <div key={id} className="flex flex-wrap items-center justify-between gap-2 border-2 border-black p-2 bg-gray-50">
                      <div className="min-w-0">
                        <span className="text-xs font-bold">{label}</span>
                        <span className="text-xs text-gray-500 ml-2">{id}</span>
                      </div>
                      <div className="flex flex-shrink-0 gap-1">
                        {AUTH_STATUS.map(status => (
                          <button
                            key={status}
                            type="button"
                            title={status}
                            aria-pressed={current === status}
                            onClick={() => handleSetAuth(id, status)}
                            disabled={authLoading[id]}
                            className={`text-xs font-bold whitespace-nowrap border-2 border-black px-2 py-1 transition-colors ${
                              current === status
                                ? status === "granted" ? "bg-green-500 text-white" : status === "testing" ? "bg-[#ffff00] text-black" : "bg-gray-400 text-white"
                                : "bg-white text-gray-600 hover:bg-gray-100"
                            } disabled:opacity-50`}
                          >
                            {locale === "en" ? AUTH_LABEL[status].en : AUTH_LABEL[status].zh}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
        <>
        <p className="text-xs text-gray-400 mb-3 leading-relaxed">
          {locale === "en"
            ? "Community Wall cards submitted by users: adjust a card's genre or remove inappropriate content."
            : "社区墙用户提交的推荐卡片：可调整题材分类，或删除不合适的内容。"}
        </p>
        {error && <div className="bg-red-500 border-4 border-black p-3 text-white font-bold text-sm mb-4">{error}</div>}

        <div className="text-sm text-gray-400 mb-4">
          {locale === "en" ? `${results.length} cards` : `共 ${results.length} 张卡片`}
        </div>

        {loading && <p className="text-center text-gray-500 py-8">{locale === "en" ? "Loading..." : "加载中..."}</p>}

        {!loading && results.length === 0 && (
          <div className="border-2 border-dashed border-gray-700 p-8 text-center text-xs text-gray-400">
            {locale === "en" ? "No community cards yet." : "暂无社区卡片。"}
          </div>
        )}

        <div className="space-y-3">
          {results.map((r) => {
            const src1 = r.sourceMovies?.[0];
            return (
              <div key={r.id} className="bg-white text-black border-4 border-black p-4 flex flex-col sm:flex-row gap-4">
                {/* Thumbnail / poster */}
                <div className="flex-shrink-0">
                  {(() => {
                    const src = r.sourceMovies?.[0];
                    const poster = r.thumbnail || (src?.tmdbId ? posterMap[src.tmdbId] : null);
                    return poster ? (
                      <img src={posterUrl(poster)} alt="Poster" className="w-24 h-auto border-2 border-black object-cover" loading="lazy" />
                    ) : (
                      <div className="w-24 h-36 bg-gray-300 border-2 border-black flex items-center justify-center text-xs font-bold text-gray-500">{locale === "en" ? "NO IMG" : "无图"}</div>
                    );
                  })()}
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 mb-2">
                    <span className="font-black text-sm">
                      {src1?.title || "?"}{src1?.year ? ` (${src1.year})` : ""}
                    </span>
                    <span className="text-xs text-gray-500">
                      {locale === "en" ? "by " : "来自 "}<span className="font-bold">{r.contributorName || (locale === "en" ? "Anonymous" : "匿名")}</span>
                    </span>
                    <span className="text-xs text-gray-400">
                      {new Date(r.createdAt).toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US")}
                    </span>
                    <span className="text-xs text-[#ff00ff] font-bold">♥ {r.likes || 0}</span>
                  </div>
                  <div className="text-xs text-gray-600 mb-2 line-clamp-1">
                    {(r.recommendations || []).map(rec => rec.title).join(", ")}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-col sm:flex-row gap-2 flex-shrink-0 items-start sm:items-end">
                  <select
                    value={r.genre || "剧情"}
                    aria-label={locale === "en" ? "Card genre" : "卡片分类"}
                    onChange={e => handleGenreChange(r.id, e.target.value)}
                    className="text-xs font-bold border-2 border-black px-2 py-1 bg-[#ffff00] cursor-pointer"
                  >
                    {CATEGORIES.map(g => <option key={g} value={g}>{locale === "en" ? (CATEGORY_EN[g] || g) : g}</option>)}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleDelete(r.id)}
                    className="text-xs font-bold border-2 border-black px-3 py-1 bg-red-500 text-white hover:bg-red-600 transition-colors"
                  >
                    {locale === "en" ? "Delete" : "删除"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        </>
        )}
    </div>
    </div>
  );
};

export default AdminPage;