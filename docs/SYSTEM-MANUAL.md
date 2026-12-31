# Kim's Video — 系统使用手册（v1.5.0 · 文档基线 2026-12-30）

> 本文档面向任何 AI 工具或开发者：读完即可完整理解本网站的架构、页面功能、推荐算法、隐藏设计、数据流水线与运维方式。配套的面向用户的 README.md 更侧重功能介绍，本文档侧重**运行逻辑**。

---

## 1. 项目概览与网址

一句话：**AI 影视推荐 + 每日影音情报 + 音乐墙 + 影视墙 + 全球电影节排片 + 个人收藏** 的娱乐平台，数据由 Cloudflare Workers 聚合、DeepSeek AI 增强、GitHub Actions 每日快照、Cloudflare Pages 托管（GitHub Pages 仅旁路备份）。

| 资源 | 地址 |
|---|---|
| 网站（Cloudflare Pages 项目 `kims-video` + CNAME） | https://bloodyrex.xyz |
| API（Cloudflare Worker） | https://api.bloodyrex.xyz |
| 情报数据静态快照 | https://bloodyrex.xyz/api/*.json |
| 仓库 | https://github.com/BloodyRex/kims-video |
| 邮件发送方 | digest@bloodyrex.xyz（Resend） |
| Google Analytics | G-P7PY236BK9（index.html 内 gtag.js） |
| Sitemap / robots | https://bloodyrex.xyz/sitemap.xml / robots.txt |

---

## 2. 架构与数据流

```
用户 → Cloudflare Pages SPA (React 18 + Vite 6 + Tailwind 4)
          │ fetch（同域 /api 由 vite proxy 转发，生产直连 api.bloodyrex.xyz）
          ▼
    Router Worker「kims-video」(workers/router.js，含内置 poster-proxy)
          │ Service Bindings 按路径分发
          ├─ kims-video-discover：/discover/* /wall/* /migrate/* + 定时 purge
          ├─ kims-video-intel：/intelligence/*（数据端点 + 通用 AI 代理）
          ├─ kims-video-digest：/intelligence/{digest,subscribe,send-digest,send-test,unsubscribe}
          ├─ kims-video-admin：/admin/*
          ├─ kims-video-wall：/api/wall/*（主题壁纸生图）
          └─ kims-video-resources：/resources/*（影视资源检索：TMDB → PanSou 主 + Cue 补充并发 → 匹配排序 → 链接校验 → KV 缓存）
          │
          ├─ TMDB API（电影/剧集数据，zh-CN + en-US 双语）
          ├─ Cue 公开检索网关（cue-api.nyork.cn 主 / cue.mukicheung.com 备：POST /v1/search、POST /v1/resolve）
          ├─ 音乐墙七来源（Bandcamp / Pitchfork / Quietus / Stereogum / Blow / Modern Jazz Today / Apple Music 榜单）
          ├─ Apple iTunes Search/Lookup API + 网易云公开搜索（离线解析直达链接与 30 秒试听，不抓音频流）
          ├─ DeepSeek API（AI 推荐、问答、摘要、精选、翻译）
          ├─ Resend API（每日邮件）
          ├─ KV（订阅者 / 社区精选 / 影视墙推荐收集 / 邮件去重 / 缓存）
          └─ R2（社区精选缩略图）
          │
          ▼
   GitHub Actions 流水线 → 提交 public/api/*.json、data/festivals/ → 触发 Pages 部署
```

**每日周期（UTC = 北京时间 - 8h）**

| 时间（北京时间） | 事件 |
|---|---|
| 01:28 | `intelligence-daily.yml` 流水线：拉取全部情报数据 → 写静态 JSON → 提交 → 部署 Pages |
| 06:28 | `digest-backup.yml` 调用 Worker `/intelligence/send-digest` → Resend 向全部订阅者发当日邮件（主力） |
| 06:35 | digest worker Cron `35 22 * * *` 兜底再发一次，KV `digestStatus` 幂等，已发则跳过 |
| 每 30 分钟（:07/:37） | Cloudflare Worker cron（`kims-video-discover`，`7,37 * * * *`）调 GitHub `workflow_dispatch` 触发 `festival-daily.yml` 抓电影节排片（2026-12-19 起替代被 GitHub 节流的 Actions schedule），脚本按站点状态节流，无变化不 commit |
| 全天 | 用户使用 AI 推荐 / 浏览情报 / 影视墙 / 电影节日历 / 社区精选 / 我的数据 |

---

## 3. 技术栈

React 18 + react-router-dom 7 + Vite 6 + Tailwind CSS 4（前端，2026-12-19 起 vendor 拆包）；Cloudflare Workers ×6（router + discover/intel/digest/admin/wall，均为自包含机械切片，ESM）；DeepSeek（deepseek-v4-flash）；TMDB / 音乐墙七来源 + Apple iTunes Search/Lookup API + 网易云公开搜索（仅链接解析）；Resend；Cloudflare KV + R2；GitHub Actions（7 个 workflow：deploy-frontend / deploy-worker / intelligence-daily / festival-daily / digest-backup / set-authorization / checks，checks = node --check + `node --test tests/unit` 单测）；Wrangler 4 部署。

---

## 4. 前端 SPA

### 4.1 路由（src/App.jsx）

| 路径 | 组件 | 说明 |
|---|---|---|
| `/` `/search` | NewHomePage | AI 推荐引擎首页（输入 1-2 部参考片，含首页内嵌面板） |
| `/music-wall` `/music-wall/*` | MusicWallPage | 音乐墙：音乐发现（今日精选 6 项）/ 特别企划 / 音乐墙档案（筛选 + 搜索 + 分页） |
| `/discover` `/discover/*` | → `/music-wall` | 旧社区精选路径，整段 302 到音乐墙（数据接口仍保留，见 5.1） |
| `/recommend` | EntryPage 外壳 | 推荐流程旧入口别名 |
| `/entry` | EntryPage | 开屏四图入口页 |
| `/intelligence(/movies\|tv\|festivals\|coming\|weekly\|search)` | IntelligencePage | 情报中心，tab 切换（旧 `/intelligence/music` 重定向至音乐墙） |
| `/wall` | WallPage | 影视墙 |
| `/festivals(/week\|month\|all\|changes\|:slug)` | FestivalCalendarPage | 全球电影节排片日历（5 个 tab + 电影节详情页） |
| `/my-data` | MyDataPage | 个人数据：导出/导入、口令加密、跨设备迁移码 |
| `/admin` | AdminPage | 后台管理（**隐藏入口，见 4.4**） |

SPA 路由修复：`public/_redirects` = `/* /index.html 200` + index.html 内 sessionStorage 恢复路径脚本。

### 4.2 页面功能

**① 首页（AI 推荐引擎）**：输入 1-2 部参考片 → DeepSeek 渐进式问答（5-8 题，动态生成，测试不同电影特征）→ 输出 **5 个推荐 = 2 热门 + 2 冷门 + 1 惊喜**（结构化 JSON schema 输出）。支持：任意单张替换（记录已展示标题避免重复）、URL 分享（含详情路由）、PNG 截图下载（dom-to-image-more）、每部电影独立详情页（TMDB 双语数据）。AI 输出经 `repairRecommendationFields` 用 TMDB 校验/修复字段。

**② 情报中心**：5 个 tab——总览 / 电影 / 剧集 / 电影节精选 / 搜索（2026-12-19 实况，旧「本周热榜 / 即将上映」独立 tab 已并入电影/剧集子标签；2026-12-23 起旧音乐栏已移除，音乐内容全部在独立「音乐墙」页面）。数据全部来自 `public/api/*.json` 静态快照（零实时 API 调用）。电影 tab 内：本周上映 / 即将上映 / 热映中；剧集 tab 内：本周首播 / 即将播出 / 热播中（带 S/E 追踪）。搜索 tab 为本地全文搜索（支持导演/演员/歌手名联想）。**电影节精选 tab**（`IntelViews/FestivalPicksView.jsx`）：按电影节分组展示 `festival-films.json` 收录的影片（与影视墙「精选单元」同源，见 6.10），合并 `movies.json` 里的同名条目补评分/海报，没有影片的电影节置灰并排到末尾。

**③ 影视墙**：按上映日期降序累积的电影墙（数据 `public/api/wall.json`），每页 24 张。筛选：
- 状态：已上线 / 未上线
- 类型标签：9 个桶 = 8 个常见类型（Action/Sci-Fi/Comedy/Romance/Horror/Drama/Animation/Thriller/Documentary）+ **"其他/OTHER"**（其余全部落入，`COMMON_GENRES` 外归桶）
- **隐藏分类按钮"来自社区 / FROM COMMUNITY"**：按 `source: "rec"` 过滤用户通过 `/wall/collect` 提交的片（卡片本身不显示来源徽标，仅过滤）。按钮有专属彗星边框动画（CSS keyframes，顺时针实头拖尾）。
- **精选单元（CURATED UNITS，2026-12-29）**：按 `public/api/festival-films.json` 的 tmdbId 全集（266 部）过滤，而不是只看 `wall.json` 里 `source:"festival"` 的 177 部；点开后出现二级筛选 = 按电影节分组（戛纳 45 / 威尼斯 54 / 釜山 49 / 伦敦 67 / 阿姆斯特丹 26 / 鹿特丹 24 / 香港 1），卡片在角标显示归属电影节短名（戛纳 / 伦敦 / 威尼斯…）。数据懒加载：只有切到该筛选才请求 `festival-films.json` + `festivals.json`。
- **三墙合一**：电影墙 / 剧集墙（`?type=tv`，数据 `tvwall.json`）/ 社区墙（`?type=community`）同一页面切换。

**④ 社区精选（旧，2026-12-22 起下架）**：`/discover*` 已重定向到音乐墙 `/music-wall`；底层能力保留——`/discover/results*`（KV `result:*` + R2 缩略图，Admin 仍可管理）与 `/wall/collect`（用户推荐片 → `wallRec:*`，流水线并入影视墙 `source:"rec"`）。

**⑤ 电影节日历（Festivals）**：5 个 tab——今天 / 本周 / 月历 / 电影节购票 / 变更记录，另有 `/:slug` 电影节详情页。数据来自 `public/api/festivals.json` + `public/api/festivals/<slug>.json` + `festival-changes.json`，由 `scripts/festivals/*` 抓取 11 个官方来源（BIFF 釜山、BFI 伦敦、Cannes、HKIFF、IDFA、IFFR、Venice，2026-12-19 新增上海国际电影节 SIFF、迦太基电影节 JCC、莱萨尔克电影节 Les Arcs、东京世界电影节 WFFT）后生成；状态机（SCREENING_LIVE / SCHEDULE_LIVE / PROGRAM_RELEASED / CONFIRMED / SCHEDULE_PENDING / CHANGED / CANCELLED）+ 授权门禁（`FESTIVALS_AUTHORIZATION_GATE`，CI 强开）控制详情文件能否上线。2026-12-31 增补：**月历按电影节分色**（`FESTIVAL_PALETTE` + `buildFestivalColorMap`，同一 `festivalId` 跨届次同色，月历格 / 图例 / 选中日详情 / 本周电影节 chip 同步着色）；**本周页**新增「本周放映影片」区块——按本周活跃电影节用 `FavGroup` 可折叠分组，读取各届详情取本周 `SCREENING` 按影片去重，小海报 + 片名 + 本周场次；当日排片行（`ScreeningRow`）左侧也显示小海报；**电影节详情页**排片总表与「影片目录」同样显示小海报（`FilmPoster` / `MiniPoster`，无海报不占位）。影片海报数据：`scripts/festivals/resolve-posters.mjs` 调 worker `/intelligence/festival-resolve`（先带届次年份、失败再不带年份；按片名 token / 导演 / 年份校验）增量解析并缓存 `data/festivals/film-posters.json`（键 `normTitle|届次年份`，`notFound` 14 天重查），`festival-daily.yml` 每轮最多 80 部；`run.mjs` 发布时用 `posters.mjs` 的 `withFilmPosters` 把 `poster` 合并进 `detail.films` 与今日排片条目（`--publish-only` 可只重写产物不抓取）；当前 1541/2161 部影片有海报（本周 HKIFF 34/37）。 **2026-12-31 v2**：栏目「电影节库」更名「电影节购票」；本周影片卡片可点击打开影片详情（复用 `WallDetailView` + `DetailOverlay`；`posters.mjs` 发布时同步合并 `tmdbId` / `titleEn` / `year`，无 TMDB id 的影片仍可展示片名/导演/官方信息）；海报加载走三级回退（poster-proxy → proxy 重试 → TMDB 原图），详情 JSON 以 `cache: no-cache` 拉取避免旧缓存盖住新海报；`DetailOverlay` 打开时通过 `overlayLayer` 通知 App 把右侧悬浮按钮抬到 `z-[55]`，不被浮层遮挡。

