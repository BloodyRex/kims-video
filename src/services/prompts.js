import { API_BASE_URL } from "./config";

// ── Admin-adjustable AI recommendation ratio (2026-08-28) ──
// Default "5部" split = 2 popular / 2 hidden / 1 controversial. Admin can push a
// different { total, popular, hidden, controversial } via /intelligence/ai-config;
// callers pass it in as the `ai` arg ({ ratio, desc }) so these builders stay pure
// (no module-load fetch). Values fall back to these defaults when unset.
export const DEFAULT_AI_RATIO = { total: 5, popular: 2, hidden: 2, controversial: 1 };
export const DEV_DESC = {
  popular: "高评分、高知名度的大众热门",
  hidden: "高品质冷门/小众/独立影片",
  controversial: "评价存在争议、口碑两极分化的影片",
};
// Given a partial ratio, return a normalized { total, popular, hidden, controversial }.
export function aiDivisions(ratio = {}) {
  const popular = Math.max(0, parseInt(ratio.popular, 10) || DEFAULT_AI_RATIO.popular);
  const hidden = Math.max(0, parseInt(ratio.hidden, 10) || DEFAULT_AI_RATIO.hidden);
  const controversial = Math.max(0, parseInt(ratio.controversial, 10) || DEFAULT_AI_RATIO.controversial);
  const total = Math.max(1, parseInt(ratio.total, 10) || DEFAULT_AI_RATIO.total);
  return { total, popular, hidden, controversial };
}

export const searchSchema = (locale) => ({
  type: "array",
  items: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: locale === "en" ? "Movie/TV title" : "影视作品中文名",
      },
      year: {
        type: "string",
        description: locale === "en" ? "Release year" : "首映年份",
      },
      director: {
        type: "string",
        description: locale === "en" ? "Director name" : "导演姓名",
      },
      tmdbId: {
        type: "number",
        description: locale === "en"
          ? "TMDB ID (only if known)"
          : "TMDB ID（知道的才填，不知道不填）",
      },
    },
    required: ["title", "year"],
  },
});

export const buildSearchPrompt = (query, locale = "zh") => {
  if (locale === "en") {
    return `Search for real movies/TV shows related to "${query}".

Requirements:
- Find real movie/TV titles matching the keywords
- If exact match not found, suggest similar works whose titles contain the keywords
- Provide release year, director name, and TMDB ID when confident
- Only fill fields you are sure about, leave uncertain fields empty
- Return at most 5 results, sorted by relevance`;
  }
  return `搜索与 "${query}" 相关的真实影视作品。

要求：
- 根据关键词联想匹配的真实影视作品名称
- 如果无法精确匹配，尝试输出标题中包含关键词的相似作品
- 每项尽量提供首映年份、导演姓名和 TMDB ID
- 有把握的字段才填，不确定的字段留空（TMDB ID 知道的才填，不知道不填）
- 最多返回5条，按匹配度排序`;
};

export const questionSchema = (locale) => ({
  type: "object",
  properties: {
    questions: {
      type: "array",
      description: locale === "en"
        ? "Dynamically generated questions based on analysis"
        : "根据分析动态生成的问题列表",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          type: { type: "string" },
          feature: {
            type: "string",
            description: locale === "en"
              ? "Film feature being tested"
              : "正在测试的影视特征",
          },
          options: { type: "array", items: { type: "string" } },
        },
        required: ["text", "type", "feature", "options"],
      },
    },
    questionCount: {
      type: "number",
      description: locale === "en"
        ? "Question count dynamically determined (5~8)"
        : "根据影片数量与相似度动态决定的问题数量（5~8）",
    },
  },
  required: ["questions", "questionCount"],
});

