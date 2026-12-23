import React from "react";

/**
 * Editorial source records for movie / TV detail cards — visual copy of the
 * Music Wall detail section (`MusicWallDetailView` source records).
 * Movie/TV cards carry `rssSources` from the RSS recommendation pipeline;
 * TMDB-only cards show a short transparent note instead of faking a record.
 */
const KIND_LABEL = {
  review: { zh: "影评", en: "REVIEW" },
  criticism: { zh: "评论", en: "CRITICISM" },
  trailer: { zh: "预告片", en: "TRAILER" },
  premiere: { zh: "定档", en: "PREMIERE" },
  feature: { zh: "专题", en: "FEATURE" },
};

export default function SourceRecords({ sources = [], locale = "zh" }) {
  const zh = locale === "zh";
  const list = Array.isArray(sources) ? sources.filter(Boolean) : [];
  return (
    <div className="space-y-3 pt-2 border-t-4 border-black">
      <h3 className="text-sm font-black uppercase bg-black text-[#00ffff] inline-block px-3 py-1 border-2 border-black">
        {zh ? `推荐来源记录（${list.length}）` : `SOURCE RECORDS (${list.length})`}
      </h3>
      {list.length === 0 ? (
        <p className="text-[11px] text-gray-500 font-bold leading-relaxed">
          {zh
            ? "本作品来自 TMDB 推荐片单，暂无外部编辑来源记录。"
            : "From TMDB editorial lists — no external editorial source records yet."}
        </p>
      ) : list.map((s, i) => {
        const kind = KIND_LABEL[String(s.kind || "").toLowerCase()];
        const category = s.sourceCategory || (kind ? kind[locale === "zh" ? "zh" : "en"] : (s.kind || "—"));
        const date = s.publishedAt ? String(s.publishedAt).slice(0, 10) : "";
        return (
          <div key={`${s.sourceId || s.source || "src"}-${s.url || ""}-${i}`} className="border-2 border-black bg-[#f7f7f7] p-3">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="text-[10px] font-black px-1.5 py-0.5 bg-black text-white">
                {s.sourceName || s.source || s.sourceId || "—"}
              </span>
              <span className="text-[9px] font-black px-1.5 py-0.5 bg-[#ffff00] text-black border border-black">
                {category}
              </span>
              <span className="text-[10px] text-gray-500 font-bold">
                {date}{s.author ? ` · ${s.author}` : ""}
              </span>
            </div>
            {s.articleTitle && (s.url ? (
              <a href={s.url} target="_blank" rel="noopener noreferrer"
                className="text-xs font-black text-black hover:text-[#ff00ff] underline break-words">
                {s.articleTitle} ↗
              </a>
            ) : (
              <span className="text-xs font-black text-black">{s.articleTitle}</span>
            ))}
            {s.excerpt && <p className="text-[11px] text-gray-600 leading-relaxed mt-1">{s.excerpt}</p>}
          </div>
        );
      })}
    </div>
  );
}