**⑥ 我的数据（My Data）**：收藏（**两态：想看 ★ 金 `#ffd700` / 喜欢 ♥ 品红 `#ff00ff`**，`personalStore.setFavoriteStatus(entry,'want'|'like')`，旧记录无 status 兜底为 `like`）、AI 搜索历史、推荐记录全部存浏览器本地（`src/utils/personalStore.js`）；支持口令加密导出 JSON / 导入合并、生成跨设备迁移码（走 discover worker 的 `/migrate/*`，R2 `migrate/` 前缀，定时 purge）。首页内嵌 `MyDataPanel` 与独立页 `MyDataPage` 共享同一套逻辑，改一处必须同步另一处。收藏两态**不参与推荐**（不碰 prompt / 排除列表）。首页 `MyDataPanel` 的「转移数据」弹框（2026-12-31，v2 微调）：第一区块为「豆瓣想看导入」（`DoubanWishImport`：链接或片名文本 → `parseWishInput` → `GET /resources/douban/wish` 或文字解析 → TMDB 多查询变体匹配 `findBestMatch`（`buildQueryVariants`：主标题 → 去第 N 季 → 原名/别名，中文 zh-CN、原名 en-US；`scoreSuggestion` 对带季名的条目放宽年份并优先剧集）→ 完整片单由 `readAllDoubanWish` 按 worker 的 `nextStart` 游标循环读取（每次 4 页 / 60 条，上限 600，界面显示读取进度）→ 预览勾选 → `setFavoriteStatus(entry,'want')`，已收藏跳过；方框右上角 ? 按钮（`DoubanWishHelp` 仅网页端步骤指引）；链接可点「保存此链接」存 `localStorage: kims:douban:savedLinks:v1`（`upsertSavedLink` / `removeSavedLink`，最多 5 条），点「已存链接」chip 填入并解析）；其下为传送 / 汇入迁移码（共用 `MigrateCodeTextarea`：短码按框宽用 `ResizeObserver` 计算字号占满整行 + 行高等于框高实现垂直居中，生成框与粘贴框字号一致；长码回退紧凑等宽）。

**收藏细分 6 组（2026-12-29）**：`src/utils/favoriteGroups.js` 把收藏按「状态（想看/想听、喜欢）× 类型（电影、剧集、音乐）」分成 6 组，顺序固定 `want-movie → want-tv → want-music → like-movie → like-tv → like-music`；类型判定看条目保存时写入的 `type`（`movie` / `tv` / `album`|`music`），没有 `type` 的旧记录按电影处理。分组图标：想看=黄星、想听=音符、喜欢=粉心。**空分组不渲染**（没收藏的分类直接不出现），购物车与首页「我收藏的卡片」、独立页 `/my-data` 三处行为一致。**组内默认按时间倒序（2026-12-31，对齐电影墙）**：`sortFavoritesByTime` 按 `releaseDate`（剧集可回退 `latestAirDate` / `seriesFirstAirDate`，旧条目只有 `year` 时用 `year-01-01`）降序，无日期条目沉底并按 `addedAt` 倒序；`makeEntry` 保存时写入 `releaseDate`，`favoriteSync` 每日启动时从 `festival-films.json` / `wall.json` / `tvwall.json` 为旧收藏补全缺失的 `releaseDate` / `year` / `poster`。

**右侧悬浮购物车（2026-12-29）**：右侧竖排悬浮组共 4 个按钮——安装（可选）→ 我的收藏（购物车，全站常驻）→ 语言（中/En）→ 分享；4 个统一 hover 变色（黑底+品红前景）与 `active` 按下位移。点购物车打开 `FavoritesCart` 浮层：复用详情页外框（黑底 + 品红粗边 + 像素标题），六组折叠卡片，**大图/小图**两种视图可切换（大图与首页「我收藏的卡片」同排版），手机端返回手势 / ESC / 点遮罩 / ✕ 都能关闭（`useBackClose`），浮层内分享按钮分享的是**购物车内容本身**（`data-share-detail` 节点）。**悬浮按钮在购物车打开时抬到 `z-[55]`（> 详情浮层 `z-50`）**，四个按钮保持可见可点。

首页 4 个区块（我收藏的卡片 / 我的推荐历史 / 像素游戏 / 存储概览）统一为可折叠卡片，默认折叠。首页点收藏卡片进详情再关闭会回到首页（`useBackClose` 的 history 状态，不再误跳 AI 推荐页）。

**收藏标题同步（2026-12-29，`src/utils/favoriteSync.js`）**：收藏卡片是「保存那一刻的快照」，信息源以后补上中文名不会自动改。每次启动（每人每天一次，meta `favSyncDate`）拉 `/api/festival-films.json`，只做「收藏标题不含中文、信息源已含中文」这一种升级（覆盖 `title` + `titleEn`），其它一律不动；来源侧由流水线周频重查 TMDB 别名（见 6.10）。

**详情页「想看 / 想听 · 喜欢」按钮（`DetailFavButtons.jsx`）**：并入详情操作按钮行右侧（不再单开区块、不改卡片尺寸），8-bit 硬阴影 + 轻微倾斜，`h-10` 高；音乐作品第一个按钮是「想听」。覆盖 `WallDetailView` / `DetailModals`（情报卡片详情）/ `MusicWallDetailView` / `MovieDetail` / `DailyPickDetailOverlay` / `PairDetailOverlay`。

**⑦ PWA 与安装入口**：`public/manifest.webmanifest` + Service Worker（`public/sw.js`，缓存名 `kims-shell-v3`；导航网络优先、不设超时，断网才回退离线页；仅缓存 Vite 哈希 `/assets/*` 与静态图片；注册 `/sw.js?v=3` 且 `updateViaCache:"none"`）。`InstallAppButton` 用 `src/utils/pwaInstall.js` 模块级单例捕获 `beforeinstallprompt`，是右侧悬浮组第 1 个按钮（安装 → 购物车 → 语言 → 分享，间距统一 8px）；已安装 / 独立窗口 / 不支持（Safari、桌面 Firefox）时不渲染。图标由 `scripts/generate-pwa-icons.py` 从 `public/favicon.svg` 生成（pwa-192/512 + maskable 独立出图 + apple-touch-icon）。**改 `sw.js` 或 SW 引用的静态资源必须同步 bump `?v=N`**。2026-12-30 线上核验：`Page.getInstallabilityErrors` 为空、SW `sw.js?v=3` 已激活并接管页面、按钮在 `beforeinstallprompt` 后出现、点击调用 `prompt()` 并消费事件（按钮随即隐藏）、购物车浮层打开时按钮仍在最上层（z-55，elementFromPoint 命中按钮本体）。

**⑧ 音乐墙（MusicWallPage）**：三个 tab——音乐发现（今日音乐精选 6 项 = 4 发现 + 1 特别企划 + 1 专题）/ 特别企划（分类 + 主题筛选）/ 音乐墙档案（全量去重、类型与分类筛选、搜索、分页）。数据 `public/api/music-wall.json`（每日管道）+ Admin KV 覆盖层；详情页（`MusicWallDetailView`）含 Apple 30 秒试听、Bandcamp / Apple Music / 网易云直达（按访客区域选本地专辑直链，未上架则回落该区域搜索页）、来源记录、想看/想听与喜欢按钮。中文化：`music-wall.json` 的 `zhMap`（614 条 DeepSeek 译文，2026-12-25 起随管道跨运行保留）+ 标题含中文判定；平台按钮与信息源和详情同源（见 6.6）。

**⑨ 分享与卡片图片导出（2026-12-19 起，2026-12-25 / 12-29 扩展）**：`ShareButton` 的分享目标随当前上下文变化——详情页分享当前作品（`getActiveDetailShare()` 读带 `data-share-*` 的节点），购物车/我的收藏浮层分享购物车内容（标题 `我的收藏（N 张）`），其余页面分享当前 URL。平台：微信（内置浏览器引导右上角三点）、QQ、QQ 空间、微博、X、Telegram、复制链接、系统原生分享（手机，`navigator.share`，支持文件分享时直接发图）、**卡片图片**。卡片图片由 `src/utils/captureDetailImage.js` 生成：克隆节点 → 去 `max-*:` 类并把 ≤768px 的 min-width 规则内联 → 定宽 760px 渲染（**手机上导出的是电脑版排版**）→ 图片全部转 CSS background 的内联 data URL（避免 dom-to-image 二次抓取）→ `dom-to-image-more.toSvg`（首轮 20s / 重试 30s 超时）→ 画布按 `min(scale, 16000/高, √(12_000_000/(宽×高)))` 自动降采样绘制 → 追加底部二维码信息栏 → `toBlob`。弹窗内提供「保存图片」与「复制图片」（复制成功给 toast + 按钮 1.8s「已复制 ✓」态）。带 `data-capture-hide` 的交互节点（视图切换条、卡片删除/切换按钮）在克隆阶段剔除，不会出现在图里。

### 4.3 设计风格

黑底霓虹（Vaporwave/retro-futurist）：`#111` 背景 + 动态渐变光斑 + SVG 噪点纹理（App.css）；主色粉 `#ff00ff`、青 `#00ffff`、黄 `#ffff00`、绿 `#00ff00`；**像素字体 "Press Start 2P"**（内联 @font-face 保证 dom-to-image 截图可用）+ Noto Sans SC；卡片粗黑边框 + 硬阴影（`shadow-[2px_2px_0_0_#000]`）+ 按下位移效果；全站中英双语（i18n，`?lang=` 参数 + hreflang）。

### 4.4 隐藏设计

- **Footer 登录入口**：footer 右下角一个几乎不可见的 `·`（`text-[8px] opacity-20 hover:opacity-100`），点击进入 `/admin`。页脚链接（2026-12-31）：首页(`/`) → AI 推荐(`/search`) → 周情报 → 影视墙 → 音乐墙 → 电影节；移动端两端对齐（`justify-between`，隐藏竖线），桌面端居中 + 竖线分隔。
- **Admin 后台**（AdminPage.jsx + adminApi.js）：管理社区精选（列表/删除/改分类），需 `POST /admin/login` 验证 `ADMIN_PASSWORD`，签发 token 后调 `/admin/results` 等。

### 4.5 SEO

JSON-LD（WebSite + SearchAction + 详情页）、OG 标签、hreflang（zh/en/x-default）、`generate-sitemap.js` 构建时生成 sitemap（30 URL）、`generate-detail-pages.js` 预渲染 18 个电影详情静态页 + 8 个类型页（`dist/genre/`、`dist/d/`）。

### 4.6 性能与弱网 / 中国大陆体验（2026-12-30）

**现状测量（从武汉电信网络直测线上，2026-12-30 凌晨）**：
- HTML 7.6KB（br）约 0.3–1.0s；`/api/wall.json` 原始 1.18MB、br 235KB，取一次 0.5–2.3s（`cf-cache-status: DYNAMIC`——Pages 的 `_headers` 只给浏览器缓存，**边缘不会缓存 JSON**）；海报走 poster-proxy 首次 MISS 后 HIT，单张 330–960ms（主要是国内到 Cloudflare 边缘的 RTT）。