export const buildQuestionPrompt = (primaryMovie, secondaryMovie, locale = "zh") => {
  const currentYear = new Date().getFullYear();

  if (locale === "en") {
    const twoMovieConfig = `Case: 2 films

🟢 Tier 1 (Quick convergence): 1-2 questions
Rapidly pinpoint direction preference, e.g.: niche vs story-driven, intellectual vs emotional, reality vs imagination
type="simple", 2-3 options, must include "Doesn't matter"
feature suggestion: direction

🟡 Tier 2 (Intersection confirmation): ${
      "2 questions if films differ significantly, 1 if highly similar"
    }
Generate "common trait confirmation" questions to find what both films share, e.g.:
- Do you like both films' pacing?
- Do you like both films' genre elements?
- Do you like both films' world-building?
Goal: find intersection, not expansion
type="simple", 2-3 options, must include "Doesn't matter"
feature suggestion: intersection_rhythm / intersection_genre / intersection_world

🔵 Tier 3 (Refined preference): ${
      "3-4 questions if films differ significantly, 3 if highly similar"
    }
Pick 3-4 dimensions from:
1. World-building preference (feature: worldbuilding)
2. Pacing preference (feature: pacing)
3. Genre preference (feature: genre)
4. Theme inclination (feature: theme)
type="deep", 3-4 concrete options + last must be "Doesn't matter" (multi-select; options must be mutually exclusive)`;

    const oneMovieConfig = `Case: 1 film

🟢 Tier 1 (Quick convergence): 2 questions
Rapidly eliminate irrelevant directions, e.g.: niche vs story-driven, intellectual vs emotional, reality vs imagination
type="simple", 2-3 options, must include "Doesn't matter"
feature suggestion: direction

🔵 Tier 3 (Refined preference): 3-4 questions
Pick 3-4 dimensions from:
1. World-building preference (feature: worldbuilding)
2. Pacing preference (feature: pacing)
3. Genre preference (feature: genre)
4. Theme inclination (feature: theme)
type="deep", 3-4 concrete options + last must be "Doesn't matter" (multi-select; options must be mutually exclusive)`;

    const step2QuestionCount = secondaryMovie?.title
      ? `Input: 2 films
- Highly similar → total questions = 6
- Significantly different → total questions = 8`
      : "Input: 1 film → total questions = 6";

    return `## LANGUAGE CONSTRAINT: ENGLISH ONLY

You MUST output ALL text in English. Zero Chinese characters allowed.

### ❌ FORBIDDEN:
- NEVER use "无所谓" in any option — use "Doesn't matter"
- NEVER use any Chinese text in questions, options, or JSON fields
- If you include ANY Chinese character, the output will be rejected

---

The user entered the following favorite films/TV shows:

Primary: "${primaryMovie.title}" (${primaryMovie.year})
${secondaryMovie?.title ? `Secondary: "${secondaryMovie.title}" (${secondaryMovie.year})` : ""}

─── Step 1: Film feature analysis (internal reasoning, do not output) ───

Analyze the core features of the above works:

1. Type (Movie / Documentary / Animation / TV Series / Other)
2. Narrative pacing (Fast / Slow / Mixed)
3. Emotional tone (Dark / Uplifting / Cerebral / Lighthearted / Other)
4. Production scale (Blockbuster / Indie / Experimental / Other)
5. World-building complexity (Low / Medium / High)
${secondaryMovie?.title ? "6. Similarity judgment: How similar are the two films in genre/pacing/tone (High / Medium / Very Different)" : ""}

─── Step 2: Determine question count (strictly follow) ───

${step2QuestionCount}

questionCount must be a specific number${secondaryMovie?.title ? " (6 or 8)" : " (6)"}, not a range.

─── Step 3: Generate questions in three tiers ───

Question allocation:
${secondaryMovie?.title ? twoMovieConfig : oneMovieConfig}

─── Output requirements ───

Output strict JSON format:
{
  "questions": [
    {
      "text": "Question content",
      "type": "simple or deep",
      "feature": "feature identifier",
      "options": ["Option 1", "Option 2", "Doesn't matter"]
    }
  ],
  "questionCount": 8
}

─── Option writing rules (mandatory) ───
- Option count: simple = 2 concrete options + "Doesn't matter"; deep = 3-4 concrete options + "Doesn't matter"
- Options must be mutually exclusive concrete values on the same dimension (e.g. pacing: Slow burn / Balanced / Fast-paced)
- Each option max 5 words; value only, no full sentence, no "you", no "prefer/lean toward", never restate the question
- Do NOT use vague options like "Other" or "None of the above" ("Doesn't matter" already covers that)
- deep questions are MULTI-SELECT in the UI: every option must stand alone and combine with any other option, no overlap

Each question must include: text, type, feature, options
No generic movie psychology test questions.
Questions must target the input films specifically.

REMINDER: ALL text in English. No Chinese characters.`;
  }

  // ---- Chinese version (original) ----
  const twoMovieConfig = `情况：2部影片

🟢 第一层（快速收敛）：1~2题
用于在类型/方向上快速定位用户偏好，例如：猎奇 vs 剧情、信息 vs 情绪、现实 vs 想象
type="simple"，2~3个选项，必须包含"无所谓"
feature 建议值：direction

🟡 第二层（交集确认）：${
    "如果两部影片差异明显则为2题，高度相似则为1题"
  }
生成"共同特征确认问题"，确认两部影片之间的交集，例如：
- 是否同时喜欢两者的节奏特点
- 是否同时喜欢两者的类型元素
- 是否同时喜欢两者的世界观
目的是找到交集特征，而非扩展问题
type="simple"，2~3个选项，必须包含"无所谓"
feature 建议值：intersection_rhythm / intersection_genre / intersection_world

🔵 第三层（细分偏好）：${
    "如果两部影片差异明显则为3~4题，高度相似则为3题"
  }
从以下4个维度中选取3~4个生成问题（压缩版，不超4题）：
1. 世界观偏好（feature: worldbuilding）
2. 节奏偏好（feature: pacing）
3. 类型偏好（feature: genre）
4. 主题倾向（feature: theme）
type="deep"，3~4 个实质选项 + 最后一个必须是"无所谓"（前端是多选，选项之间必须互相排斥）`;

  const oneMovieConfig = `情况：1部影片

🟢 第一层（快速收敛）：2题
快速排除无关方向，例如：猎奇 vs 剧情、信息 vs 情绪、现实 vs 想象
type="simple"，2~3个选项，必须包含"无所谓"
feature 建议值：direction

🔵 第三层（细分偏好）：3~4题
从以下4个维度中选取3~4个生成问题（压缩版，不超4题）：
1. 世界观偏好（feature: worldbuilding）
2. 节奏偏好（feature: pacing）
3. 类型偏好（feature: genre）
4. 主题倾向（feature: theme）
type="deep"，3~4 个实质选项 + 最后一个必须是"无所谓"（前端是多选，选项之间必须互相排斥）`;

  const step2QuestionCount = secondaryMovie?.title
    ? `输入2部影片：
- 两部影片高度相似 → 总问题数 = 6
- 两部影片差异明显 → 总问题数 = 8`
    : "输入1部影片 → 总问题数 = 6";

  return `用户输入了以下喜欢的影视作品：

主要参考：《${primaryMovie.title}》(${primaryMovie.year})
${secondaryMovie?.title ? `次要参考：《${secondaryMovie.title}》(${secondaryMovie.year})` : ""}

─── 第一步：影片特征分析（内部推理，不直接输出）───

请先分析以上影片的核心特征：

1. 影片类型（电影 / 纪录片 / 动画 / 剧集 / 其他）
2. 叙事节奏（快节奏 / 慢节奏 / 混合节奏）
3. 情绪基调（猎奇 / 压抑 / 热血 / 轻松 / 思辨 / 其他）
4. 制作属性（商业大片 / 小众独立 / 实验艺术 / 其他）
5. 世界观复杂度（低 / 中 / 高）
${secondaryMovie?.title ? "6. 相似度判断：两部影片在类型/节奏/基调上的相似度（高相似 / 中等 / 强分歧）" : ""}

─── 第二步：确定问题数量（严格遵循）───

${step2QuestionCount}

questionCount 必须是具体数字${secondaryMovie?.title ? "（6 或 8）" : "（6）"}，不能是范围。

─── 第三步：按三层结构生成问题───

问题数量分配：
${secondaryMovie?.title ? twoMovieConfig : oneMovieConfig}

─── 输出要求───

输出严格 JSON 格式，questionCount 必须是具体数字（8 或 6 或 5，不要写成范围）：
{
  "questions": [
    {
      "text": "问题内容",
      "type": "simple 或 deep",
      "feature": "对应特征标识",
      "options": ["选项1", "选项2", "无所谓"]
    }
  ],
  "questionCount": 8
}

─── 选项写法规则（必须遵守）───
- 每题选项数量：simple 题 = 2 个实质选项 + "无所谓"；deep 题 = 3~4 个实质选项 + "无所谓"
- 选项必须是同一维度上互相排斥、互不重叠的具体取值（例：节奏 → 慢节奏铺垫 / 中等节奏 / 快节奏推进）
- 每个选项不超过 10 个汉字，只写取值；不写完整句子，不带"你"，不加"更偏向/更喜欢"等修饰，不重复题干
- 禁止使用「其他」「以上都不是」这类模糊选项（"无所谓"已承担该角色）
- deep 题在页面上是**多选**：每个选项必须能独立成立、可两两组合，互不包含

每个问题必须包含：text, type, feature, options
禁止生成通用影视心理测试。
禁止忽略影片类型差异。
问题必须针对输入影片本身。`;
};

