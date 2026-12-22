import React, { useEffect, useMemo, useState } from "react";
import { adminFetchMusicWallState, adminPatchMusicWallState } from "../services/adminApi";
import {
  MUSIC_WALL_SOURCES,
  MUSIC_GENRE_KEYWORDS,
  MUSIC_THEME_KEYWORDS,
  MUSIC_THEME_LABEL,
  WORK_TYPE_IDS,
  WORK_TYPE_LABEL,
} from "../../config/music-wall.config.js";

const PREFS = [
  { key: "artists", zh: "艺人", en: "Artists" },
  { key: "genres", zh: "音乐风格", en: "Genres" },
  { key: "types", zh: "作品类型", en: "Work Types" },
  { key: "themes", zh: "主题与内容", en: "Themes" },
];
const THEME_ZH = {
  film: "电影", animation: "动画", game: "游戏", festival: "节日", anniversary: "纪念/再版",
  collaboration: "跨界合作", concept: "概念企划", live: "现场", soundtrack: "原声带",
};
const EMPTY_MANUAL = {
  title: "", artist: "", workType: "album", releaseDate: "", genres: "", themes: "",
  cover: "", url: "", note: "", sourceName: "Manual",
};

function fmtTime(iso, locale) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale === "en" ? "en-US" : "zh-CN", { timeZone: "Asia/Shanghai" });
}