**已做**：
1. **路由懒加载**（`React.lazy` + `Suspense`）：`WallPage / IntelligencePage / MusicWallPage / FestivalCalendarPage / MyDataPage / AdminPage / EntryPage` 拆成独立 chunk；`dom-to-image-more` 只在点「保存图片 / 卡片图片」时 `import()`，并在 `vite.config.js` 里单独成块 `vendor-capture`（否则会被 vendor 块带着进首屏）。首屏 JS 从 794KB（index 564 + vendor-react 182 + vendor 47.6）降到 484KB（281 + 182 + 21），gzip 约 154KB。
2. **`index.html`**：`preconnect` + `dns-prefetch` 到 `https://api.bloodyrex.xyz`（省跨洋 DNS/TCP/TLS 的 2 个 RTT），并 `preload` 像素字体主分片（latn，U+0000-00FF）。
3. **Service Worker v5（`public/sw.js`，缓存名 `kims-shell-v5`，注册 `sw.js?v=5`）**：
   - `/api/*.json`：**stale-while-revalidate**——有缓存立刻返回，同时后台 `fetch` 拉新写回（线上实测二次读取 `wall.json` 7–9ms，对网络 458–1800ms）；无缓存走网络。
   - `api.bloodyrex.xyz/poster-proxy`：**cache-first**，只对 `no-cors`（`<img>`）请求服务/写入，cors 的 `fetch`（卡片截图的 inlineImage）始终走网络，避免把 opaque 响应喂给需要读内容的代码；缓存上限 400 张，超出按写入顺序淘汰。
   - 所有缓存读写都做 **Content-Type 校验**（见 §12 第 14 条）。
4. **数据体积**：`wall.json` br 235KB / `music-wall.json` 120KB / `movies.json` 43KB / `festival-films.json` 41KB（est. gzip）。后续可做的：把 `wall.json` 的 `summary`（86KB）与 `poster`（140KB）做成详情按需加载；CF 边缘缓存 JSON 需在后台加 Cache Rule（当前 API Token 缺 Zone Cache Rules 权限）。

---

## 5. 后端（Cloudflare Workers ×7，`workers/` 目录）

> 旧版单文件 `workers-1.4.js` 已归档删除（git 历史仍可找回）。现为 router + 6 个自包含子 worker 的机械切片，逻辑逐字节保留；KV key 前缀（`result:` / `wallRec:` / `res:` 等）不得改动，否则数据丢失。

| Worker | 文件 | 部署配置 | 职责 |
|---|---|---|---|
| `kims-video`（router） | `workers/router.js` | `wrangler.toml` | 路由分发 + poster-proxy + CORS 预检 |
| `kims-video-discover` | `workers/discover.js` | `wrangler.discover.toml` | `/discover/*`、`/wall/collect` · `/wall/recs`、`/migrate/*` |
| `kims-video-intel` | `workers/intel.js` | `wrangler.intel.toml` | `/intelligence/*` 数据端点 + POST `/` AI 代理 |
| `kims-video-digest` | `workers/digest.js` | `wrangler.digest.toml` | 邮件渲染与发送 + Cron `35 22 * * *` |
| `kims-video-admin` | `workers/admin.js` | `wrangler.admin.toml` | `/admin/*` |
| `kims-video-wall` | `workers/wall.js` | `wrangler.wall.toml` | `/api/wall/*` 主题壁纸生图 |
| `kims-video-resources` | `workers/resources.js` | `wrangler.resources.toml` | `/resources/*` 影视资源检索（PanSou 主搜索源 + Cue 公开网关补充 + PanSou 链接有效性校验；共享纯函数 `scripts/resource-match.mjs`；复用 `DISCOVER_KV`；`PANSOU_API_BASE` / `RESOURCE_CHECK_TOP_N` 在 `[vars]`） |

### 5.1 端点清单

| 端点 | 方法 | 功能 |
|---|---|---|
| `/poster-proxy` | GET | 代理 TMDB/CoverArtArchive 图片（国内网络可达），Cache API + 响应头 `Cache-Control: public, max-age=2592000`（**30 天**，2026-12-17 起由 1 天提升）；**邮件海报必须走它** |
| `/intelligence/{overview,movies,tv,coming,weekly,digest,debug}` | GET | 情报数据生成（流水线调用，输出静态 JSON） |
| `/intelligence/rss-resolve?title=&hint=&year=` | GET | 影评/剧评 RSS 作品 → TMDB 精确匹配（movie/tv，卡片元数据） |
| `/intelligence/hidden-gems` | GET/POST | GET=legacy（自抓 now_playing）；POST=**v2：流水线把当天 movies.json/tv.json 作为 body 传入**，AI 双池精选（见 6.5） |
| `/intelligence/music/v2` | POST | 音乐 AI 精选（流水线传候选） |
| `/intelligence/trailer?tmdbId=&type=` | GET | TMDB 官方预告片（YouTube/Vimeo）查询：中文+英文视频合并、按官方/正片预告/语言排序，返回主视频与候选列表（Cache API 7 天；`type` 取 movie/tv） |
| `/intelligence/translate-overview` | POST | wall 英文简介批量中译（DeepSeek） |
| `/migrate/create`、`/migrate/{code}` | POST / GET | 跨设备数据迁移码（R2 `migrate/` 前缀，scheduled purge 过期码） |
| `/api/wall/config`、`/api/wall/gen` | GET / POST | 主题壁纸配置 / 生图（Seedream，未配置 Key 返回 501） |
| `/intelligence/subscribe` | POST | 订阅邮件（KV `sub:{email}`） |
| `/intelligence/unsubscribe` | GET/POST | 退订（Worker 渲染 HTML 页面） |
| `/intelligence/send-digest` | POST | 发当日邮件给全部订阅者（Bearer DIGEST_SECRET，KV 去重） |
| `/intelligence/send-test` | POST | 发单封测试邮件（Bearer DIGEST_SECRET，只发请求体指定邮箱） |
| `/wall/collect` | POST | 用户推荐片收集（KV `wallRec:*`，IP 限流 120/10min） |
| `/wall/recs` | GET | 返回收集的推荐片（流水线 merge 进 wall） |
| `/discover/results` | GET/POST | 社区精选列表（genre/sort/limit 过滤）/ 创建 |
| `/discover/results/{id}/like`、`/upload` | POST | 点赞 / 缩略图上传（R2） |
| `/discover/thumbnail/{id}` | GET | R2 缩略图读取（CDN 缓存 1 天） |
| `/admin/login`、`/admin/results(/{id})` | POST / GET / DELETE / PATCH | 后台管理（Bearer token） |
| `/resources/cache?type=&tmdbId=&season=` | GET | 详情页 peek：只读 KV（不触达网关），无缓存时 `{ok:true,cached:false,items:[]}` |
| `/resources/search` | POST | 主动检索 `{type:"movie"\|"tv", tmdbId, season?, refresh?}`：TMDB 标题/原名/别名 → PanSou（主）+ Cue 网关（补充）**并发** → 统一匹配+排序+去重 → **链接有效性校验**（头部 `RESOURCE_CHECK_TOP_N` 条网盘链接）→ KV 写入；响应含 `providers.{pansou,cue}` 来源汇总（`ok/ms/checkMs/raw/matched/stale/error/queries`）、`linkCheck {checked,ok,bad,unknown,dropped,ms,topN}` 与 `linkCheckedAt`；每个 item 带 `provider/link/pwd/disk/origin/datetime/linkState/linkSummary/linkCheckedAt`（`bad` 已剔除；单家失败时继承旧缓存的条目标 `stale:true`）；`refresh=true` 有 60s 节流并强制重检链接；命中缓存且 `linkCheckedAt` 超过 6h 时顺带重检并写回；关键词由服务端生成（不开放任意 query） |
| `/resources/check` | POST | 懒校验 `{type:"movie"\|"tv", tmdbId, season?, ids:[…]}`（最多 10 个 id）：按缓存结果里的条目 id 校验链接可用性，写 `res:link:*` 但不改主缓存条目；返回 `{ok:true,results:[{id,linkState,linkSummary}],checked}` |
| `/resources/diagnostics?type=&tmdbId=&season=` | GET | 诊断（A/B）：只读 KV，不触达外部来源；返回 `{ok,cached,v,title,queries,providers,linkCheck,stats,items,dropped,originInfo,blockedOrigins,events}`。`dropped` 为被剔除的失效链接（磁盘/来源/`linkSummary`），`originInfo` 为涉及来源的质量（`ok/bad/total/okRate/penalty/blocked`），`events` 为该作品相关失败事件（最多 12 条）；未缓存时 `{cached:false,events}` |
| `/resources/douban/wish?uid=&status=&start=&pages=` | GET | 豆瓣公开片单读取（首页「转移数据 → 豆瓣想看导入」）：`uid` 为 `movie.douban.com/people/<uid>/wish` 里的 ID（`[A-Za-z0-9_.-]{1,64}`），`status` = `wish`/`do`/`collect`，`start` 为游标（按 15 对齐，0–600，默认 0），`pages` 1–4（默认 4，每页 15 条，单次最多 60 条；总上限 `DOUBAN_MAX_ITEMS=600`）。抓取公开页（不带 Cookie，grid 模式，单页 8s / 总预算 20s，首屏失败重试一次），`scripts/douban-wish.mjs` 解析 `{doubanId,title,year,cover,altTitles?}`（`altTitles` 为豆瓣片名行「主标题 / 原名 / 别名」里除主标题外的部分，含封面 `<a title>` 原名，去掉「(港)/(台)/(豆友译名)」标注，最多 6 个）；成功 `{ok:true,uid,status,total,start,nextStart,items,pages,totalPages}`（`nextStart` 非 null 表示还有后续条目，前端以 `start=nextStart` 继续请求直到读完），缓存键按 `s{start}-p{pages}` 分开存 10 分钟（Cache API，不占 KV）；失败 `{ok:false,error}`：`bad_uid`/`bad_status`(400)、`blocked`(502，403/418/429 或安全验证页)、`not_public`(404，跳转登录)、`not_found`(404)、`fetch_failed`(502) |
| `/resources/health` | GET | Cue 两个镜像连通性探针 + PanSou `/api/health` 探针（`plugins/channels/auth`）+ `res:pansou:status` 最近检索状态 + `searchStats.{pansou,cue}`（累计成功/失败/成功率/最近成败时间）+ `linkCheck {configured,lastCheckAt,okRate,checked24h,states24h,totals}`（最近 24h 链接校验统计）+ `origins {tracked,blocked,top[10]}`（来源质量表：`ok/bad/unknown/total/okRate/penalty/blocked`） |

### 5.2 存储结构（Cloudflare KV ×2 + R2 ×1）

- `SUBSCRIBE_KV`：`sub:{email}`（订阅者）、`digest:{date}`（当日邮件 HTML 缓存 24h）、`digestStatus:{date}`（发送去重标记）
- `DISCOVER_KV`：`result:{id}`（社区精选文档，含 likes）、`wallRec:{tmdbId}`（用户推荐片）、`wallrl:{ip}`（限流计数）、`__warmup`、`res:v3:{type}:{tmdbId}` / `res:v3:tv:{tmdbId}:s{N}` / `res:v3:{type}:{tmdbId}:latest`（资源检索缓存，见 6.11；v2/v1 旧键只读兼容）、`res:link:{normalizeLink(link)}`（单条链接校验结果 `{state,summary,checkedAt}`，TTL ok/bad 6h、unknown 30min）、`res:linkstats:v1`（链接校验按小时分桶统计 + `origins` 来源质量表 `{[origin]:{ok,bad,unknown,lastCheckAt,lastBadAt}}`，最多 150 个来源，30 天过期）、`res:events:v1`（诊断事件环 `{events:[{at,kind,provider?,error,type,tmdbId}]}`，最近 30 条，14 天过期）、`res:pansou:status`（PanSou 最近检索状态/连续失败次数）、`res:pansou:token`（PanSou 认证开时的 JWT 缓存）、`res:stats:v1`（各 Provider 搜索成功/失败累计，供 `/resources/health` 输出最近成功率，30 天过期）
- `DISCOVER_R2`：`thumbnails/{id}.png`

### 5.3 关键约束：Cloudflare 免费版 50 子请求上限

- 单次 invocation 子请求（fetch + KV/R2/D1）上限 **50**；Cache API 的 match/put **不计入**（只占 6 并发连接）。
- 每个 `withCache` 冷点 = match + 2×fetch + put = **4 子请求**。
- 铁律：**每个端点全冷缓存时必须 <50**（流水线首跑/部署后必现）。当前预算：movies 20 / tv ~46 / coming 8 / weekly 12 / overview 32。
- 超限表现：端点 500 `Too many subrequests` → 流水线 FAIL。

---

## 6. 核心算法

### 6.1 复合评分 intelComputeScore（周榜/热映/首播等排序）