export const recommendationSchema = (locale, ai = {}) => {
  const d = aiDivisions(ai.ratio);
  const desc = (key) => (ai.desc && ai.desc[key]) || DEV_DESC[key];
  const range = (a, b) => (a === b ? a : `${a}-${b}`);
  return {
    type: "object",
    properties: {
      recommendations: {
        type: "array",
        description: locale === "en"
          ? `Exactly ${d.total} recommendations: first ${range(1, d.popular)} popular, middle ${range(d.popular + 1, d.popular + d.hidden)} hidden gems, last ${range(d.popular + d.hidden + 1, d.total)} controversial`
          : `恰好${d.total}部推荐，前${range(1, d.popular)}部${desc("popular")}，中间${range(d.popular + 1, d.popular + d.hidden)}部${desc("hidden")}，最后${range(d.popular + d.hidden + 1, d.total)}部${desc("controversial")}`,
        items: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description: locale === "en" ? "Movie/TV title" : "影视作品中文名",
            },
            originalTitle: {
              type: "string",
              description: locale === "en" ? "Original title or romanization" : "影视作品原名或拼音",
            },
            year: {
              type: "string",
              description: locale === "en" ? "Release year" : "首映年份",
            },
            director: {
              type: "string",
              description: locale === "en" ? "Director name" : "导演姓名",
            },
            type: {
              type: "string",
              description: locale === "en" ? "Type: 'Movie' or 'TV Series'" : "类型，如 '电影', '剧集'",
            },
            reason: {
              type: "string",
              description: locale === "en"
                ? "Detailed recommendation reason (max 100 words)"
                : "详细的推荐理由（最长150字）",
            },
            matchedTags: {
              type: "array",
              items: { type: "string" },
              description: locale === "en" ? "Matched taste tags (3-5 tags)" : "匹配的品味标签（3-5个）",
            },
            doubanKeyword: {
              type: "string",
              description: locale === "en"
                ? "Precise keyword for search"
                : "用于豆瓣搜索的精准关键词",
            },
          },
          required: ["title", "year", "director", "type", "reason", "matchedTags", "doubanKeyword"],
        },
      },
    },
    required: ["recommendations"],
  };
};