export default function MusicWallAdminPanel({ token, locale }) {
  const zh = locale === "zh";
  const [state, setState] = useState(null);
  const [base, setBase] = useState(null);
  const [sourcesDoc, setSourcesDoc] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [drafts, setDrafts] = useState({ artists: "", genres: "", types: "", themes: "" });
  const [workSearch, setWorkSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [manual, setManual] = useState(EMPTY_MANUAL);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true); setError("");
      const [sRes, bRes, srcRes] = await Promise.allSettled([
        adminFetchMusicWallState(token),
        fetch("/api/music-wall.json").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/music-wall-sources.json").then((r) => (r.ok ? r.json() : null)),
      ]);
      if (cancelled) return;
      if (sRes.status === "fulfilled" && sRes.value && !sRes.value.error) setState(sRes.value);
      else setError(sRes.status === "fulfilled" ? (sRes.value?.error || "Failed to load Music Wall admin state") : "Failed to load Music Wall admin state");
      if (bRes.status === "fulfilled") setBase(bRes.value);
      if (srcRes.status === "fulfilled") setSourcesDoc(srcRes.value);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [token]);

  const save = async (patch, okMsg) => {
    setSaving(true); setError(""); setMsg("");
    try {
      const res = await adminPatchMusicWallState(token, patch);
      if (res?.error) throw new Error(res.error);
      setState(res);
      setMsg(okMsg || (zh ? "已保存" : "Saved"));
      setTimeout(() => setMsg(""), 2500);
    } catch (e) {
      setError(e.message || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const prefs = state?.preferences || { artists: [], genres: [], types: [], themes: [] };
  const overrides = state?.overrides || { works: {}, manualWorks: [] };
  const ovWorks = overrides.works || {};
  const manualWorks = overrides.manualWorks || [];
  const sourcesCfg = state?.sources || {};

  const suggestions = useMemo(() => {
    const artists = [...new Set((base?.works || []).map((w) => w.artist).filter(Boolean))].sort();
    const themeKeys = Object.keys(MUSIC_THEME_KEYWORDS);
    return {
      artists,
      genres: Object.keys(MUSIC_GENRE_KEYWORDS),
      types: WORK_TYPE_IDS.map((id) => WORK_TYPE_LABEL[id]?.zh || id),
      themes: [...new Set([...themeKeys, ...themeKeys.map((k) => THEME_ZH[k] || k)])],
    };
  }, [base]);

  // Store canonical IDs: themes must be keys (film/game/...) to match work.themes,
  // work types canonicalised to album/ep/... — accept both labels and keys as input.
  const normalizePref = (key, input) => {
    const s = String(input || "").trim();
    if (!s) return "";
    const lower = s.toLowerCase();
    if (key === "themes") {
      const hit = Object.entries(THEME_ZH).find(([k, label]) =>
        k === lower || String(label).toLowerCase() === lower ||
        (MUSIC_THEME_LABEL[k]?.zh || "").toLowerCase() === lower ||
        (MUSIC_THEME_LABEL[k]?.en || "").toLowerCase() === lower
      );
      return hit ? hit[0] : s;
    }
    if (key === "types") {
      const hit = WORK_TYPE_IDS.find((id) =>
        id === lower || (WORK_TYPE_LABEL[id]?.zh || "").toLowerCase() === lower || (WORK_TYPE_LABEL[id]?.en || "").toLowerCase() === lower
      );
      return hit || s;
    }
    return s;
  };

  const addPref = (key) => {
    const raw = normalizePref(key, drafts[key]);
    if (!raw) return;
    const next = [...new Set([...(prefs[key] || []), raw])];
    setDrafts((d) => ({ ...d, [key]: "" }));
    save({ preferences: { [key]: next } }, zh ? `已添加偏好：${raw}` : `Preference added: ${raw}`);
  };
  const removePref = (key, val) => {
    const next = (prefs[key] || []).filter((x) => x !== val);
    save({ preferences: { [key]: next } }, zh ? `已移除偏好：${val}` : `Preference removed: ${val}`);
  };
  const toggleSource = (id) => {
    const cur = sourcesCfg[id]?.enabled !== false;
    save({ sources: { ...sourcesCfg, [id]: { ...(sourcesCfg[id] || {}), enabled: !cur } } }, zh ? `信息源 ${id} 已${cur ? "停用" : "启用"}` : `Source ${id} ${cur ? "disabled" : "enabled"}`);
  };
  const patchWork = (id, changes) => {
    const prev = ovWorks[id] || {};
    const next = { ...prev, ...changes };
    for (const k of Object.keys(next)) {
      if (next[k] === false || next[k] === "" || (Array.isArray(next[k]) && !next[k].length)) delete next[k];
    }
    save({ overrides: { works: { ...ovWorks, [id]: next }, manualWorks } }, zh ? "作品设置已保存" : "Work override saved");
  };
  const addManual = () => {
    if (!manual.title.trim()) return;
    const item = {
      ...manual,
      id: `manual-${Date.now().toString(36)}`,
      genres: manual.genres.split(",").map((s) => s.trim()).filter(Boolean),
      themes: manual.themes.split(",").map((s) => s.trim()).filter(Boolean),
    };
    setManual(EMPTY_MANUAL);
    save({ overrides: { works: ovWorks, manualWorks: [...manualWorks, item] } }, zh ? "已手动加入作品" : "Manual work added");
  };
  const removeManual = (id) => {
    if (!confirm(zh ? "确认移除这部手动作品？" : "Remove this manual work?")) return;
    save({ overrides: { works: ovWorks, manualWorks: manualWorks.filter((m) => m.id !== id) } }, zh ? "已移除手动作品" : "Manual work removed");
  };

  const autoWorks = useMemo(() => {
    const q = workSearch.trim().toLowerCase();
    const list = [...(base?.works || [])].sort((a, b) => String(b.firstSeen || "").localeCompare(String(a.firstSeen || "")));
    if (!q) return list;
    return list.filter((w) => `${w.title} ${w.artist} ${(w.autoTags || []).join(" ")}`.toLowerCase().includes(q));
  }, [base, workSearch]);

  const selected = useMemo(() => {
    if (!selectedId) return null;
    return autoWorks.find((w) => w.id === selectedId) || manualWorks.find((w) => w.id === selectedId) || null;
  }, [selectedId, autoWorks, manualWorks]);

  if (loading) return <p className="text-center text-gray-400 py-8 text-xs">{zh ? "加载中..." : "Loading..."}</p>;
  if (!state) return <div className="bg-red-500 border-2 border-black p-3 text-white text-xs font-bold">{error || "Failed to load"}</div>;

  const selOverride = ovWorks[selectedId] || {};
  const selManual = manualWorks.find((m) => m.id === selectedId) || null;
  const selHidden = selOverride.hidden === true || selOverride.status === "hidden";
  const selPinned = selOverride.pinned === true;
  const selFeatured = selOverride.featured === true || selOverride.status === "featured";
  const selTags = selOverride.manualTags || [];

  return (
    <div className="space-y-5 text-white">
      {(error || msg) && (
        <div className={`border-2 border-black p-2 text-xs font-bold ${error ? "bg-red-500 text-white" : "bg-[#00ff88] text-black"}`}>
          {error || msg}{saving ? " …" : ""}
        </div>
      )}

      <section className="bg-white text-black border-4 border-black p-4">
        <h2 className="text-sm font-black uppercase mb-1">{zh ? "四类个人偏好（站点级）" : "Four preference categories (site-wide)"}</h2>
        <p className="text-[11px] text-gray-600 mb-4">{zh ? "偏好只影响音乐墙的排序与推荐权重，不会完全屏蔽其他内容；每项可随时新增/移除。" : "Preferences only adjust Music Wall ranking weights; they never hide all other content. Every option can be added or removed."}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {PREFS.map((p) => (
            <div key={p.key} className="border-2 border-black bg-gray-50 p-3">
              <div className="text-xs font-black mb-2">{zh ? p.zh : p.en}</div>
              <div className="flex flex-wrap gap-1.5 mb-2 min-h-[26px]">
                {(prefs[p.key] || []).map((val) => (
                  <span key={val} className="inline-flex items-center gap-1 text-[10px] font-bold bg-black text-white px-2 py-0.5 border border-black">
                    {p.key === "types"
                      ? (WORK_TYPE_LABEL[val]?.[zh ? "zh" : "en"] || val)
                      : p.key === "themes"
                        ? (zh ? (THEME_ZH[val] || MUSIC_THEME_LABEL[val]?.zh || val) : (MUSIC_THEME_LABEL[val]?.en || val))
                        : val}
                    <button type="button" onClick={() => removePref(p.key, val)} className="text-[#ff00ff] hover:text-white font-black" aria-label={zh ? `移除 ${val}` : `Remove ${val}`}>×</button>
                  </span>
                ))}
                {!(prefs[p.key] || []).length && <span className="text-[10px] text-gray-400">{zh ? "暂无（点击下方添加）" : "None yet"}</span>}
              </div>
              <div className="flex gap-1.5">
                <input
                  list={`mw-sugg-${p.key}`}
                  value={drafts[p.key]}
                  onChange={(e) => setDrafts((d) => ({ ...d, [p.key]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addPref(p.key); } }}
                  placeholder={zh ? `输入或选择${p.zh}` : `Add ${p.en}`}
                  className="flex-1 min-w-0 text-xs font-bold border-2 border-black px-2 py-1 bg-white"
                />
                <datalist id={`mw-sugg-${p.key}`}>
                  {(suggestions[p.key] || []).map((s) => <option key={s} value={s} />)}
                </datalist>
                <button type="button" onClick={() => addPref(p.key)} disabled={saving}
                  className="text-xs font-black border-2 border-black px-2 py-1 bg-[#ffff00] text-black hover:bg-[#ffff66] disabled:opacity-40">
                  {zh ? "添加" : "Add"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-white text-black border-4 border-black p-4">
        <h2 className="text-sm font-black uppercase mb-3">{zh ? "信息源采集状态" : "Source collection status"}</h2>
        <div className="space-y-2">
          {MUSIC_WALL_SOURCES.map((s) => {
            const info = sourcesDoc?.sources?.[s.id];
            const enabled = sourcesCfg[s.id]?.enabled !== false;
            const status = info?.status || "unknown";
            return (
              <div key={s.id} className="border-2 border-black p-2.5 bg-gray-50 flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-black">{s.name} <span className="text-gray-500 font-mono">({s.id})</span></div>
                  <div className="text-[10px] text-gray-600 mt-0.5">
                    <span className={status === "ok" ? "text-green-700 font-black" : "text-orange-700 font-black"}>{status.toUpperCase()}</span>
                    {" · "}{zh ? "最近尝试" : "last attempt"}: {fmtTime(info?.lastAttemptAt, locale)}
                    {" · "}{zh ? "最近成功" : "last success"}: {fmtTime(info?.lastSuccessAt, locale)}
                    {" · "}{zh ? "本次采集" : "items"}: {info?.itemCount ?? 0}
                    {" · "}{zh ? "累计作品" : "total works"}: {info?.totalWorks ?? info?.workCount ?? 0}
                  </div>
                  {info?.errors?.length ? <div className="text-[10px] text-red-600 font-bold mt-1 break-words">{info.errors[0].slice(0, 200)}</div> : null}
                </div>
                <button type="button" onClick={() => toggleSource(s.id)} disabled={saving}
                  className={`text-xs font-black border-2 border-black px-2.5 py-1 shadow-[2px_2px_0_0_#000] disabled:opacity-40 ${enabled ? "bg-[#00ff88] text-black" : "bg-gray-300 text-gray-700"}`}>
                  {enabled ? (zh ? "已启用（点击停用）" : "Enabled (click to disable)") : (zh ? "已停用（点击启用）" : "Disabled (click to enable)")}
                </button>
              </div>
            );
          })}
        </div>
        {(sourcesDoc?.failures || []).length > 0 && (
          <div className="mt-3">
            <div className="text-xs font-black mb-1">{zh ? "最近采集失败记录" : "Recent failures"}</div>
            <div className="max-h-32 overflow-y-auto space-y-1">
              {(sourcesDoc.failures || []).slice(-8).reverse().map((f, i) => (
                <div key={i} className="text-[10px] text-red-700 bg-red-50 border border-red-300 p-1.5 break-words">
                  {fmtTime(f.at, locale)} · {f.source} · {Array.isArray(f.errors) ? f.errors.join(" | ").slice(0, 220) : String(f.errors || "")}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="bg-white text-black border-4 border-black p-4">
        <h2 className="text-sm font-black uppercase mb-1">{zh ? "作品管理（人工覆盖层，独立于自动采集）" : "Work management (manual overlay, separate from auto data)"}</h2>
        <p className="text-[11px] text-gray-600 mb-2">
          {zh ? "排除、置顶、重点推荐、人工标签与手动加入均写入 KV，不会被每日自动更新覆盖。" : "Hidden / pinned / featured / manual tags / manual works are stored in KV and survive daily auto updates."}
        </p>
        <div className="text-[11px] text-gray-600 mb-2">
          {zh
            ? `自动采集 ${base?.works?.length || 0} 部 · 手动 ${manualWorks.length} 部 · 当前筛选 ${autoWorks.length} 部`
            : `Auto ${base?.works?.length || 0} · Manual ${manualWorks.length} · Matching ${autoWorks.length}`}
        </div>
        <input value={workSearch} onChange={(e) => setWorkSearch(e.target.value)}
          placeholder={zh ? "搜索作品名 / 艺人 / 标签..." : "Search title / artist / tags..."}
          className="w-full border-2 border-black px-2 py-1.5 text-xs font-bold mb-2" />
        <div className="max-h-64 overflow-y-auto border-2 border-black divide-y divide-gray-200 mb-3">
          {manualWorks.map((m) => (
            <button key={m.id} type="button" onClick={() => { setSelectedId(m.id); setTagDraft(""); setNoteDraft(m.note || ""); }}
              className={`w-full text-left px-2 py-1.5 text-xs hover:bg-yellow-50 ${selectedId === m.id ? "bg-yellow-100" : "bg-white"}`}>
              <span className="font-black">{m.title}</span> <span className="text-gray-600">{m.artist}</span>
              <span className="ml-1 text-[9px] px-1 bg-[#ff00ff] text-black font-black">MANUAL</span>
              {m.id === selectedId && <span className="ml-1 text-[9px] text-gray-500">selected</span>}
            </button>
          ))}
          {autoWorks.slice(0, 300).map((w) => {
            const ov = ovWorks[w.id] || {};
            const flags = [
              ov.hidden === true || ov.status === "hidden" ? "HIDDEN" : "",
              ov.pinned === true ? "PIN" : "",
              ov.featured === true || ov.status === "featured" ? "FEATURE" : "",
            ].filter(Boolean).join(" ");
            return (
              <button key={w.id} type="button" onClick={() => { setSelectedId(w.id); setTagDraft(""); setNoteDraft(ov.note || ""); }}
                className={`w-full text-left px-2 py-1.5 text-xs hover:bg-yellow-50 ${selectedId === w.id ? "bg-yellow-100" : "bg-white"}`}>
                <span className="font-black">{w.title}</span> <span className="text-gray-600">{w.artist}</span>
                <span className="ml-1 text-[9px] text-gray-500">{(w.sources || []).map((s) => s.source).join("/")}</span>
                {flags && <span className="ml-1 text-[9px] font-black text-[#ff00ff]">{flags}</span>}
              </button>
            );
          })}
          {!autoWorks.length && !manualWorks.length && <p className="p-3 text-xs text-gray-500">{zh ? "暂无作品" : "No works"}</p>}
        </div>

        {selected && (
          <div className="border-2 border-black bg-gray-50 p-3 mb-4 space-y-2">
            <div className="text-xs font-black">{selected.title} <span className="text-gray-600">— {selected.artist || "?"}</span></div>
            <div className="text-[10px] text-gray-600">
              AUTO: {(selected.autoTags || []).join(", ") || "—"} · SOURCE: {(selected.sourceTags || []).slice(0, 4).join(", ") || "—"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => patchWork(selectedId, { hidden: !selHidden })} disabled={saving}
                className={`text-[10px] font-black px-2 py-1 border-2 border-black ${selHidden ? "bg-red-500 text-white" : "bg-white"}`}>{selHidden ? (zh ? "已排除（点击恢复）" : "Hidden (restore)") : (zh ? "排除作品" : "Hide")}</button>
              <button type="button" onClick={() => patchWork(selectedId, { pinned: !selPinned })} disabled={saving}
                className={`text-[10px] font-black px-2 py-1 border-2 border-black ${selPinned ? "bg-[#ff00ff] text-white" : "bg-white"}`}>{selPinned ? (zh ? "已置顶（取消）" : "Pinned (undo)") : (zh ? "置顶" : "Pin")}</button>
              <button type="button" onClick={() => patchWork(selectedId, { featured: !selFeatured })} disabled={saving}
                className={`text-[10px] font-black px-2 py-1 border-2 border-black ${selFeatured ? "bg-[#ffff00]" : "bg-white"}`}>{selFeatured ? (zh ? "重点推荐（取消）" : "Featured (undo)") : (zh ? "重点推荐" : "Feature")}</button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-black">{zh ? "人工标签" : "Manual tags"}:</span>
              {selTags.map((t) => (
                <span key={t} className="text-[10px] px-1.5 py-0.5 bg-[#ff00ff] text-black font-black border border-black">
                  {t} <button type="button" onClick={() => patchWork(selectedId, { manualTags: selTags.filter((x) => x !== t) })}>×</button>
                </span>
              ))}
              <input value={tagDraft} onChange={(e) => setTagDraft(e.target.value)}
                placeholder={zh ? "新增人工标签" : "add tag"}
                className="text-[10px] border-2 border-black px-1.5 py-0.5 w-28" />
              <button type="button" onClick={() => { const t = tagDraft.trim(); if (!t) return; patchWork(selectedId, { manualTags: [...new Set([...selTags, t])] }); setTagDraft(""); }} disabled={saving}
                className="text-[10px] font-black px-2 py-0.5 border-2 border-black bg-black text-white">{zh ? "加标签" : "Add"}</button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select value={selOverride.status || (selHidden ? "hidden" : selFeatured ? "featured" : "normal")}
                onChange={(e) => patchWork(selectedId, { status: e.target.value })} disabled={saving}
                className="text-[10px] font-bold border-2 border-black px-1.5 py-1 bg-white">
                <option value="normal">{zh ? "普通推荐" : "Normal"}</option>
                <option value="featured">{zh ? "重点推荐" : "Featured"}</option>
                <option value="hidden">{zh ? "隐藏/排除" : "Hidden"}</option>
              </select>
              <input value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder={zh ? "人工备注" : "manual note"}
                className="flex-1 min-w-[120px] text-[10px] border-2 border-black px-1.5 py-1" />
              <button type="button" onClick={() => patchWork(selectedId, { note: noteDraft.trim() })} disabled={saving}
                className="text-[10px] font-black px-2 py-1 border-2 border-black bg-white">{zh ? "保存备注" : "Save note"}</button>
              {selManual && (
                <button type="button" onClick={() => { removeManual(selManual.id); setSelectedId(""); }} disabled={saving}
                  className="text-[10px] font-black px-2 py-1 border-2 border-black bg-red-500 text-white">{zh ? "移除手动作品" : "Remove manual work"}</button>
              )}
            </div>
          </div>
        )}

        <div className="border-2 border-black bg-[#f7f7f7] p-3">
          <div className="text-xs font-black mb-2">{zh ? "手动加入作品" : "Add work manually"}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {[
              ["title", zh ? "作品名 *" : "Title *"], ["artist", zh ? "艺人" : "Artist"],
              ["releaseDate", "YYYY-MM-DD"], ["cover", "Cover URL"], ["url", "Source URL"],
              ["note", zh ? "推荐备注" : "Note"],
            ].map(([field, ph]) => (
              <input key={field} value={manual[field]} onChange={(e) => setManual((m) => ({ ...m, [field]: e.target.value }))}
                placeholder={ph} className="text-[11px] border-2 border-black px-2 py-1 bg-white min-w-0" />
            ))}
            <select value={manual.workType} onChange={(e) => setManual((m) => ({ ...m, workType: e.target.value }))}
              className="text-[11px] border-2 border-black px-2 py-1 bg-white">
              {WORK_TYPE_IDS.map((id) => <option key={id} value={id}>{WORK_TYPE_LABEL[id]?.zh || id}</option>)}
            </select>
            <input value={manual.genres} onChange={(e) => setManual((m) => ({ ...m, genres: e.target.value }))}
              placeholder={zh ? "风格（逗号分隔）" : "Genres (comma)"} className="text-[11px] border-2 border-black px-2 py-1 bg-white min-w-0" />
            <input value={manual.themes} onChange={(e) => setManual((m) => ({ ...m, themes: e.target.value }))}
              placeholder={zh ? "主题（逗号分隔，如 film,game）" : "Themes (comma)"} className="text-[11px] border-2 border-black px-2 py-1 bg-white min-w-0" />
          </div>
          <button type="button" onClick={addManual} disabled={saving || !manual.title.trim()}
            className="mt-2 text-xs font-black border-2 border-black px-3 py-1 bg-[#ffff00] text-black shadow-[2px_2px_0_0_#000] disabled:opacity-40">
            {zh ? "+ 加入作品" : "+ Add work"}
          </button>
        </div>
      </section>
    </div>
  );
}
