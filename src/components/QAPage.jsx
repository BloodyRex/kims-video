import React, { useEffect, useState } from "react";
import { useLocale } from "../i18n";

/**
 * QAPage — AI 推荐问答页。
 *
 * 题型：
 *  - simple（快速扫描）：三选一横排按钮，点一下直接进下一题。
 *  - deep（深度探测）：**多选**（Rex 2026-12-17）——选项带勾选框，可勾多个，
 *    「无所谓」与其他选项互斥；勾完点「确认」提交，答案按选项原始顺序用「、」拼接。
 */
const QAPage = ({ questions, currentQIndex, onAnswer }) => {
  const { locale } = useLocale();
  // 防御：索引越界时回落到第一题，避免 undefined 崩溃（正常流程由 engine 重置索引）
  const idx = questions.length ? Math.min(Math.max(currentQIndex, 0), questions.length - 1) : 0;
  const currentQ = questions[idx] || { text: "", options: [] };
  const progress = (idx / questions.length) * 100;
  const isSimple = !currentQ.type || currentQ.type === "simple";

  const [selected, setSelected] = useState([]);
  // 换题即清空勾选
  useEffect(() => {
    setSelected([]);
  }, [idx, questions]);

  const displayLabels = currentQ.options?.length > 0
    ? [...currentQ.options]
    : isSimple
      ? locale === "en" ? ["Yes", "Doesn't matter", "No"] : ["是", "无所谓", "否"]
      : locale === "en"
        ? ["Strongly agree", "Somewhat agree", "Neutral", "Somewhat disagree", "Strongly disagree"]
        : ["完全认同", "比较认同", "中立/无感", "不太认同", "完全不认同"];

  const simpleOpts = [
    {
      label: displayLabels[0],
      bg: "bg-[#00ff00]",
      hover: "hover:bg-[#40ff40]",
      icon: "✓",
    },
    {
      label: displayLabels[1],
      bg: "bg-[#ffff00]",
      hover: "hover:bg-[#ffff40]",
      icon: "—",
    },
    {
      label: displayLabels[2],
      bg: "bg-[#ff4444]",
      hover: "hover:bg-[#ff7777]",
      icon: "✗",
    },
  ];

  const deepColors = [
    { bg: "bg-[#00ffff]", hover: "hover:bg-[#40ffff]" },
    { bg: "bg-[#aaff00]", hover: "hover:bg-[#ccff40]" },
    { bg: "bg-[#ffff00]", hover: "hover:bg-[#ffff40]" },
    { bg: "bg-[#ffaa00]", hover: "hover:bg-[#ffcc40]" },
    { bg: "bg-[#ff00ff]", hover: "hover:bg-[#ff40ff]" },
  ];

  const deepOpts = displayLabels.map((label, i) => ({
    label,
    ...deepColors[i % deepColors.length],
  }));

  // 「无所谓 / Doesn't matter」作为互斥项（通常为最后一个选项）
  const noneIdx = displayLabels.reduce((acc, label, i) => (
    /^(无所谓|都行|随意|doesn['’]?t matter|no preference|any)$/i.test(String(label).trim()) ? i : acc
  ), -1);

  const toggleOption = (label, i) => {
    setSelected((prev) => {
      const has = prev.includes(label);
      if (i === noneIdx) return has ? [] : [label]; // 互斥项：只留它自己
      const next = has ? prev.filter((x) => x !== label) : [...prev, label];
      return noneIdx >= 0 ? next.filter((x) => x !== displayLabels[noneIdx]) : next;
    });
  };

  const confirmMulti = () => {
    const ordered = displayLabels.filter((l) => selected.includes(l)); // 保持选项原始顺序
    if (!ordered.length) return;
    onAnswer(ordered.join(locale === "en" ? ", " : "、"));
  };

  return (
    <div className="max-w-3xl mx-auto">
      {/* 进度条 */}
      <div className="mb-8 bg-black p-2 border-4 border-white shadow-[8px_8px_0_0_#ff00ff]">
        <div className="flex justify-between text-white mb-2 font-mono uppercase text-sm pixel-font">
          <span>{isSimple ? "QUICK SCAN..." : "DEEP SCAN..."}</span>
          <span>
            LVL {idx + 1} / {questions.length}
          </span>
        </div>
        <div className="w-full bg-gray-800 h-4 border-2 border-gray-600 p-0.5">
          <div
            className="h-full transition-all duration-300 ease-out"
            style={{
              width: `${progress}%`,
              background: isSimple ? "#00ffff" : "#ff00ff",
            }}
          ></div>
        </div>
      </div>

      <div className="bg-white border-8 border-black p-8 md:p-12 shadow-[16px_16px_0_0_#00ffff] relative">
        {/* 大号水印 Q编号 —— z-30 压在问题框（z-10）上层，避免被遮挡 (Rex 2026-12-17) */}
        <div className="absolute top-4 left-4 text-[#ff00ff] font-black text-6xl opacity-20 pointer-events-none select-none transform -rotate-12 z-30">
          Q{idx + 1}
        </div>

        {/* 标签 */}
        <div
          className={`absolute top-4 right-4 text-xs font-black border-2 border-black px-2 py-1 pixel-font z-20 ${
            isSimple
              ? "bg-[#00ffff] text-black"
              : "bg-[#ff00ff] text-white"
          }`}
        >
          {isSimple
            ? (locale === "en" ? "QUICK SCAN" : "快速扫描")
            : (locale === "en" ? "DEEP DIVE" : "深度探测")}
        </div>

        {/* 问题文本 */}
        <div className="bg-black text-white p-6 border-4 border-[#ffff00] mb-8 relative z-10 transform rotate-1">
          <h3 className={`font-bold leading-relaxed ${locale === "en" ? "text-sm md:text-base" : "text-xl md:text-2xl"}`}>
            {currentQ.text}
          </h3>
        </div>

        {/* 选项区 */}
        {isSimple ? (
          /* 简单题：横排按钮 */
          <div className="flex flex-row gap-3 relative z-10">
            {simpleOpts.map((opt, idx) => (
              <button
                key={idx}
                onClick={() => onAnswer(opt.label)}
                className={`flex-1 flex flex-col items-center justify-center px-2 py-6 border-4 border-black text-black font-black ${opt.bg} ${opt.hover} shadow-[5px_5px_0_0_#000] hover:translate-y-1 hover:shadow-[2px_2px_0_0_#000] active:translate-y-2 active:shadow-none transition-all`}
              >
                <span className="text-3xl mb-2">{opt.icon}</span>
                <span className={locale === "en" ? "text-xs" : "text-base uppercase"}>{opt.label}</span>
              </button>
            ))}
          </div>
        ) : (
          /* 深度题：多选列表 + 确认按钮 */
          <div className="relative z-10">
            <p className="mb-3 text-[11px] sm:text-xs font-black uppercase tracking-wider pixel-font text-black">
              {locale === "en" ? "▸ Select one or more, then confirm" : "▸ 可多选，选好后点「确认」"}
            </p>
            <div className="flex flex-col gap-3">
              {deepOpts.map((opt, idx2) => {
                const checked = selected.includes(opt.label);
                const isNone = idx2 === noneIdx;
                return (
                  <button
                    key={idx2}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleOption(opt.label, idx2)}
                    className={`w-full text-left px-6 py-4 border-4 border-black text-black font-black ${opt.bg} ${opt.hover} ${locale === "en" ? "text-xs" : "text-base"} shadow-[6px_6px_0_0_#000] hover:translate-y-1 hover:shadow-[2px_2px_0_0_#000] active:translate-y-2 active:shadow-none transition-all flex items-center justify-between gap-4 group ${checked ? "outline outline-4 outline-black -outline-offset-4" : ""}`}
                  >
                    <span className={isNone ? "opacity-80" : ""}>{opt.label}</span>
                    <span
                      className={`w-6 h-6 border-2 border-black flex items-center justify-center flex-shrink-0 font-black text-sm leading-none ${
                        checked ? "bg-black text-[#ffff00]" : "bg-white text-transparent"
                      }`}
                    >
                      ✓
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={confirmMulti}
              disabled={selected.length === 0}
              className={`mt-5 w-full py-4 border-4 border-black font-black uppercase tracking-wider pixel-font transition-all ${
                selected.length === 0
                  ? "bg-gray-200 text-gray-500 cursor-not-allowed shadow-none"
                  : "bg-black text-[#ffff00] shadow-[6px_6px_0_0_#00ffff] hover:translate-y-1 hover:shadow-[3px_3px_0_0_#00ffff] active:translate-y-2 active:shadow-none"
              } ${locale === "en" ? "text-xs sm:text-sm" : "text-sm sm:text-base"}`}
            >
              {locale === "en"
                ? `Confirm${selected.length ? ` (${selected.length})` : ""}`
                : `确认${selected.length ? `（已选 ${selected.length} 项）` : ""}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default QAPage;