export const buildRecommendationPrompt = (primaryMovie, secondaryMovie, answersText, locale = "zh", ai = {}) => {
  const d = aiDivisions(ai.ratio);
  const range = (a, b) => (a === b ? String(a) : `${a}-${b}`);
  const want = (a, b) => range(a, b === a ? a : b);
  const popularEnd = d.popular;
  const hiddenEnd = popularEnd + d.hidden;
  const contEnd = hiddenEnd + d.controversial;
  // 类型软约束（Rex 2026-12-17）：输入是电影则尽量推电影、输入是剧集则尽量推剧集
  const kindOfType = (m) => {
    const s = String(m?.type || "").toLowerCase();
    if (!s) return "";
    if (s.includes("剧") || s.includes("tv") || s.includes("series") || s.includes("show")) return "tv";
    if (s.includes("电影") || s.includes("movie") || s.includes("film")) return "movie";
    return "";
  };
  const pk = kindOfType(primaryMovie);
  const sk = kindOfType(secondaryMovie);
  const mixedKind = Boolean(pk && secondaryMovie?.title && sk && sk !== pk);
  const sameKind = pk && (secondaryMovie?.title ? sk === pk : true) ? pk : "";
  const typeHintEn = mixedKind
    ? "\nType preference (soft): the user's two reference works are one movie and one TV series — mixing both is fine.\n"
    : sameKind
      ? `\nType preference (soft): the user's reference work is a ${sameKind === "tv" ? "TV series" : "movie"}; the recommendations should be mostly ${sameKind === "tv" ? "TV series" : "movies"} (at most 1 exception).\n`
      : "";
  const typeHintZh = mixedKind
    ? "\n类型倾向（软约束）：用户的两部参考作品分别是电影和剧集，推荐可兼顾两种类型。\n"
    : sameKind
      ? `\n类型倾向（软约束）：用户的参考作品是${sameKind === "tv" ? "剧集" : "电影"}，推荐结果请尽量以${sameKind === "tv" ? "剧集" : "电影"}为主（最多允许 1 部例外）。\n`
      : "";
  if (locale === "en") {
    return `## LANGUAGE CONSTRAINT: ENGLISH ONLY

All output must be in English. No Chinese characters.

User's reference works:
Primary: ${primaryMovie.title} (${primaryMovie.year})
${secondaryMovie?.title ? `Secondary: ${secondaryMovie.title} (${secondaryMovie.year})` : ""}

User preference Q&A results:
${answersText}

Based on the above, recommend exactly ${d.total} films/TV shows for this user. Output the recommendations directly, each with matching taste tags.

Preference requirements (important):
- The "User preference Q&A results" above are explicit user preferences and must be reflected: every reason must name the 1-2 user selections it satisfies
- Each recommendation's matchedTags must include the user preference keywords it hits
- A dimension the user marked "Doesn't matter" is not a constraint — use your judgment there
${typeHintEn}
Division rules:
- #${want(1, popularEnd)}: High-rated, well-known popular hits
- #${want(popularEnd + 1, hiddenEnd)}: Must be niche/indie/cult works that still match preferences
- #${want(hiddenEnd + 1, d.total)}: Must be a controversial work (polarizing reviews)
- Do NOT recommend ${primaryMovie.title}${secondaryMovie?.title ? ` or ${secondaryMovie.title}` : ""}

Each reason max 100 words.

JSON format:
{
  "recommendations": [
    {
      "title": "",
      "originalTitle": "",
      "year": "",
      "director": "",
      "type": "Movie or TV Series",
      "reason": "",
      "matchedTags": [],
      "doubanKeyword": ""
    }
  ]
}`;
  }
  return `用户参考作品：
主要参考：《${primaryMovie.title}》(${primaryMovie.year}年)
${secondaryMovie?.title ? `次要参考：《${secondaryMovie.title}》(${secondaryMovie.year}年)` : ""}

用户偏好问答结果：
${answersText}

综合以上信息，为该用户推荐恰好 ${d.total} 部影视作品。直接输出推荐结果，每部附带匹配的影视标签。

偏好使用要求（重要）：
- 上面的「用户偏好问答结果」是用户的明确偏好，必须在推荐中体现：每条推荐的 reason 都要点出它对应的 1~2 条用户选择
- 每条推荐的 matchedTags 要包含它命中的用户偏好关键词
- 某维度用户选择为「无所谓」时，该维度不构成约束，可自由发挥
${typeHintZh}
分流规则：
- 第 ${want(1, popularEnd)} 部：高评分、高知名度的大众热门
- 第 ${want(popularEnd + 1, hiddenEnd)} 部：同样满足偏好，但必须是冷门/小众/独立/邪典
- 第 ${want(hiddenEnd + 1, d.total)} 部：同样满足偏好，但评价存在争议（口碑两极分化）
- 禁止推荐《${primaryMovie.title}》${secondaryMovie?.title ? `和《${secondaryMovie.title}》` : ""}

推荐理由不要超过 150 字。

JSON 格式：
{
  "recommendations": [
    {
      "title": "",
      "originalTitle": "",
      "year": "",
      "director": "",
      "type": "电影 或 剧集",
      "reason": "",
      "matchedTags": [],
      "doubanKeyword": ""
    }
  ]
}`;
};