`score = (w_pop×S_pop + w_date×S_date + w_qual×S_qual) / 100`，三子项均 0-100：

| 类型 | w_pop | w_date | w_qual | hlFuture | hlPast |
|---|---|---|---|---|---|
| movie | 0.25 | 0.55 | 0.20 | 14 天 | 7 天 |
| tv | 0.25 | 0.45 | 0.30 | 14 天 | 7 天 |
| music | 0.50 | 0.20 | 0.30 | 21 天 | 14 天 |

- **S_pop**：popularity 在当前批内归一化 `(pop-min)/(max-min)×100`。
- **S_date**：非对称半衰期衰减 `100×exp(-ln2/halfLife×|天数差|)`，未来用 hlFuture、过去用 hlPast；**无日期 → 0 分沉底**。
- **S_qual**：`vote_average/10×100`；有票但 0 分 → 中性 50；无数据 → 温和基线 40（不抬升不埋没）。

### 6.2 多样性选择 intelSelectDiverse（本周/在映/首播/热播）

1. 按 6.1 打分排序；
2. **区域保留**：中文(zh:2) / 日(ja:1) / 韩(ko:1) 各自先保最高分名额（剧集用 cn/hmt/jp/kr: 1/1/1/1）；`classifyRegion` 按 original_language + origin_country 判定；
3. **类型上限**：同一主类型最多 4 部（genre_ids[0]）；
4. 最终按分数降序截取目标数（周榜 15、热映 15、首播 15）。

### 6.3 评分制 intelSelectScored（即将上映专用，2026-08-12 起）

`score = (0.6×S_pop归一化 + 0.4×S_zh) / 100`；**S_zh = 标题含中文 +50 + 简介含中文 +50**。

- 先按**绝对 popularity 门槛**过滤：电影 ≥15、剧集 ≥8（门槛才是控制数量/质量的手段，纯评分会永远满额且全中文）；
- 无中文但高热度的片可凭人气入选（设计意图：中文从"淘汰项"变"加分项"）；
- 上限 15。

### 6.4 即将上映 90 天窗口（替代 TMDB /movie/upcoming）

`/movie/upcoming` 是滚动 3 周窗口且每天重复 → 改用 discover 查询：`primary_release_date.gte=today, lte=today+90, sort=popularity.desc`（`intelFetchUpcomingMovies`），电影/剧集都只取第 1 页（数据验证：pop≥15 电影、pop≥8 剧集全在第 1 页）。

### 6.5 Hidden Gems v2（今日电影/剧集推荐，2026-08-13 起）

- 流水线把**当天** movies.json/tv.json POST 给端点（CDN 静态文件此时仍是昨日，不能读）；
- 候选池：电影 = releasedThisWeek + nowPlaying + upcoming；剧集 = premieresThisWeek + ongoing + upcoming；统一 rating≥7、tmdbId 去重、上限 15；
- DeepSeek 从双池各选 **3-5 部**（输出 mediaType + index + 中文推荐语 why + aiScore + tags + audience），剧集带 S/E；
- **失败兜底**：AI 不可用时按评分降序各取 3 部（fallback:true），邮件显示简介代替推荐语——邮件永远有推荐内容。

### 6.6 音乐墙 pipeline（Node.js 侧，无子请求限制）

- **采集（`scripts/music-wall-pipeline.mjs`）**：七个公开来源隔离抓取——Bandcamp Daily / Pitchfork / The Quietus / Stereogum / Blow 吹音乐（RSS）、Modern Jazz Today（WP REST `album`，`_embed=1` 取封面）、Apple Music Most-Played Albums（US/CN/TW/HK/JP 榜单 JSON）。各来源独立容错，失败保留旧数据并在 `music-wall-sources.json` 记录状态；合并时跨来源去重（含繁简转换与别名键）并累积历史。
- **链接 / 试听解析（`scripts/music-wall-resolver.mjs`，2026-12-23）**：每日在离线管道为作品解析并缓存：
  - Apple Music：直链专辑（源 URL 优先，否则 iTunes Search 严格匹配艺人+标题）；30 秒试听 `previewUrl` 经 iTunes Lookup 取曲目（CN storefront 不返回曲目时自动用 TW/HK/JP/US 等价专辑取试听）；结果写入 `work.links.apple`。2026-12-24 起另用批量 iTunes Lookup 为 `cn/tw/hk/jp/us` 五个区域补齐本地专辑直链 `storefronts`（同一全局 albumId；当前 119 部 Apple 作品中可用：cn 90 / tw 110 / hk 110 / jp 106 / us 114）；前端按访客时区/语言选对应区域直链，所在区域未上架时回落该区域 Apple Music 搜索页，避免跨区专辑链接被 Apple 重定向回首页。
  - Bandcamp（2026-12-24）：`links.bandcamp` 离线解析专辑/曲目直链——Bandcamp HTML 搜索页带 JS 挑战、Node fetch 也常被挑战，改用 Bandcamp 公开搜索 JSON `POST /api/bcsearch_public_api/1/autocomplete_elastic`（`search_filter=a` 专辑优先，`single` 回退 `t` 曲目；Node fetch 失败自动 curl 回退），严格艺人+标题匹配，拒绝 remix/chopped/screwed 等改版及未通过 `item_url_root` 同源确认的外域链接；Bandcamp Daily 来源搜索未中时再抓文章内嵌直链（curl 回退）兜底；当前 136 部作品命中 68 部并记录 `bandcampCheckedAt`。详情页 Bandcamp 按钮有直链时直达作品页，已检查无匹配时置灰并提示，不再跳到 Bandcamp 搜索挑战页。
  - 网易云音乐：公开搜索端点只用于解析专辑/单曲实体（`work.links.netease`），按钮跳转实体页 / `orpheus://{album|song}/{id}`；手机端搜索链接会跳下载页，因此不再作为可点击兜底。
  - 结果缓存 14 天；网络失败不写 checkedAt 以便下次重试；解析不到的艺人/作品明确标记不可用（不显示必然失效的跳转）。旧 Last.fm / MusicBrainz / ListenBrainz 音乐精选管线（`music-pipeline.js`、`music.json`、`candidate*.json`、`music-picks` 源）已彻底移除。
- **中文化（2026-12-25）**：`music-wall.json` 内置 `zhMap`（614 条艺人/专辑 DeepSeek 译文），管道跨运行保留（新作品只补译新增项）；界面展示时查表替换。
- **展示**：音乐墙 `public/api/music-wall.json`（今日音乐精选 6 项 + 四分类周循环/每日累加 + 特别企划 + 全量档案）；详情页提供 Apple 30 秒试听、直达平台跳转、未匹配置灰提示与内置浏览器提示。

### 6.7 影评 / 剧评 RSS 推荐（2026-12-23）

- 来源（`config/intel-rss.config.js`，逐源 enabled / env `INTEL_RSS_DISABLED` / `INTEL_RSS_ONLY`）：IndieWire Movies、IndieWire Shows、The Film Stage、MUBI Notebook、The Playlist、TVLine、Collider TV（2026-12-24 新增，`premiereNews` 规则识别定档/预告稿）；Letterboxd Journal、The A.V. Club TV 预置停用（Cloudflare 403）；Rotten Tomatoes 无可用官方 RSS 未接入。每源独立超时 15s / 重试 3 次 / curl 回退，失败不影响其他源与现有情报流水线，状态写入 `public/api/rss-intel-sources.json`。
- 自然周边界（2026-12-24）：电影/剧集三个栏目统一按北京时间自然周周一–周日划分——周内日期归「本周上映/首播」（含尚未到当天的周内档期），下周一及以后归「即将上映/播出」，周一之前归「正在上映/热播中」；TMDB Worker（`config/week-policy.js`）、RSS 与 `normalizeIntelSections` 共用同一边界。`tv.json.upcoming` / `premieresThisWeek` 增加同周冷缓存截断守卫，并从周锁定的 `coming.json` 回填缺失剧集（`scripts/intel-tv-backfill.mjs`）；coming 日历同时纳入 `releasedThisWeek` / `premieresThisWeek` 中今天之后的周内档期。RSS 电影「正在上映」保持 365 天老片规则不收紧。
- 详情页呈现（2026-12-24）：电影/剧集详情增加「推荐来源记录」（复用音乐墙来源记录样式，RSS 卡片显示来源/类型/日期/原文链接，纯 TMDB 卡片显示无外部来源说明）；操作按钮顺序统一为 **预告片试看 → YouTube → Bilibili → IMDb → TMDB**（预告片弹层只保留播放器，无重复外链按钮；桌面使用 YouTube 内嵌、移动端使用 `youtube-nocookie.com` + `origin` + `playsinline=1` 且不自动播放，以降低 YouTube 人机验证触发；无预告片按钮置灰；各平台按钮统一 40×40 方形，TMDB 使用官方 logo）。详情按 `type` 精确查询 TMDB，剧集从 `/tv/{id}/external_ids` 取 IMDb ID，修复 TMDB 电影/剧集 ID 撞号导致的错误 IMDb 跳转。
- 抽取（`scripts/intel-rss-lib.mjs`）：从标题+摘要提取影评/预告中的唯一作品名（引号/`Review:`/`Trailer:`/`Trailer for`/MUBI 摘要 `Title (Director, Year)`），过滤片单/访谈/播客/榜单/行业新闻/多片合集；保留原文链接、文章标题、来源、发布时间、首次发现时间。
- TMDB 对齐：Worker `GET /intelligence/rss-resolve?title=&hint=movie|tv|any&year=`（首次调用 `search/multi` 精确规范化标题匹配 + 来源媒体类型优先，无匹配时可跨类型回落；严格拒绝无日期结果），返回中文标题/摘要/类型/海报/评分 + 原始英文名（`titleEn`）；电影按 TMDB `release_date` 并检测近 120 天重映；剧集补 `first_air_date`/`last_episode_to_air`/`next_episode_to_air`/S/E，老剧须有近 90 天已播集。
- 累积状态 `public/api/rss-intel.json`：按 `movie:tmdbId`/`tv:tmdbId` 去重合并多来源（按文章 URL 去重 source 记录），缓存解析结果（命中 30 天 / 未命中 7 天重试），每日按北京时间周一–周日重算分类（本周 / 即将 / 正在·热播），`classifyRssWork` 与老作品策略一致地剔除无效日期、>1 年旧片（除重映）与停更老剧；过期作品清理。
- 排序 `scoreRssWork`：最佳来源质量×3 + 次佳来源×0.75 + 独立来源数对数加成（封顶 14，重复同一来源不增加独立提及）+ 文章新鲜度指数衰减（24·e^(-天数/10)）+ 评论/专题/预告加成；不按提及次数线性排序。
- 合入现有 feed（`applyRssWorksToFeed` + `normalizeIntelSections`）：在每日流水线 fetch 后、中文过滤/老作品策略/`weekly-continuity` 周锁之前，注入 `movies.json` / `tv.json` 三个互斥分类（`releasedThisWeek/upcoming/nowPlaying` ↔ `premieresThisWeek/upcoming/ongoing`），RSS 作品保留英文原名（跳过中文标题/简介硬过滤）；已存在同 `tmdbId` 的 Worker 卡片合并 RSS 元数据并前置到 RSS 排序块；最终统一清理重复 `tmdbId`（RSS 覆盖卡片按其 TMDB 日期归类，同名周内跨分类重复舍弃）并同步清理 weekly-lock。周锁上限上调以容纳 RSS（电影 released 40 / nowPlaying 50；剧集 premieres 35 / ongoing 40；coming 50）。

### 6.8 每日邮件 digest（fetchDigestData + renderDigestHtml，零 TMDB 调用）

`fetchDigestData` 读静态 JSON（digest/overview/tv/movies/hidden-gems/wall-delta/tvwall-delta/coming/weekly-lock/festivals/music-wall），一次取数；`renderDigestHtml(data, now, locale)` 按语言渲染（zh/en 各一份，字段缺失时 zh↔en 回退）。2026-08-25 起为双语版：