export const fillSchema = (locale) => ({
  type: "object",
  properties: {
    recommendations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: locale === "en" ? "Movie/TV title" : "电影中文名",
          },
          originalTitle: {
            type: "string",
            description: locale === "en" ? "Original title or romanization" : "电影原名或拼音",
          },
          year: {
            type: "string",
            description: locale === "en" ? "Release year" : "首映年份",
          },
          director: {
            type: "string",
            description: locale === "en" ? "Director name" : "导演姓名",
          },
          type: {
            type: "string",
            description: locale === "en" ? "Type: 'Movie' or 'TV Series'" : "类型，如 '电影', '剧集'",
          },
          reason: {
            type: "string",
            description: locale === "en"
              ? "Detailed recommendation reason (max 100 words)"
              : "详细的推荐理由（最长150字）",
          },
          doubanKeyword: {
            type: "string",
            description: locale === "en"
              ? "Precise keyword for search"
              : "用于豆瓣搜索的关键词",
          },
        },
        required: ["title", "year", "director", "type", "reason", "matchedTags", "doubanKeyword"],
      },
    },
  },
  required: ["recommendations"],
});

export const buildFillPrompt = (excludeStr, position, locale = "zh", ai = {}) => {
  const d = aiDivisions(ai.ratio);
  const desc = (key) => (ai.desc && ai.desc[key]) || DEV_DESC[key];
  const popularEnd = d.popular;
  const hiddenEnd = popularEnd + d.hidden;
  const bucket = position <= popularEnd ? "popular" : position <= hiddenEnd ? "hidden" : "controversial";

  const posDescEn =
    bucket === "controversial"
      ? `[Controversial work — polarizing reviews, big gap between critic and audience scores: ${desc("controversial")}]`
      : bucket === "hidden"
      ? "[High-quality niche/indie work: " + desc("hidden") + "]"
      : "[High-rated, well-known popular hit: " + desc("popular") + "]";

  const posDescZh =
    bucket === "controversial"
      ? `【评价存在争议的影片——口碑两极分化、影评人与观众评分差异大：${desc("controversial")}】`
      : bucket === "hidden"
      ? `【高品质冷门/小众影片：${desc("hidden")}】`
      : `【高评分、高知名度的大众热门影片：${desc("popular")}】`;

  if (locale === "en") {
    return `## LANGUAGE CONSTRAINT: ENGLISH ONLY

Recommend a film/TV show that matches the user's preferences.

Already recommended (do NOT repeat): ${excludeStr}

Position: ${posDescEn}, match strictly.

Each reason max 100 words.

Output strict JSON only (English only, no Chinese):
{
  "recommendations": [
    {
      "title": "",
      "originalTitle": "",
      "year": "",
      "director": "",
      "type": "Movie or TV Series",
      "reason": "",
      "matchedTags": ["epic worldbuilding", "fate", "philosophical"],
      "doubanKeyword": ""
    }
  ]
}`;
  }
  return `请推荐一部满足用户偏好的影视作品。

以下影片已推荐过，绝对不能再次出现：${excludeStr}

属性定位：此位置为${posDescZh}，请严格匹配。

推荐理由不要超过 150 字。

只输出严格JSON，格式如下：
{
  "recommendations": [
    {
      "title": "电影中文名",
      "originalTitle": "电影原名或拼音",
      "year": "首映年份",
      "director": "导演姓名",
      "type": "电影 或 剧集",
      "reason": "详细推荐理由",
      "matchedTags": ["宏大世界观", "宿命感", "哲学思辨"],
      "doubanKeyword": "用于豆瓣搜索的关键词"
    }
  ]
}`;
};

export const replaceSchema = (locale) => ({
  type: "object",
  properties: {
    recommendations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: locale === "en" ? "Movie/TV title" : "电影中文名",
          },
          originalTitle: {
            type: "string",
            description: locale === "en" ? "Original title or romanization" : "电影原名或拼音",
          },
          year: {
            type: "string",
            description: locale === "en" ? "Release year" : "首映年份",
          },
          director: {
            type: "string",
            description: locale === "en" ? "Director name" : "导演姓名",
          },
          type: {
            type: "string",
            description: locale === "en" ? "Type: 'Movie' or 'TV Series'" : "类型，如 '电影', '剧集'",
          },
          reason: {
            type: "string",
            description: locale === "en"
              ? "Detailed recommendation reason (max 100 words)"
              : "详细的推荐理由（最长150字）",
          },
          doubanKeyword: {
            type: "string",
            description: locale === "en"
              ? "Precise keyword for search"
              : "用于豆瓣搜索的关键词",
          },
        },
        required: ["title", "year", "director", "type", "reason", "matchedTags", "doubanKeyword"],
      },
    },
  },
  required: ["recommendations"],
});

export const buildReplacePrompt = (
  primaryMovie,
  secondaryMovie,
  answersText,
  excludeList,
  isNiche,
  isControversial,
  locale = "zh"
) => {
  const posDescEn = isControversial
    ? "[Controversial work — polarizing reviews, big gap between critic and audience scores]"
    : isNiche
    ? "[High-quality niche/indie work]"
    : "[High-rated, well-known popular hit]";

  const posDescZh = isControversial
    ? "【评价存在争议的影片——口碑两极分化、影评人与观众评分差异大】"
    : isNiche
    ? "【高品质冷门/小众影片】"
    : "【高评分、高知名度的大众热门影片】";

  if (locale === "en") {
    return `## LANGUAGE CONSTRAINT: ENGLISH ONLY

User's original reference works:
Primary: ${primaryMovie.title} (${primaryMovie.year})
${secondaryMovie?.title ? `Secondary: ${secondaryMovie.title} (${secondaryMovie.year})` : ""}

User preference Q&A results:
${answersText}

First re-infer the user's taste tags, then find a new work that hasn't appeared before.

Already recommended (do NOT repeat): ${excludeList}

Position: ${posDescEn}, match strictly.

Each reason max 100 words.

Output strict JSON only (English only, no Chinese):
{
  "recommendations": [
    {
      "title": "",
      "originalTitle": "",
      "year": "",
      "director": "",
      "type": "Movie or TV Series",
      "reason": "",
      "matchedTags": ["epic worldbuilding", "fate", "philosophical"],
      "doubanKeyword": ""
    }
  ]
}`;
  }
  return `用户最初提供的参考影视作品：
主要参考: 《${primaryMovie.title}》(${primaryMovie.year}年)
${secondaryMovie?.title ? `次要参考: 《${secondaryMovie.title}》(${secondaryMovie.year}年)` : ""}

用户的观影偏好问答结果：
${answersText}

请先重新推断用户影视标签，再寻找一部未出现过的新作品。

以下影片已推荐过，绝对不能再次出现：${excludeList}

属性定位：此位置为${posDescZh}，请严格匹配。

推荐理由不要超过 150 字。

只输出严格JSON，格式如下：
{
  "recommendations": [
    {
      "title": "电影中文名",
      "originalTitle": "电影原名或拼音",
      "year": "首映年份",
      "director": "导演姓名",
      "type": "电影 或 剧集",
      "reason": "详细推荐理由",
      "matchedTags": ["宏大世界观", "宿命感", "哲学思辨"],
      "doubanKeyword": "用于豆瓣搜索的关键词"
    }
  ]
}`;
};