0. **七天专题通告**（条件板块）：`weeklyAnnouncement` 用日期白名单 `2026-11-07`～`2026-11-14` 门控，命中时在「每日摘要」与「本周累计」之上插入黑底 + 4px 亮黄边框区块，三行分别介绍电影节日历、本地数据迁移、像素游戏《生命进化史》（各一句话 + 同色直达按钮，链接带 `utm_campaign=weekly-feature`）。窗口外整块不渲染。定时发送为 UTC 22:35（北京次日 06:35），故 11-07 22:35 那封恰为第 1 封，11-14 22:35 为第 7 封，11-15 起自动消失；延长或缩短窗口只需改这一处日期数组；

1. **每日摘要**：headline(+En) + summary(+En) + industryHighlights 要点 bullet + topTrends 标签（AI 失败时程序化兜底）；
2. **影视日历**：未来 30 天排片（页首标注「本周累计 N 部」；电影/剧集各最多 12 条，按 daysUntil 排序）。条目源是 `coming.json.next30Days` —— pipeline 侧已纳入每周累计（周一起只增不减），所以周内不会因为当天抓取波动而整块消失；
3. **🎪 电影节动态**（条件板块，2026-11-07 起）：读同一份 `festivals.json`（与 /festivals 页同源的公开聚合，零新增抓取）。有正在举办的 → 列名字 + 起止日期 + 「第 N/M 天」+ 今日场次（最多 3 个，超出补一行「另有 N 个在展」）；一个都没在办 → 只报最近开幕的一场 + 开幕日期与倒计时。判定用 `startDate <= today <= endDate` 且 `lifecycle != ENDED`（日期与 lifecycle 双校验，防 publish 落后一天说错话）；场次只报 >0 的真实数据，抓取漏轮不会显示「今日 0 场」；`festivals.json` 抓空则整块不渲染；
4. **今日电影推荐**：hidden-gems 中 mediaType≠tv 的前 5（92px 海报 + 评分 + whyWatch(+En) + tags(+En)，标题链 `/?from=digest&r={id}` 直达详情）；
5. **今日剧集推荐**：mediaType=tv 的前 5（含 S/E，链接加 `&type=tv`）；
6. **今日音乐精选**：与音乐墙今日精选一致（6 项，含 1 项特别企划 + 1 篇专题）；
7. **🧱 影视墙今日新增**（条件板块）：wall-delta 电影 + tvwall-delta 剧集各前 4，**仅当天有增量才渲染**。

所有外链带 `utm_source=digest&utm_medium=email&utm_campaign=daily`；海报一律 poster-proxy（w185）；Header 显示发送日期（数据非当日时附"数据截至 X"）。**Subject = 当日头条**：`🎬 {headline} · Kim's Video {date}`。digest 端点 DeepSeek 调用含 1 次重试。

### 6.9 影视墙构建（buildWall，流水线内）

- 每日从 movies.json（releasedToday/releasedThisWeek/upcoming/nowPlaying）+ coming.json（next7Days/next30Days 的电影）合并进累积墙；
- tmdbId 去重；已有条目若后到快照有中文标题则升级标题（保留 firstSeen）；`/wall/recs` 用户推荐并入（source:"rec"）；
- 产出 `wall.json`（含 count/updated）+ **`wall-delta.json`（当日新增，供邮件"影视墙今日新增"板块，此板块当前已从邮件移除但文件仍生成）**；
- 再经 `/intelligence/translate-overview` 批量补译英文简介（DeepSeek，每日限量批）。

### 6.10 精选单元 / 电影节影片库（buildFestivalFilms，流水线内，2026-12-29 起补齐）

- 输入：`data/festivals/editions/*.json` 里**各电影节值得重点关注的单元**（`FESTIVAL_NOTABLE_SECTIONS` 白名单，如戛纳主竞赛、威尼斯主竞赛/地平线等），不是全量排片。
- 对齐：逐片调 Worker `GET /intelligence/festival-resolve?title=&year=&director=`（TMDB 精确匹配 + 官方译名），结果缓存在 `public/api/festival-tmdb-map.json`，再次运行只解析新片。单次预算：新解析 ≤200（`FESTIVAL_RESOLVE_BUDGET`）、补译 ≤60（`FESTIVAL_TRANSLATE_BUDGET`）、中文名重查 ≤40（`FESTIVAL_REFRESH_BUDGET`）。
- **中文名周频重查**：缓存里仍是外语名的条目，每 7 天（`ZH_RECHECK_DAYS`）重查一次 TMDB；拿到官方中文名就替换并打 `zhChecked` 标记。新名字随后进入 `festival-films.json` / `movies.json` / `wall.json`；用户已保存的收藏卡片由前端 `favoriteSync` 同步改名（见 4.2）。上游 TMDB 没补别名之前，卡片只能显示原文名（实际抽查多数条目无别名）。
- 简介：缺中文简介的逐条调 `/intelligence/translate-overview`（DeepSeek）。
- 产出 `public/api/festival-films.json`：`{ updated, count, films[] }`，每部含 `tmdbId / title / titleEn / summary / festival / section / poster / rating / year`。当前 266 部：伦敦 BFI 67 / 威尼斯 54 / 釜山 49 / 戛纳 45 / 阿姆斯特丹 IDFA 26 / 鹿特丹 IFFR 24 / 香港 HKIFF 1。
- 消费方：影视墙「精选单元」筛选（按 tmdbId 全集过滤 + 按电影节二级分组）与周情报「电影节精选」tab——两者同源，`movies.json` / `wall.json` 只是补评分与海报的旁路。

### 6.11 下载资源检索（`/resources/*`，2026-12-30 起）

- **来源（双引擎，2026-12-30 起）**：
  - **PanSou（主）**：开源网盘搜索 API（`github.com/fish2018/pansou`，Go）。`POST {PANSOU_API_BASE}/api/search {kw, res:"merge", src:"all"}`；`POST {PANSOU_API_BASE}/api/check/links {items:[{disk_type,url,password?}]}`（**`disk_type` 必填**，响应 `{results:[{disk_type,url,state,summary,checked_at,expires_at}]}`，`state ∈ ok/bad/uncertain/unsupported/locked`；支持检测 aliyun/quark/uc/baidu/tianyi/123/xunlei/115/mobile，其余 unsupported；服务端单请求串行，拆单条并发更快） → `merged_by_type.{quark,baidu,aliyun,115,uc,xunlei,tianyi,123,mobile,pikpak,guangya,magnet,ed2k}`，每条 `{url, password, note, datetime, source:"tg:频道"/"plugin:插件"}`；响应有两种形状（`{code,message,data:{...}}` 信封 与 顶层 `{total,merged_by_type}`），两种都兼容。**实测特性**：单次查询返回 150–460 条（`quark` 占6–7成）；未命中 PanSou 自身缓存时首次响应要 4.4–4.8s（异步插件"先响应再回填"），返回 0 条时等 1.2s 重查一次即可命中其缓存（~0.4s）；PanSou 服务端缓存 60 分钟。`others` 分类实测是 `www.1lou.me` 论坛附件页（非网盘直链）→ **丢弃**。
  - **Cue（补充）**：公开检索网关（`cue-api.nyork.cn` 主 → `cue.mukicheung.com` 备）。已对照 Cue 源码 `cinebridge/connectors.py:626 GatewaySource`：协议只有 `POST /v1/search {query}` 与 `POST /v1/resolve {ref}`（`/health` 探针），额外字段一律 400 `invalid_query`，没有分页；Cue 的 AList/OpenList/JSON/豆瓣源是用户本地私有源，公开网关未暴露。
  - 两家**并发**（`Promise.all` 各查询并行，互不等待）；单家超时/失败不进另一家结果；响应每项带 `provider:"pansou"|"cue"`，顶层 `providers.{pansou,cue}` 给 `{ok,raw,matched,error,base,queries}` 汇总。
- **PanSou 部署与配置**：
  - Worker 环境变量（`wrangler.resources.toml` → `[vars]`）：`PANSOU_API_BASE`，可逗号分隔多个地址做主备（最多 3 个），留空则该来源关闭（只剩 Cue）。
  - 认证（可选）：`PANSOU_TOKEN`（静态 Bearer）或 `PANSOU_USER` + `PANSOU_PASS`（worker 自动 `POST /api/auth/login` 换 JWT，缓存 KV `res:pansou:token` 到期前续期）；由 `deploy-worker.yml` 从同名 GitHub Secrets 同步（未配置自动跳过）。
  - 实例选择（2026-12-31 修订）：Kims Video 为纯网页项目，无自建 VPS/NAS，生产直接使用公开社区实例 `https://pan.ailinux.de`（46 插件 / 127 TG 频道、`auth_enabled=false`）；该实例非本项目运维、不承诺 SLA，因此代码侧做三件事兜底——`PANSOU_API_BASE` 支持逗号分隔多地址主备（≤3，顺序切换）、搜索失败不影响 Cue、健康检查持续探活。未来若具备自建条件，只需换环境变量指向自有实例，无需改代码；自建参考：`docker run -d --name pansou -p 8888:8888 -e CHANNELS=... -e ENABLED_PLUGINS=labi,panta,jikepan,qupansou,hunhepan,pansearch,duoduo,xuexizhinan ... ghcr.io/fish2018/pansou:latest`（前挂 HTTPS 反代）。
  - 健康检查：`/resources/health` 返回 `pansou: { configured, bases:[{base,ok,ms,plugins,channels,auth,error}], lastStatus }`、`searchStats: { pansou:{ok,fail,total,successRate,lastRunAt,lastOkAt,lastFailAt}, cue:{...}, updatedAt }` 与 `linkCheck: { configured, lastCheckAt, okRate, checked24h, states24h:{ok,bad,unknown}, totals }`（`okRate = ok / 全部校验`，最近 24 小时）；每次检索写 KV `res:pansou:status`、`res:stats:v1`，每次校验写 `res:linkstats:v1`（按小时分桶保留 26h + `origins` 来源质量累计）；来源失败/双源不可用写 `res:events:v1`。`origins` 汇总口径见下表。