export const repairSchema = (locale) => ({
  type: "object",
  properties: {
    director: { type: "string" },
    year: { type: "string" },
    originalTitle: { type: "string" },
    type: {
      type: "string",
      description: locale === "en" ? "Movie or TV Series" : "电影 或 剧集",
    },
  },
});

export const buildRepairPrompt = (rec, locale = "zh") => {
  const missingFields = [];
  if (!rec.director) missingFields.push("director");
  if (!rec.year) missingFields.push("year");
  if (!rec.originalTitle) missingFields.push("originalTitle");
  if (!rec.type) missingFields.push("type");

  return {
    missingFields,
    config: {
      prompt: locale === "en"
        ? `Please fill in the following movie/TV information (must be based on real knowledge, do not fabricate):

Film: ${rec.title}
${rec.reason ? "Description: " + rec.reason : ""}
${rec.year ? "Year: " + rec.year : ""}
${rec.type ? "Known type: " + rec.type : ""}

Missing fields: ${missingFields.join(",")}

Use the "Description" above to accurately identify which work this is, do not guess based on title only.

Output strict JSON only:
{
  "director": "",
  "year": "",
  "originalTitle": "",
  "type": ""
}`
        : `请补全以下影视信息（必须基于真实常识，不允许编造明显错误）：

影片：${rec.title}
${rec.reason ? "背景描述：" + rec.reason : ""}
${rec.year ? "年份：" + rec.year : ""}
${rec.type ? "已知类型：" + rec.type : ""}

缺失字段：${missingFields.join(",")}

根据以上"背景描述"准确定位是哪一部作品，不要仅根据中文名联想。

只输出严格JSON：
{
  "director": "",
  "year": "",
  "originalTitle": "",
  "type": ""
}`,
      schema: {
        type: "object",
        properties: {
          director: { type: "string" },
          year: { type: "string" },
          originalTitle: { type: "string" },
          type: {
            type: "string",
            description: locale === "en" ? "Movie or TV Series" : "电影 或 剧集",
          },
        },
      },
    },
  };
};