- **索引特征（实测）**：只有影视资源（4K 蓝光 / WEB-DL / 剧集整季包，来源含 4ksj / LelveTV / DreamHD / BlackTV / ParkTV 等），**没有音乐**（周杰伦 / Taylor Swift / 伍佰 均 0 条）；`size` 字段恒为 0（体积只能从名字解析）；`year` 常为 null；同一查询结果数会波动（多上游超时合并）；零结果查询可能慢到 4–5 s。
- **查询**：只接受 `type + tmdbId`（不开放任意关键词代理）。服务端从 TMDB 取 `zh-CN` 标题 + 原名 + `alternative_titles`（按 `iso_3166_1` 只留 CN/TW/HK/SG/US/GB/AU/CA，避免立陶宛语之类无用别名），首轮并行发「中文名 + 原名」2 条；首轮 0 命中才发第二轮（别名 / 冒号前半 / 去空格紧凑写法 / 剧集「第N季」，≤4 条，4s 上限）。网关单次 6s 超时、PanSou 搜索 9s 超时（空结果等 1.2s 重查一次）、**总预算 16s**（含链接校验）；镜像按顺序切换。
- **匹配闸门**（`scripts/resource-match.mjs`，纯函数）：标题 `titlesCompatible`（完全相同；或前缀包含且长度比 ≥0.75；或长度比 ≥0.5 且短串 ≥4 字——覆盖索引站省略副标题的「利刃出鞘2 ↔ 利刃出鞘2：抽丝剥茧」）；中文名冲突闸门（双方都有中文名且不兼容 → 拒，拦「快乐老友记 Friends.S02」）；年份（电影 ±1；**剧集允许候选年份晚于首播年**，早于首播年才拒——索引里的年份通常是该季播出年）；剧集：拒单集散集、需整季/合集形态、季号必须命中（否则进 `otherSeason`）；电影：拒整季包形态；弱标题（前缀/别名）必须靠年份坐实。
- **排序**：`tier*100 + quality`。tier 5=精确标题+精确年份，4=精确标题（年份未知/接近/剧集晚于首播），3=弱标题+年份命中。quality = 分辨率（2160=40 / 1080=24 / 720=12）+ 版本（REMUX 24 / BluRay 18 / WEB-DL 14 / WEBRip 8 / HDTV 4）+ HDR（DV 12 / HDR10+ 10 / HDR 8）+ 音频（Atmos 10 / TrueHD 6 / DTS-HD 4 / DTS 2）+ 字幕（中字 +12 / 仅英文字 −6）+ 原盘镜像 −10 + 整季包 +6 / 分段包（第01-04集）−6 + 体积合理性（4K 8–80G +3、>150G −3）。按 info_hash 去重（base32 转 hex）。
- **缓存**：KV `res:v3:{type}:{tmdbId}`（电影）/ `res:v3:tv:{tmdbId}:s{N}` + `:latest`（剧集；只有未指定季号的调用才读 latest，指定季号不回退）；**读取时 v3 没有会依次回退 v2、v1**（旧条目没有 `linkState`，读出一律按 `unchecked` 处理，前端照常渲染），下次主动检索写回 v3。有结果 TTL 7 天，空结果 2 天；`refresh=true` 绕过读并有 60s 节流，且**强制重检链接**；未上映（release_date > 今天，北京时区）直接返回 `note:"unreleased"` 不打外部接口；上映 ≤21 天标 `note:"recent"`。**单家失败合并**（2026-12-31）：写缓存前若本次某来源失败（`pansou` 未 ok / `cue` 未 ok），把旧缓存里该来源的条目（按 `id`/规范化链接去重）带回并标 `stale:true`，不让失败方把另一家/自己此前的有效结果清空（`providers.*.stale` 计数、`stats.stale`）；合并后最多 50 条。**缓存命中重检**（Phase E）：`/resources/search` 命中缓存时若 `linkCheckedAt` 超过 6h，按 `res:link:*` / PanSou 校验缓存重检头部条目、剔除 `bad`、刷新状态并写回 v3（TTL 按原 `fetchedAt` 剩余时间折算，不延长结果缓存寿命）。结果只写 KV，不写 `public/api/*.json`、不碰收藏库。
- **去重**：磁力按 `info_hash`（base32→hex）；网盘链接按 `normalizeLink`（去掉 `pwd/password` 参数后的 host+path，同链接不同提取码视为同一条）；跨来源同一资源合并为一条，同分同体积时 PanSou 优先。`id` = `info_hash` 或 `l<短哈希>` / `n<短哈希>`（FNV-1a base36）。
- **链接有效性校验（Phase E，2026-12-31）**：
  - 触发：`runSearch` 在 `fillMagnet` 之后对排序头部 `RESOURCE_CHECK_TOP_N`（env，1..15，默认 8）条**网盘**链接并发校验（`checkLinks`）；`checkableLink` 只认 `disk ∈ {quark,baidu,aliyun,115,uc,xunlei,tianyi,123,mobile}` 且 `link` 为 `http(s)` 的条目，磁力 / ed2k / pikpak / guangya / others 跳过（保持 `unchecked`）。每条一个请求（`POST /api/check/links {items:[{disk_type,url,password?}]}`），并发上限 6、单条超时 4s、受总预算 16s 约束（预算不足记 `unknown/budget_exhausted`）。
  - 状态映射（`normalizeCheckState`）：`ok → ok`（已验证）；`bad → bad`（**从列表剔除**，`linkCheck.dropped` / `stats.linkDropped`）；`uncertain / unsupported / locked / 超时 / HTTP 失败 → unknown`（保留、排序降级、前端标「未确认」；**失败不计入失效，避免误杀**）；未校验 → `unchecked`。展示排序 `orderByLinkState`：`ok(0) → unchecked(1) → unknown(2)`，同档保持原匹配排序。
  - 校验缓存：KV `res:link:{normalizeLink(link)}` → `{state,summary,checkedAt}`；TTL `ok/bad` 6h、`unknown` 30min；每次检索先读缓存（`refresh=true` 时跳过读强制重检），命中不请求 PanSou。缓存键去掉 `pwd` 参数，与去重键一致。
  - 懒校验：`POST /resources/check {type,tmdbId,season?,ids[]}`（≤10 条）只针对未校验条目，写 `res:link:*` 与统计，**不改主缓存条目**；前端展开「其余 N 条」时调用，返回 `bad` 的条目不再渲染。
  - 观测：响应 `linkCheck {checked,ok,bad,unknown,dropped,ms,topN}`、`linkCheckedAt`、`providers.pansou.checkMs`、`dropped`（被剔除明细）；KV `res:linkstats:v1` 按小时分桶累计 + `origins` 来源质量表，`/resources/health` 的 `linkCheck.okRate / checked24h / states24h` 与 `origins` 由此汇总。
- **来源质量反馈闭环（A，2026-12-31）**：
  - 累计：`checkLinks` 每次**新鲜**校验（KV `res:link` 缓存命中不重复计）按条目 `origin`（PanSou `source`，如 `plugin:melost` / `tg:xxx`；Cue 条目无 origin 不参与）汇总 `ok/bad/unknown`，合并进 `res:linkstats:v1.origins`（只在同一次 `recordLinkStats` 里读写，不额外增加 KV 往返）。
  - 降权（`scripts/resource-match.mjs` 的 `originPenalty`）：`ok+bad < 3` 不降权；失效率 `bad/(ok+bad) ≤ 25%` 不降权；超过后 `round((badRate-0.25)*60)`、上限 45。只减排序分（`tier*100 + quality - penalty`），**不跨匹配档位**、不删条目。
  - 屏蔽（`isBlockedOrigin`）：`ok+bad ≥ 10` 且 `bad ≥ 8` 且失效率 `≥ 85%` 时，`rankCandidates` 直接跳过该来源候选，计入 `stats.blocked` 与 `stats.rejected.origin_blocked`（保守阈值，避免把偶发波动当失效）。
  - 排序前读一次快照：`runSearch` 首轮排名前读 `res:linkstats:v1` 取 `origins`，传给 `rankCandidates({ originStats })`；快照读不到按无降权处理。补查询（round 2）复用同一快照。
- **作品诊断（B，2026-12-31）**：
  - 明细：结果 payload 增 `dropped`（本次及后续重检里 `bad` 被剔除的条目：`name/disk/provider/origin/link/linkSummary/linkCheckedAt`，最多 30 条），`stats.blocked` 记录本次因来源被屏蔽而跳过的候选数。
  - 事件：`res:events:v1` 环状记录 `provider`（PanSou/Cue 失败，含错误原文）与 `search_failed`（`gateway_unavailable` / `tmdb_unavailable`），只含 `type/tmdbId` 便于按作品过滤；正常检索不写事件，避免写放大。
  - 接口：`GET /resources/diagnostics` 只读 KV 组装「查询词 → 各来源耗时/原始数/匹配数/错误 → 校验汇总 → 被剔除明细 → 涉及来源的质量（有效率/降权分/是否屏蔽）→ 最近事件」，不触达任何外部来源；前端「下载资源」区在状态行下方提供「诊断：为什么是这些结果？」开关，展开后才请求，不扩大分享图片（整块仍在 `data-capture-hide` 内）。
  - 预算（免费版 50 子请求/次，含 KV）：冷检索典型 ≈ 2 TMDB（Cache API 不计）+ 2–4 Cue + 2–4 PanSou + 8 校验 fetch，KV ≈ peek 3 + 校验读 8 + 校验写 8 + 统计/状态/缓存 8 ≈ 27，合计 ≈ 39；KV 写入预算：每次冷检索最多新增 8 条 `res:link` 写入（免费版 1000 写/天 ≈ 80 次冷检索，超流量时把 `RESOURCE_CHECK_TOP_N` 调小）。
- **前端**：`src/components/ResourceSection.jsx`（`WallDetailView` + `IntelDetailModal` 卡片**最后一块**，在「推荐来源记录」下方）；打开详情只发一次 `/resources/cache` peek；默认只显示 1 条 + 「展开其余 N 条」；整块 `data-capture-hide` → `captureDetailImage` 克隆时整块删除，**不进任何卡片图片**；音乐/无 tmdbId 不渲染。资源卡片：标签行 `网盘类型（夸克网盘/百度网盘/115 网盘/磁力链接…）→ 有效性（已验证/未确认，unchecked 不显示）→ 4K/1080P → REMUX/WEB-DL → HDR → 音频 → 字幕 → 来源（PanSou/Cue）→ 上次结果（stale）`；操作按链接类型给：磁力 → 「复制磁力」；网盘 → 「打开链接 ↗（`target=_blank rel="noopener noreferrer nofollow"`）」「复制链接」「复制提取码 xxxx（有提取码才显示）」；都没有 → 灰字提示。状态行显示 `找到 N 条匹配资源（PanSou a · Cue b）· 已验证 x · 未确认 y · 检索于 …`（x/y 为 0 时不显示）。展开「其余 N 条」时对 `unchecked` 且为 `http(s)` 的条目调用 `POST /resources/check`（≤10 条）懒校验，返回状态合并到标签，`bad` 条目从展开列表移除。状态行下方有「诊断：为什么是这些结果？」开关（`GET /resources/diagnostics`，只读 KV）：展开显示缓存版本/检索时间/查询词、PanSou·Cue 来源耗时与原始/匹配数及错误、链接校验汇总、被剔除失效链接明细、涉及来源质量（有效率/降权/已屏蔽）与最近失败事件；中英双语，整块在 `data-capture-hide` 内。
- **覆盖率（2026-12-30 实测）**：
  - Phase 1 单 Cue：wall.json 40 部按年份抽样 16/40 有匹配；2026 新片 0/26（`raw=0`）。
  - 双引擎 9 部抽样（5 电影 + 4 剧集，冷/温混合）：**Cue 单独命中 7/9，PanSou 单独命中 9/9，合并后 9/9；PanSou 新增有效覆盖 2/9**（铃芽之旅 916224：Cue 0 → PanSou 30 条；艾米丽在巴黎 S1：Cue 0 → PanSou 7 条）。9 部里 PanSou 都有命中（10–30 条/部）。
  - 候选量：9 部合计 2616 条候选（PanSou 约 2375 / Cue 约 241），匹配闸门拒掉 1731 条（`title` 1158、`not-series` 258、`season` 170、`weak-title` 125、`year` 15、`single-episode` 3、`series-name` 1、`cjk-mismatch` 1），跨来源重复去掉 132 条；入榜 30 条内网盘类型分布：夸克 113 / 磁力 67 / 百度 19 / 迅雷 12 / 阿里 7 / 115 6 / 光鸭 6 / 123 5 / 天翼 2。
  - 响应时间：Cue-only 平均 167ms（全 KV 冷）；双引擎 平均 1013ms（PanSou 自身缓存已热 ~0.4s/次）；PanSou 冷查询首次 4.4–8s（走「首查→空则等 1.2s 重查」路径），结果进 KV 后 7 天内不重复打外部接口。
  - 链接有效性（2026-12-30 旧抽检）：用 PanSou `/api/check/links` 抽检前 10 条 → 7 ok、1 bad、2 uncertain。
  - **链接失效问题（2026-12-31 复测）**：`/api/check/links` 的 items 必须带 `disk_type`（缺省返回 `unsupported`）；服务端逐条串行检测（8 条一批约 23s），拆成并发单条请求约 2.8s（冷）/1.8s（命中其 6h 缓存）。抽检两组：① 《沙丘2》各网盘首条 8 条 → 7 bad/uncertain、仅百度 ok（115 已取消、夸克/UC 失效、阿里 forbidden、天翼审核失效、123 解析失败、迅雷检测失败）；② 《奥本海默》8 条 → ok 3（夸克/百度/迅雷）、bad 4、uncertain 1。**结论**：搜索结果里混入大量已失效分享链接，根因是缺少「链接可用性校验 / 失效淘汰」环节（不是 Cue 的筛选或诊断缺失）；**Phase E 已于 2026-12-31 实施**（头部校验 + bad 剔除 + unknown 降级 + `res:link` 缓存 + 懒校验 + 健康检查 `linkCheck`），上线后按「抽检 20 条头部展示资源可打开比例 ≥90%」复验。

---

## 7. 数据流水线（GitHub Actions）

**intelligence-daily.yml**（17:28 UTC）：checkout → 跑 `scripts/fetch-intelligence-data.js` → git 提交 public/api/ → push。

tasks 顺序（刻意设计）：**movies → tv → coming → weekly → hidden-gems → digest → overview**，随后 buildWall + wall 翻译，末尾独立 step 运行音乐墙 pipeline（七来源采集 + 链接解析）。overview 放最后是因为它复用 movies/tv 的 withCache 1h 缓存（全冷 ~55 子请求会超 50，命中缓存后 ~14）。hidden-gems 用 POST 传当日数据。非关键端点失败不阻断提交（failCount 全败才 exit 1）。

**deploy-worker.yml**：push `workers/**` 或 `wrangler*.toml`（含壁纸配置、`scripts/wall-worker-helpers.mjs`）触发，Node 24 → `npm ci` → 依次 `wrangler deploy`：discover → intel → digest → admin → wall → router（router 最后，保住 `api.bloodyrex.xyz` 自定义域名）。子 worker `workers_dev=false` 无公网路由，部署零线上影响。concurrency group `cloudflare-workers` 防并发。

**deploy-frontend.yml**：push `src/**` / `public/**` / `index.html` / `vite.config.*` / `package.json`，或 Intelligence Daily 完成后触发 → `npm ci` → **`node scripts/festivals/verify.mjs` 阻断门禁**（未授权详情文件不得上线，CI 强制 `FESTIVALS_AUTHORIZATION_GATE=on`）→ `npm run build` → GitHub Pages（`continue-on-error`，仅旁路）→ **Cloudflare Pages `wrangler pages deploy dist --project-name kims-video`**（线上真身）。

**digest-backup.yml**（22:28 UTC）：curl 调 `/intelligence/send-digest`（Bearer DIGEST_SECRET），非 200 报警。digest worker 自身 Cron（22:35 UTC）再兜底一次，KV 幂等。

**festival-daily.yml**：由 Cloudflare Worker `kims-video-discover` 的 cron `7,37 * * * *` 调 GitHub API `workflow_dispatch` 触发（2026-12-19 起；GitHub 免费 schedule 高频 cron 实测被节流到 4~6 小时一次，已删除其 `schedule`），也可手动触发 → `scripts/festivals/run.mjs` 按站点状态节流抓取 → 写 `data/festivals/` + `public/api/festivals*.json` → 有变化才 commit/push。Worker 侧需 secret `FESTIVAL_DISPATCH_TOKEN`（GitHub token，Actions:write；由 `deploy-worker.yml` 从同名 GitHub secret 同步）。

**set-authorization.yml**：手动触发，改电影节详情文件的授权状态（granted / testing / takedown），配合 `scripts/festivals/set-authorization.mjs`。

---

## 8. 邮件系统

- 订阅：情报页/订阅区表单 → POST subscribe → KV 存 `sub:{email}`（含 `locale`，取自用户当前界面语言）→ 立即回发该语言的确认邮件 + 当日 digest（个性化退订链接）。
- 发送（双语）：`/intelligence/send-digest` 遍历 `sub:` 前缀 key，逐个读 KV 取 locale 分组（**读取上限 35 个**——免费版 50 子请求预算保护，超限默认 zh），zh/en 两组分别批量经 Resend 发送；当日 KV 去重（digestStatus），缓存同时存 html + htmlEn + 双语 headline；digest HTML 按日期缓存 24h 保证同日一致。
- 测试：`send-test` 支持请求体 `"locale":"en"` 指定语言预览。
- 退订：邮件底部唯一链接 → Worker 渲染退订页（**页面语言跟随订阅记录 locale**）。
- 新订阅者欢迎邮件复用同一模板（当前发中文版）。

---

## 9. 社区精选（Discover，2026-12-22 起前台下架，接口保留）

前台 `/discover*` 已重定向到音乐墙；下列数据结构与端点仍在运行（Admin 可管理历史数据，`/wall/collect` 的社区推荐仍会并入影视墙 `source:"rec"`）：

数据结构（KV `result:{id}`）：`{ id, createdAt, contributorName(≤30字,默认匿名用户), sourceMovies(1-2部), recommendations(≤5部, 含 director/type/reason/matchedTags), genre, thumbnail, likes }`。创建时可自动把 sourceMovies+recommendations 全部写入 wallRec（ctx.waitUntil）。分类页按 genre 过滤、sort=newest|popular。

---

## 10. 部署与运维

**Secrets**：`deploy-worker.yml` 每次部署自动同步到对应 Worker：`TMDB_API_READ_ACCESS_TOKEN`（discover / intel / digest / resources）、`DEEPSEEK_API_KEY`（intel / digest）、`FESTIVAL_DISPATCH_TOKEN`（discover，Worker cron 触发电影节 workflow 用）、`RESEND_API_KEY`（digest）、`DIGEST_SECRET`（digest）。**需在 Cloudflare 后台/本地写入维护**（非 GitHub secret）：`ADMIN_PASSWORD`（kims-video-admin，2026-12-19 已重设并验证 `/admin/login` 200）、`GITHUB_TOKEN`（admin，`/admin/set-authorization` 用，2026-12-19 已写入）、`ARK_API_KEY`（wall，壁纸生图暂停中，未设时 `/api/wall/gen` 返回 501）。GitHub Secrets：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`TMDB_API_READ_ACCESS_TOKEN`、`DEEPSEEK_API_KEY`、`RESEND_API_KEY`、`DIGEST_SECRET`、`FESTIVAL_DISPATCH_TOKEN`。本地 wrangler 运维需另外 `wrangler login` 或配置带 Workers Scripts / Pages / KV（/R2）权限的 `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`；KV 命令加 `--remote`。**边缘缓存**：`/api/*.json` 目前只靠浏览器 `max-age=300`（`cf-cache-status: DYNAMIC`），可在 Cloudflare 后台 Caching → Cache Rules 加规则「URI Path starts with `/api/` 且 ends with `.json` → Eligible for cache，Edge TTL 5 分钟，Browser TTL 5 分钟」获得边缘缓存（2026-12-19 待加：当前 API Token 缺 Zone Cache Rules 权限）。

**本地开发**：`npm run dev`（vite proxy 转发 /api 到 api.bloodyrex.xyz，*.json 直读本地）。**构建**：`npm run build`（prebuild 生成 sitemap，postbuild 生成类型页/详情页）。**验证套路**：`for f in workers/*.js; do node --check "$f" || exit 1; done && node --check scripts/fetch-intelligence-data.js && npx vite build`（Windows 下 `hermes verify` 需 `--skip-start`，start 阶段会挂起）。

**修改后验证**：push → 等 Deploy Workers success → 手动跑 Intelligence Daily Pipeline → 检查各端点 OK + 无 500 → `curl -X POST https://api.bloodyrex.xyz/intelligence/send-test -H "Authorization: Bearer $DIGEST_SECRET" -H "Content-Type: application/json" -d '{"email":"rexhr@yahoo.com"}'` 发测试邮件 → **提醒查垃圾/推广文件夹**。

---

## 11. 现状与待办

- **剧集墙已上线**（2026-12-08 起）：Wall 页支持电影墙 / 剧集墙模式切换（模式同步到 URL），剧集墙带类型筛选行、按首播日期累积与 S/E 追踪；数据 `public/api/tvwall.json`（约 165 部）/ `tvwall-delta.json`，与 `wall.json` 同流水线生成。
- **PWA**：manifest + SW v3 + 浮动安装按钮已上线（见 §4.2 ⑦）。
- **音乐墙链接解析**：2026-12-23 起离线管道为作品解析 Apple Music 专辑直链与 30 秒试听（iTunes Lookup/Search）及网易云专辑/单曲实体链接；已覆盖 Apple 116/133、网易云 114/133、试听 116/133（其余标注暂无匹配）；旧 Last.fm 相关音乐管线已彻底删除（见 §6.6）。
- 影视墙卡片复用首页 TMDB 详情视图（README 已标注）。
- 电影节日历已接入 11 站（BIFF / BFI / Cannes / HKIFF / IDFA / IFFR / Venice / SIFF / JCC / Les Arcs / WFFT）。新增四站要点（2026-12-19）：SIFF 走 `/page/paipian` 内联 `paipiandataUrl` → 官方 JSON feed（从 URL 动态取，日期无年份按届次补全；备用 Excel `/schedule/paipianexportcn`）；JCC 单页 `/en/page/projections` 340 张 `.projection-card`（data-* 属性）；Les Arcs 无公开 JSON，走 `/en/guide` 121 个影片页的 Screenings 区块（约 122 请求/次，需浏览器 UA + ≥0.8s 间隔 + 429/5xx 退避，站点对非浏览器 UA 会 429）；WFFT 单页静态排期（12 天 / 89 场 + 35 活动）。新增站点需在 `data/festivals/registry.json` 登记并在 `scripts/festivals/adapters/` 补 adapter + 在 `run.mjs` 的 `ADAPTERS` 注册。
- **我的收藏体系（2026-12-29）**：6 组细分（想看/想听、喜欢 × 电影、剧集、音乐）、空分类不显示、右侧悬浮购物车（大图/小图 + 浮层分享 + 手势返回）、详情页「想看/想听 · 喜欢」按钮并入操作行、收藏标题随信息源中文名同步（`favoriteSync` + 流水线周频重查）。
- **卡片图片导出健壮性（2026-12-29）**：画布按 12M 像素 / 16000 单边自动降采样、SVG 渲染超时 20s/30s、桌面规则 class 预筛、`data-capture-hide` 隐藏交互节点；150 项收藏 6.3s 出图（1075×11313），空收藏也能导出。
- **精选单元 / 电影节精选同源（2026-12-29）**：`festival-films.json` 266 部同时驱动影视墙「精选单元」（+ 按电影节二级分组 + 角标）与周情报「电影节精选」tab（见 6.10）。此前两者数量不一致（177 vs 266）已修正。
- **音乐墙（2026-12-22 上线，12-23 / 12-24 / 12-25 迭代）**：`/music-wall` 三 tab、七来源、链接与试听解析、`zhMap` 中文化、每日 6 项精选与特别企划。旧 `/discover` 与 `/intelligence/music` 均重定向到音乐墙。
- **PWA 复验（2026-12-30）**：线上 installability 无报错、SW 已接管、安装按钮可点（详见 4.2 ⑦）；本地已安装过时按钮按设计不渲染。
- **中国大陆访问优化（2026-12-30）**：路由懒加载 + 首屏 JS 794KB→484KB、preconnect/字体预加载、SW v5 接管 `/api/*.json`（SWR）与海报（cache-first，上限 400），二次读取 `wall.json` 7–9ms（网络 458–1800ms）；详见 4.6。同日修复 SW 把 SPA 回退的 index.html 当 `/assets/*.js` 缓存导致的白屏事故（§12.14）。
- 文档基线：本手册更新于 2026-12-30（同步精选单元/电影节精选同源、音乐墙、我的收藏 6 组细分与购物车、卡片图片导出、PWA 复验、性能/弱网优化与 SW v5；修正 6.6 重复段落与 6.8 重复编号）。
- **下载资源检索（2026-12-30，Phase 1）**：新增第 7 个 Worker `kims-video-resources`（`wrangler.resources.toml`，复用 `DISCOVER_KV`，路由 `/resources/*`），详情页卡片最后一块新增「下载资源」（默认 1 条 + 折叠，`data-capture-hide` 不进分享图；音乐无入口；未上映/刚上映有专门提示）。见 6.11。同日：收藏按钮 8-bit 飞入购物车动画（`utils/favFly.js`）、购物车收藏详情浮层 `z-[53]` 不再遮挡右侧按钮、AI 推荐「完整资料」按条目类型取 tv/movie 且进入详情回到顶部。
- **Phase E 链接有效性校验上线（2026-12-31）**：`workers/resources.js` 增 `checkLinks`/`checkableLink`/`normalizeCheckState`/`summarizeLinkStats`，检索时校验头部 N 条网盘链接（并发 ≤6、单条 4s、总预算 16s），`bad` 剔除、`unknown` 降级保留、`res:link:*` 缓存 6h/30min、`refresh=true` 强制重检、命中缓存超 6h 顺带重检并写回；新增 `POST /resources/check` 懒校验；响应 v3（`linkState/linkSummary/linkCheckedAt` + `linkCheck` + `providers.pansou.checkMs`），读缓存回退 v2/v1；`/resources/health` 增 `linkCheck`；`ResourceSection` 增「已验证/未确认」标签、状态行校验计数、展开懒校验；worker 集成测试扩至 29 项（全量 133 项），`RESOURCE_CHECK_TOP_N` 进 `wrangler.resources.toml`。
- **来源质量反馈闭环 + 作品诊断（A/B，2026-12-31）**：`res:linkstats:v1.origins` 按 origin 累计 ok/bad/unknown；`originPenalty` / `isBlockedOrigin` 进 `rankCandidates({ originStats })`（<3 样本不降权、失效率 >25% 扣分上限 45、≥10 样本且 ≥8 坏且 ≥85% 失效率屏蔽）；`res:events:v1` 事件环；payload 增 `dropped` 与 `stats.blocked`；新增 `GET /resources/diagnostics` 与前端诊断开关/面板；`/resources/health` 增 `origins`；测试新增 match 4 项 + worker 7 项（全量 144 项）。
- **豆瓣「想看」导入 + 转移数据弹框改版 + Footer（2026-12-31）**：`scripts/douban-wish.mjs`（`parseDoubanWishHtml` / `isValidDoubanUid` / `doubanWishUrl`）+ `GET /resources/douban/wish`；前端 `src/utils/doubanWish.js`（链接/文本解析、TMDB 匹配打分、收藏条目组装、`mapLimit`）、`src/services/doubanApi.js`、`src/components/DoubanWishImport.jsx`（粘贴链接或片名 → 解析 → 预览勾选 → `setFavoriteStatus(...,'want')`，已收藏跳过，上限 60）、`src/components/DoubanWishHelp.jsx`（步骤指引弹框）；`MyDataPanel` 转移数据弹框：移除顶部说明、精简左右文案、右上角 ? 按钮（AI 推荐页同款样式）、生成/粘贴迁移码共用 `migrateCodeFontClass`（短码验证码风格大号宽字距居中，长码紧凑等宽）；`SiteFooter` 首位新增「首页」(`/`)，移动端 `justify-between` 两端对齐并显示竖线分隔；新增测试 `tests/unit/douban-wish.test.mjs` 17 项（全量 161 项）；`workers/resources.js` 豆瓣首屏读取超时重试一次（单页 8s、总预算 20s）。
- **豆瓣「想看」导入微调（2026-12-31 v2）**：迁移码短码字号改为按框宽自适应（`MigrateCodeTextarea` + `useFitCodeFont`，占满字框、水平/垂直居中，生成框与粘贴框一致）；豆瓣导入移到转移数据弹框第一区块，? 按钮移到豆瓣方框右上角；新增「保存此链接 / 已存链接」(`localStorage: kims:douban:savedLinks:v1`)；指引改为仅网页端；匹配成功率优化：`parseDoubanWishHtml` 提取原名/别名 `altTitles`，`buildQueryVariants` + `findBestMatch` 多变体检索（去「第 N 季」、原名/别名、中文 zh-CN / 原名 en-US），`scoreSuggestion` 对季条目放宽年份并优先剧集，`workers/intel.js searchTMDBList` 缓存 `suggest-v4` 并将电影/剧集按热度合并排序（剧集不再被 5 条电影挤出）；实测 ahbei 想看 60 条匹配 52→58（86.7%→96.7%）；Footer 移动端 admin 像素点绝对定位不参与两端对齐；测试新增 6 项（全量 167 项）。
- **豆瓣「想看」完整片单读取 + 移动端页脚竖线（2026-12-31 v3）**：`GET /resources/douban/wish` 增 `start` 游标与 `nextStart`（每次最多 4 页 / 60 条，单次读取总上限 600，缓存键 `s{start}-p{pages}`）；前端新增 `readAllDoubanWish`（`src/utils/doubanWish.js`）：首段拿总数/步长，其余各段按 `nextStart` 并发 2 路读取后按序合并去重并回调进度；`DoubanWishImport` 显示「正在读取豆瓣片单 done/total」、匹配并发 5→10、`MAX_WISH_ITEMS` 60→600；`src/services/api.js` 的 `fetchMovieSuggestions` / `fetchMovieByTmdbId` 加 12s 超时（`AbortSignal.timeout`，避免批量匹配时单请求挂起卡住）；`SiteFooter` 移动端恢复竖线分隔（与桌面端同款 `|`，间距 `mx-0.5 sm:mx-2`）；新增测试 4 项（全量 171 项）；实测用户 `135671286` 想看：页面显示 302 部，豆瓣实际对外可见 295 部（HTML 与 rexxar API 均为 295，其余 7 部被豆瓣自身隐藏），分 6 段 14.9s 读全 295 条，匹配 287 条（96.9%），端到端约 70s（缓存命中时）。
- **收藏按时间排序 + 电影节海报小图/月历分色/本周影片（2026-12-31 v4）**：`favoriteGroups.js` 新增 `sortFavoritesByTime` / `favoriteTimeKey`（`groupFavorites` 组内按 `releaseDate` 倒序，无日期沉底按 `addedAt` 倒序），`IntelCards.makeEntry` 写入 `releaseDate`，`favoriteSync.js` 扩展为从 `festival-films.json` / `wall.json` / `tvwall.json` 补全旧收藏的 `releaseDate` / `year` / `poster`（仅缺省时补、不覆盖已有字段）；`FestivalCalendarPage.jsx`：月历不同电影节按 `FESTIVAL_PALETTE` 分色（格内名称 / 图例 / 选中日 / 周页 chip），本周页新增「本周放映影片」按活跃电影节 `FavGroup` 可折叠分组（小海报 + 片名 + 场次），排片行与详情页影片目录加小海报；新增 `scripts/festivals/posters.mjs` + `resolve-posters.mjs`（worker `festival-resolve` 增量解析海报 → `data/festivals/film-posters.json`，`run.mjs --publish-only` 合并进 `detail.films` 与今日排片，`festival-daily.yml` 每轮预算 80）；`workers/intel.js handleFestivalResolve` 改用 en-US credits 校验导演（无年份回退时不再恒真）；新增测试 `festival-posters.test.mjs` 3 项 + fav-prefs 2 项（全量 176 项）。
- **豆瓣片单同步（Phase 2）**：未开始（需求见项目任务说明；待 Phase 1 验收后启动）。

---

## 12. 经验教训（改代码前必读）

1. **Worker fetch handler 必须返回 Response**：POST 路由里 `return handler(...)` 若返回普通对象 → Cloudflare 直接 500 "Worker threw exception"（顶层 try/catch 也拦不住）。所有端点返回值要包 `Response.json()`。
2. **子请求预算**：任何新增端点/页数改动后，核算全冷子请求 <50（见 5.3）。
3. **DeepSeek 不稳定**：所有 AI 调用要有程序化兜底（digest topTrends、hidden-gems 评分兜底），并加 1 次重试。
4. **pipeline 读当日数据**：流水线内端点需要当天快照时用 POST body 传递，不要读 CDN 静态文件（还是昨日）。
5. **filterChineseContent 的坑**：只过滤带 title/name 且**有 summary/overview** 的内容数组；标签类数组（如 topTrends）必须显式跳过，否则永远为空。
6. **域名图片**：邮件/中国用户图片一律走 `poster-proxy`（TMDB 域名在 CN 网络不可达）。
7. **CNAME 域名**：Pages 用自定义域名 bloodyrex.xyz（CNAME 文件 + DNS），GitHub 仓库名与 Pages 默认域不同。
8. **画布导出有尺寸上限**：手机 Safari 约 16.7M 像素 / 单边 16384，Chrome 单边 32767。长图按固定 `scale=2` 一超就 `toBlob` 返回 null（表现为「生成图片失败」）。一律按 `min(scale, 16000/高, √(12_000_000/(宽×高)))` 降采样。
9. **不要把 SVG data URL 转 blob URL 再喂给 Image**：Chrome 会把 blob 里的 SVG 当跨源图，`drawImage` 后画布被标脏，`toBlob` 抛 `Tainted canvases may not be exported`（空收藏购物车实测必现）。直接 `img.src = svgDataUrl`。
10. **浮层里还要显示的控件必须抬层级**：详情浮层是 `z-50`，右侧悬浮按钮组默认 `z-40` → 购物车打开时把整组抬到 `z-[55]`；toast 要压过 z-[90] 的图片弹窗 → `z-[100]`。改层级后同步检查 4 个按钮的 hover/active 与可点性（`elementFromPoint` 命中按钮本体）。
11. **收藏卡片是快照**：信息源补上中文名不会自动改用户已存的收藏，必须有前端同步（`favoriteSync`，只做「非中文 → 中文」升级）+ 来源侧周频重查（`ZH_RECHECK_DAYS`），两边缺一个都不同步。
12. **同一份数据多个消费方必须对齐口径**：影视墙「精选单元」曾只看 `wall.json` 的 `source:"festival"`（177 部），周情报「电影节精选」看 `festival-films.json`（266 部），数字对不上。现统一以 `festival-films.json` 为准。
13. **列表 UI 改一处要查三处**：收藏分组在 `FavoritesCart`（购物车）、`MyDataPanel`（首页内嵌）、`MyDataPage`（独立页）都有实现；空分组过滤、`data-capture-hide` 标记等必须三处同步。
14. **SPA 回退页会污染 Service Worker 缓存**（2026-12-30 线上白屏事故）：Cloudflare Pages 的 `_redirects` 是 `/* /index.html 200`，所以一个「边缘还没同步到的 `/assets/index-xxx.js`」会返回 **200 + text/html 的 index.html**。旧 SW 只要 `resp.ok` 就把 `/assets/*` 写进 cache-first 缓存 → 之后永远拿到 HTML 当 JS → 白屏、且 `immutable` 让它自愈不了（本地实测 `caches.match()` 拿到 `text/html` 7171 字节，真文件 267KB）。修法：SW 所有缓存读写都校验 `Content-Type`（js 必须 javascript、css 必须 css、json 必须 json、任何 `text/html` 一律不缓存且命中当未命中），并 bump 缓存名清掉中毒条目。改 SW 一定同时 `?v=N`，否则旧缓存要等 4 小时 HTTP 缓存过期。
15. **改 Vite manualChunks 后要实测首屏**：把 `dom-to-image-more` 拆成独立块前它在 `vendor` 块里，被首页静态依赖带着进首屏；`manualChunks` 里给它单开 `vendor-capture` 并只经 `import()` 引用，首屏才真正减掉 26KB。判断标准看 `dist/index.html` 的 `modulepreload` 列表，而不是 chunk 大小。
16. **懒加载页面记得包 `Suspense`**：`React.lazy` 在 `<Routes>` 里必须在 `Suspense` 内（否则 Suspense boundary 缺失直接报错）；`dom-to-image-more` 是 CJS 默认导出，动态 `import()` 后要取 `{ default }`。改完后逐路由点一遍确认渲染。
17. **新增子 Worker 要同步 4 处**：`workers/x.js` + `wrangler.x.toml`（`workers_dev = false`）+ `workers/router.js` 路由 + `wrangler.toml` `[[services]]` 绑定 + `deploy-worker.yml` 部署步骤/secret，并且 `tests/unit/repo-consistency.test.mjs` 里写死了「worker 数量 / [[services]] 数量 / CORS 白名单 / KV 前缀」，不改会挂 Checks。
18. **TMDB 的 movie 与 tv 是两套 id 空间**：同一数字 id 在两边可能都存在（`无敌少侠` tv 95557 → movie 95557 = The Music Box Kid）。按 tmdbId 取详情必须同时带类型；AI 推荐条目要按 `rec.type`（电影/剧集）决定 movie/tv，深链要把 `&type=tv` 写进 URL。
19. **Cue 网关的脾气**：搜索结果非确定（同 query 时而 30 条时而 2 条，多上游超时合并）；零结果查询可能 4–5 s；`size` 恒为 0（体积从名字解析）；`year` 常为 null（剧集资源尤其）；搜音乐必为 0；额外字段（limit/page/year）会 400。因此必须缓存 + 并行发查询 + 剧集年份只做下界闸门 + 零结果也缓存（2 天）。
20. **浮层叠层**：根级固定浮层（`FavoritesCart` 的收藏详情 `z-[53]`）要放在右侧悬浮按钮组（购物车打开时 `z-[55]`）之下、购物车 `DetailOverlay`（`z-50`）之上；页面内部的详情浮层（DetailOverlay z-50）因 `.graffiti-bg` 的 `isolation:isolate` 不参与根层竞争，不受影响。改层级先量 `elementFromPoint` 是否命中按钮。
