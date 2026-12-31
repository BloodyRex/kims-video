# Kim's Video — AI Entertainment Platform / AI 娱乐推荐平台

**线上：** [bloodyrex.xyz](https://bloodyrex.xyz) · **API：** `https://api.bloodyrex.xyz`

> 📘 完整系统逻辑（算法公式、KV 结构、端点、运维、经验教训）见 [docs/SYSTEM-MANUAL.md](docs/SYSTEM-MANUAL.md)（2026-12-30 基线）。

![Tech Stack](https://img.shields.io/badge/React-18-61DAFB?logo=react)
![Tech Stack](https://img.shields.io/badge/Vite-6-646CFF?logo=vite)
![Tech Stack](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss)
![Tech Stack](https://img.shields.io/badge/Cloudflare_Workers_×7-F38020?logo=cloudflare)
![Tech Stack](https://img.shields.io/badge/DeepSeek-4F46E5)
![Tech Stack](https://img.shields.io/badge/TMDB-01D277?logo=themoviedatabase)
![Tech Stack](https://img.shields.io/badge/Resend-000000?logo=resend)

---

## 📸 界面截图 / Screenshots（2026-12 最新版）

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/home.jpg" alt="首页 — AI 推荐 / 周情报 / 影视墙 / 音乐墙入口" /><br/><sub><b>首页 Home</b> — 电影节入口 + 4 张功能卡（SEC.01 AI 推荐 / SEC.02 周情报 / SEC.03 影视墙 / SEC.04 音乐墙）+ 我的数据面板</sub></td>
    <td width="50%"><img src="docs/screenshots/music-wall.jpg" alt="音乐墙" /><br/><sub><b>音乐墙 Music Wall</b> — 今日音乐精选 6 项（4 发现 + 1 特别企划 + 1 专题）+ 音乐发现四分类折叠卡（每日累加 / 每周循环）+ 特别企划 + 音乐墙档案筛选搜索</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/intelligence.jpg" alt="周情报" /><br/><sub><b>周情报 Intelligence</b> — 每日摘要 + 今日精选 + 即将上映 + 电影 / 剧集 / 电影节精选 / 搜索</sub></td>
    <td width="50%"><img src="docs/screenshots/wall.jpg" alt="影视墙" /><br/><sub><b>影视墙 Wall</b> — 电影墙 / 剧集墙 / 社区墙三墙合一，今日电影 / 剧集精选 + 状态、类型与来源筛选</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/festivals.jpg" alt="电影节" /><br/><sub><b>电影节 Festivals</b> — 11 个国际电影节排片：今天 / 本周 / 月历 / 电影节购票 / 变更记录 + 每日摘要与精选单元</sub></td>
    <td width="50%"><img src="docs/screenshots/my-data.jpg" alt="我的数据" /><br/><sub><b>我的数据 My Data</b> — 收藏（想看 ★ / 喜欢 ♥）、搜索与推荐历史、加密导出 / 导入、跨设备迁移码</sub></td>
  </tr>
</table>

> 截图取自线上 [bloodyrex.xyz](https://bloodyrex.xyz)（2026-12-22），已含：音乐墙（七来源采集 + 简要链接/试听解析 + 今日音乐精选 + 每周循环 / 每日累加 + 特别企划）、折叠卡片收藏、影视墙今日精选、电影节今日折叠分组、周情报电影节精选、移动端适配与 PWA 安装。2026-12-29 新增的**右侧悬浮购物车（我的收藏）**、**详情页「想看 / 想听 · 喜欢」按钮**与**卡片图片导出**见下方「我的收藏体系」一节。

---

## 🎨 图标设计与 PWA 图标 / Icons

![Icon System](docs/screenshots/icons-showcase.png)

- **原始矢量**：`public/favicon.svg` —— 深色圆角底 + 居中黄色像素 **K** + 底部品红横条（站点标识统一来源）。
- **PWA（any）**：`public/pwa-192.png` · `public/pwa-512.png`（favicon 原样，透明圆角）。
- **PWA（maskable）**：`public/pwa-maskable-192.png` · `public/pwa-maskable-512.png`（全出血 `#111`，内容缩至中心 80% 安全区，可被系统裁成圆形/水滴形）。
- **Apple Touch**：`public/apple-touch-icon.png`（180×180，满方形无圆角）。
- **生成方式**：`scripts/generate-pwa-icons.py` 用 headless Chrome 从 `favicon.svg` 渲染（统一 512 渲染后 downscale，避免小窗布局偏移）。
- **PWA 接入**：`public/manifest.webmanifest`（`display: standalone`、`theme_color`、shortcuts）+ `public/sw.js`（`kims-shell-v3`，缓存 Vite 哈希资源 / 静态图标，导航网络优先）+ 浮动安装按钮（`InstallAppButton` / `src/utils/pwaInstall.js`）。

---

## 六大页面 / Six Pages

| 页面 / Page | 路由 / Route | 角色 / Role | 数据来源 / Data |
|---|---|---|---|
| **首页 AI 推荐** | `/` `/search` | 输入 1–2 部参考片 → 渐进式 AI 问答 → 定制推荐；首页含电影节入口 + SEC.01–04 四张功能卡 | DeepSeek + TMDB（实时） |
| **音乐墙 Music Wall** | `/music-wall` | 音乐发现（今日音乐精选 6 项 + 四分类折叠卡：每类每日 +3、每周最多 18，周日暂停）/ 特别企划（每日 +6、每周最多 36）/ 音乐墙档案（全量去重、筛选、搜索、分页） | `public/api/music-wall.json`（每日管道）+ Admin KV 覆盖层 |
| **周情报 Intelligence** | `/intelligence` | 每日摘要 / 今日精选 / 即将上映，总览 / 电影 / 剧集 / 电影节精选 / 搜索 | `public/api/*.json`（每日流水线生成） |
| **影视墙 Wall** | `/wall` | 电影墙 / 剧集墙 / 社区墙（`?type=tv` / `?type=community`），今日电影 / 剧集精选、搜索与筛选、分页 | `public/api/wall.json` / `tvwall.json` + 社区 KV |
| **电影节 Festivals** | `/festivals` | 11 个国际电影节排片：今天 / 本周 / 月历 / 电影节购票 / 变更记录 + 单届详情 | `public/api/festivals*.json`（Worker Cron 每 30 分钟触发抓取） |
| **我的数据 My Data** | `/my-data` | 收藏（想看 ★ / 喜欢 ♥ 两态 × 电影 / 剧集 / 音乐 三类 = 6 组）、搜索与推荐历史、加密导出 / 导入、跨设备迁移码 | 浏览器本地存储 + discover worker |

另有 `/admin`（管理后台，口令登录）与 `/entry`（开屏四图入口）。旧 `/discover`、`/intelligence/music` 均重定向到 `/music-wall`。

---

## ⭐ 我的收藏体系 / Favorites

- **6 组细分**：想看 / 想听、喜欢 × 电影、剧集、音乐（`src/utils/favoriteGroups.js`，顺序固定）；**空分类不显示**——没有收藏的那组直接不占位。想看的图标是黄星、想听是音符、喜欢是粉心。
- **右侧悬浮按钮组（4 个）**：安装应用（仅可安装时出现）→ **我的收藏（购物车）** → 语言切换 → 分享，全站常驻，统一 hover 变色 + 按下位移。
- **购物车浮层**：复用详情页外框（黑底 + 品红粗边 + 像素标题），六组折叠卡片，**大图 / 小图**两种视图（大图与首页「我收藏的卡片」同排版），手机端返回手势 / ESC / 点遮罩 / ✕ 均可关闭；浮层内分享的是**购物车内容本身**。开门时四个悬浮按钮抬到浮层之上，保持可见可点。
- **详情页「想看 / 想听 · 喜欢」**：影视剧详情按钮是「想看 / 喜欢」，音乐作品是「想听 / 喜欢」；并入操作按钮行右侧（不单开区块、不改卡片尺寸），8-bit 硬阴影 + 轻微倾斜。覆盖影视墙详情、情报卡片详情、音乐墙详情、AI 推荐详情、每日精选、推荐对详情。
- **卡片图片分享**：分享面板新增「卡片图片」——按电脑版排版渲染（手机上导出也是电脑版），底部附二维码信息栏，可保存或复制；画布按 12M 像素 / 16000 单边自动降采样，收藏再多也能出图；截图里自动隐藏视图切换、删除等交互按钮。
- **收藏标题随信息源更新**：信息源补上官方中文名后，流水线周频重查 TMDB 别名，前端启动时把已保存收藏卡片里的非中文标题升级为中文（`src/utils/favoriteSync.js`，每人每天一次，只做「非中文 → 中文」）。
- **首页折叠区**：「我收藏的卡片 / 我的推荐历史 / 像素游戏 / 存储概览」统一可折叠，默认折叠；首页点收藏卡片进详情再关闭会回到首页。

---

## 架构 / Architecture

```
浏览器 (React 18 + Vite SPA)
  └── Cloudflare Pages 项目 kims-video  ← bloodyrex.xyz 真身（GitHub Pages 仅旁路备份）

API 层：api.bloodyrex.xyz → Router Worker「kims-video」(workers/router.js)
  ├── 内置 /poster-proxy（TMDB / coverartarchive 图片代理 + 边缘缓存）
  ├── /discover/*  /wall/*  /migrate/*  → kims-video-discover（含公开 /wall/music-wall/state）
  ├── /admin/*                          → kims-video-admin
  ├── /api/wall/*                       → kims-video-wall
  ├── /intelligence/{digest,subscribe,send-digest,send-test,unsubscribe} → kims-video-digest
  ├── /intelligence/*（其余）            → kims-video-intel
  ├── /resources/*                      → kims-video-resources（影视资源检索：TMDB 标题 → PanSou 主 + Cue 公开网关补充并发 → 匹配排序（来源质量降权/屏蔽）→ PanSou 链接校验 → KV res:v3 缓存；含 /resources/diagnostics 诊断）
  └── POST /*（AI 推荐 / AI 搜索）        → kims-video-intel（通用 AI 代理）

存储：Cloudflare KV（DISCOVER_KV / SUBSCRIBE_KV）+ 边缘缓存 + 仓库内静态 JSON（public/api/、data/festivals/）
外部：DeepSeek（AI）、TMDB v4（影视）、PanSou 网盘搜索 API（公开社区实例 pan.ailinux.de，`PANSOU_API_BASE` 可配多地址主备；`/api/search` + `/api/check/links` + `/api/health`）、Cue 公开检索网关（cue-api.nyork.cn / cue.mukicheung.com，仅 /v1/search + /v1/resolve）、影评/剧评 RSS（IndieWire Movies / IndieWire Shows / The Film Stage / MUBI Notebook / The Playlist / TVLine / Collider TV；Letterboxd Journal 与 The A.V. Club TV 因 Cloudflare 403 预置停用；Rotten Tomatoes 无可用的官方 RSS 未接入）、Bandcamp Daily / Pitchfork / The Quietus / Stereogum / Blow 吹音乐（音乐墙 RSS）、Modern Jazz Today（WP REST 专辑）、Apple Music 热门专辑榜（Apple Marketing Tools RSS JSON）、Apple iTunes Search/Lookup API 与网易云音乐公开搜索（仅离线解析直达链接与 30 秒试听，不抓取音频流）、Resend（邮件）、电影节官方站点
```

7 个 Worker 均为**自包含机械切片**（互不 import，避免 KV 前缀漂移）。部署顺序固定：6 个子 worker（`workers_dev=false`，无公网路由）→ router（保住 `api.bloodyrex.xyz` 自定义域名）。`kims-video-resources` 是唯一会 import 共享纯函数模块（`scripts/resource-match.mjs`）的 worker。

---

## 自动化 / Automation

| 任务 | 时间（北京） | 触发 |
|---|---|---|
| 情报数据抓取（movies / tv / coming / wall / digest） | 01:28 | `intelligence-daily.yml` cron `28 17 * * *`，失败重试 3 次；内含影评/剧评 RSS 采集 → TMDB 对齐 → 合入 movies/tv |
| 音乐墙采集与链接解析（Bandcamp / Pitchfork / Quietus / Stereogum / Blow / Modern Jazz Today / Apple Music 热门榜 + iTunes/网易云直达链接与试听） | 01:28 | `intelligence-daily.yml` 内独立 step（`scripts/music-wall-pipeline.mjs` + `music-wall-resolver.mjs`，七来源隔离） |
| 电影节日历抓取 | 每 30 分钟（:07 / :37） | Cloudflare Worker Cron（`kims-video-discover`）→ `workflow_dispatch` 触发 `festival-daily.yml`；脚本按站点状态节流，无变化不 commit |
| 每日邮件摘要（主） | 06:28 | `digest-backup.yml` 调 Worker `/intelligence/send-digest`（音乐板块取音乐墙今日精选） |
| 每日邮件摘要（备） | 06:35 | digest worker Cron `35 22 * * *`，KV 幂等标记防重发 |
| 前端部署 | push 后 | `deploy-frontend.yml`：`verify.mjs` 门禁 → build → Cloudflare Pages |
| Worker 部署 | push 后 | `deploy-worker.yml`（Node 24）：6 子 worker + router |

数据流水线结果直接 commit 回仓库（`[data]` 提交），前端消费静态 JSON——站点无需人工维护。

---

## 项目结构 / Project Structure

```
src/
├── App.jsx                       # 路由表（/ /music-wall /intelligence /wall /festivals /my-data /admin /entry）
├── i18n.jsx                      # zh-CN / en-US 双语
├── components/
│   ├── NewHomePage.jsx           # 首页（AI 推荐 + 内嵌面板）
│   ├── NewSplash.jsx             # 首页四宫格卡片 + 电影节入口
│   ├── MusicWallPage.jsx         # 音乐墙（音乐发现 / 特别企划 / 音乐墙档案）
│   ├── IntelligencePage.jsx      # 周情报（总览 / 电影 / 剧集 / 电影节精选 / 搜索）
│   ├── IntelViews/FestivalPicksView.jsx  # 周情报 · 电影节精选（按电影节来源筛选）
│   ├── WallPage.jsx              # 影视墙（电影墙 / 剧集墙 / 社区墙）
│   ├── FestivalCalendarPage.jsx  # 电影节（今天 / 本周 / 月历 / 电影节购票 / 变更 + 详情）
│   ├── MyDataPage.jsx / MyDataPanel.jsx  # 我的数据：独立页 + 首页内嵌版，共享逻辑需同步改
│   ├── AdminPage.jsx             # 管理后台（卡片审核 / 参数配置 / 电影节授权 / 音乐墙覆盖层）
│   ├── FavGroup.jsx / SafeCover.jsx / PlatformLink.jsx  # 折叠收藏卡 / 封面降级 / 平台 App 深链
│   ├── PixelAvatar.jsx           # 像素分身（仅桌面端显示，内嵌 public/pixel-avatar-v16.html）
│   ├── FavoritesCart.jsx         # 右侧悬浮购物车浮层（6 组折叠 + 大图/小图 + 浮层分享）
│   ├── DetailFavButtons.jsx      # 详情页「想看 / 想听 · 喜欢」8-bit 按钮
│   ├── ShareButton.jsx           # 悬浮分享面板（详情 / 购物车 / 页面三级上下文 + 卡片图片）
│   ├── InstallAppButton.jsx      # PWA 安装按钮（beforeinstallprompt 单例捕获）
│   ├── CartImageModal.jsx        # 卡片图片预览 / 保存 / 复制弹窗
│   ├── ResourceSection.jsx       # 详情页「下载资源」区块（默认 1 条 + 折叠其余；有效性标签 + 展开懒校验；data-capture-hide 不进分享图）
│   └── Cards.jsx / IntelCards.jsx / DetailModals.jsx / SiteFooter.jsx ...
├── hooks/                        # useMovieDetail / useJsonData / useMusicWallData / usePeopleSearch / useActiveTabScroll / useOverlayLock
├── logic/useMovieEngine.js       # 推荐引擎
├── services/                     # api / adminApi / discoverApi / resourcesApi / migrationApi / prompts / seo / aiConfig
└── utils/                        # personalStore / favoriteGroups / favoriteSync / captureDetailImage / detailShare / favFly / resourceTags / pwaInstall / musicWall / appLinks / poster / cache / stylePreference / url

workers/                          # 7 个 Worker 源码：router + discover / intel / digest / admin / wall / resources
wrangler.toml                     # router（[[services]] 绑定 6 个子 worker）
wrangler.{discover,intel,digest,admin,wall,resources}.toml
config/                           # music-wall.config.js、intel-rss.config.js、intelligence.config.js、壁纸主题/尺寸
scripts/                          # fetch-intelligence-data.js、intel-rss-pipeline.mjs / intel-rss-lib.mjs、music-wall-pipeline.mjs、music-wall-resolver.mjs、resource-match.mjs（资源名解析/匹配/排序纯函数）、festivals/*（11 站 adapter）
data/festivals/                   # registry / snapshots / changes / raw 快照
public/api/                       # 线上消费的静态 JSON 快照（含 rss-intel.json 累积状态、rss-intel-sources.json 采集状态）
public/entry/                     # 开屏四图（横/竖屏）
docs/SYSTEM-MANUAL.md             # 系统手册（算法与运维）
tests/e2e/                        # CDP 端到端用例
```

---

## 部署 / Deploy

### 前端
push `main`（`src/**`、`public/**`、`index.html`、`vite.config.*`、`package.json`）→ `deploy-frontend.yml`：
`npm ci` → `node scripts/festivals/verify.mjs`（未授权详情文件阻断门禁）→ `npm run build` → `wrangler pages deploy dist --project-name kims-video`。
GitHub Pages 步骤为 `continue-on-error` 的旁路，不影响线上。

### Worker
push `workers/**` / `wrangler*.toml` / 壁纸配置 → `deploy-worker.yml`：先 6 个子 worker，最后 router（`kims-video-resources` 与 discover/intel/digest 共用 `TMDB_API_READ_ACCESS_TOKEN` secret；PanSou 若开启认证，可配同名 GitHub Secrets `PANSOU_TOKEN` 或 `PANSOU_USER`/`PANSOU_PASS`，未配自动跳过）。

### Actions Secrets
`CLOUDFLARE_API_TOKEN` · `CLOUDFLARE_ACCOUNT_ID` · `TMDB_API_READ_ACCESS_TOKEN` · `DEEPSEEK_API_KEY` · `RESEND_API_KEY` · `DIGEST_SECRET`（可选：`PANSOU_TOKEN` / `PANSOU_USER` / `PANSOU_PASS`，仅当 PanSou 实例开启 AUTH_ENABLED）
Worker 运行时密钥（如 `ADMIN_PASSWORD`）用 `wrangler secret put` 手动维护。

### 本地开发
```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # prebuild 生成 sitemap，postbuild 生成类型页/详情页
```

---

## 🆕 近期更新 / Recent Updates（2026-12）

- **下载资源双引擎（2026-12-30，2026-12-31 补强 + Phase E）**：详情页卡片最后一块「下载资源」——主动点「搜索资源」才请求 `/resources/search`（TMDB 标题/原名/别名 → **PanSou 主**（网盘分享 + 磁力，公开社区实例 `pan.ailinux.de`，`PANSOU_API_BASE` 可配主备）+ **Cue 补充**（磁力）并发 → 统一匹配+排序+去重 → **链接有效性校验** → KV `res:v3:*` 7 天缓存，空结果 2 天，读取回退兼容 v2/v1 旧键）。资源卡片带网盘类型/PanSou·Cue 来源标签 + 有效性标签（`已验证` / `未确认`），按类型给「打开链接 / 复制链接 / 复制提取码 / 复制磁力」；默认 1 条 + 折叠其余，整块 `data-capture-hide` 不进图片；未上映/刚上映有提示，音乐无入口。2026-12-31 补强：单家失败不再覆盖另一家旧缓存（沿用结果标「上次结果」）、`providers.{pansou,cue}` 增加各自耗时 `ms`、`/resources/health` 增加 `searchStats` 最近搜索成功率、新增 worker 集成测试（`tests/unit/resources-worker.test.mjs`）。
- **链接有效性校验（Phase E，2026-12-31）**：检索时对排序后头部 N 条（`RESOURCE_CHECK_TOP_N`，默认 8）网盘链接调用 PanSou `/api/check/links`（单条并发 ≤6、超时 4s，磁力/ed2k 跳过）；`ok` → 已验证、`bad` → 从结果剔除、`uncertain/unsupported/超时` → 保留但降级标「未确认」；校验结果缓存 KV `res:link:*`（ok/bad 6h、unknown 30min，`refresh=true` 强制重检）；缓存命中时若校验时间超过 6h 会顺带重检并淘汰失效条目；新增 `POST /resources/check` 供前端展开「其余 N 条」时按 id 懒校验；`/resources/health` 输出 `linkCheck {configured,lastCheckAt,okRate,checked24h,states24h}`（KV `res:linkstats:v1` 按小时分桶）；结果缓存升到 `res:v3`。详见 docs/SYSTEM-MANUAL.md §6.11。
- **来源质量反馈闭环与作品诊断（2026-12-31，A/B）**：链接校验结果按 `origin`（PanSou 插件/频道，如 `plugin:melost`、`tg:xxx`）累计进 `res:linkstats:v1.origins`；排序时高失效率来源降权（样本 ≥3、失效率 >25% 起扣分，上限 45，只降同档不跨匹配档位），坏链 ≥8 且失效率 ≥85%（样本 ≥10）时直接屏蔽该来源；来源失败/检索失败写入 `res:events:v1`（最近 30 条，14 天过期）；结果 payload 增 `dropped`（被剔除的失效链接明细）；新增 `GET /resources/diagnostics?type=&tmdbId=&season=` 只读诊断（查询词 / 各来源耗时 / 校验汇总 / 被剔除明细 / 来源质量 / 最近事件）；`/resources/health` 增 `origins {tracked,blocked,top}`；详情页「下载资源」增「诊断：为什么是这些结果？」入口与面板。
- **豆瓣「想看」导入 + 转移数据弹框改版（2026-12-31）**：首页「我的数据 → 转移数据」弹框内**第一区块**为「豆瓣想看导入」——粘贴豆瓣公开想看页链接（`movie.douban.com/people/<ID>/wish`）经 `GET /resources/douban/wish` 读取（worker 抓公开页并解析标题 / 原名 / 别名，Cache API 缓存 10 分钟，不占 KV 写额度；被豆瓣反爬/非公开时返回 `blocked` / `not_public` 并提示改用文字粘贴），或直接粘贴一行一部片名；用户可点「保存此链接」把片单链接存到本机（`localStorage: kims:douban:savedLinks:v1`，最多 5 条），下次点「已存链接」即可填入并解析。TMDB 匹配按「主标题 → 去第 N 季 → 豆瓣原名/别名（中文 zh-CN、原名 en-US）」逐个变体检索，带季名的条目放宽年份并优先剧集（worker `searchTMDBList` 缓存 v4：电影/剧集按热度合并排序，避免同名剧集被电影挤出前 5），完整片单按 worker 返回的 `nextStart` 游标读取（`readAllDoubanWish`：首段拿总数与步长，其余各段并发 2 路读取，每次请求最多 4 页 / 60 条，上限 600 部，界面显示读取进度），预览勾选后导入为本地「想看」收藏（`tmdb:<id>`，已收藏自动跳过）。豆瓣导入方框右上角新增 ? 问号按钮（沿用 AI 推荐页问号样式）打开「如何获取豆瓣『想看』网页链接」步骤指引（仅网页端）；精简弹框文字介绍；生成/粘贴迁移码共用 `MigrateCodeTextarea`：短码按框宽自动放大占满整行并水平/垂直居中（验证码风格），长码自动回退紧凑等宽；Footer 首位新增「首页」(`/`)，移动端链接两端对齐并显示与桌面端一致的竖线分隔（admin 像素点绝对定位不参与排布，仍可点击）。
- **Footer 调整（2026-12-31）**：页脚首位新增「首页」（`/`），保留「AI 推荐」（`/search`）；移动端链接两端对齐（隐藏竖线分隔），桌面端保持居中 + 竖线分隔。
- **电影节购票 / 本周影片**：本周页按电影节可折叠展示本周放映影片（小海报），点影片卡片直接打开影片详情浮层；海报走 poster-proxy 三级回退；打开详情浮层时右侧悬浮按钮保持可见可点。
- **收藏按钮飞入动画**：卡片/详情页点收藏后，8-bit 像素块从收藏按钮阶梯跳进右侧「我的收藏」购物车按钮并触发落点脉冲（`src/utils/favFly.js`）。
- **收藏按时间排序 + 电影节海报/月历分色/本周影片（2026-12-31）**：我的收藏 6 个分组内默认按上映时间倒序（`sortFavoritesByTime`，对齐电影墙 `releaseDate` 降序、无日期沉底按收藏时间；`makeEntry` 记录 `releaseDate`，`favoriteSync` 每日从 `festival-films.json` / `wall.json` / `tvwall.json` 为旧收藏补全日期与海报）；电影节日历：月历按电影节分色标注（格内名称 / 图例 / 选中日），本周页新增「本周放映影片」按活跃电影节可折叠分类（小海报 + 片名 + 场次）且排片行显示小海报，电影节详情页排片总表与影片目录同样显示小海报；新增 `scripts/festivals/resolve-posters.mjs` 经 worker `festival-resolve` 增量解析海报到 `data/festivals/film-posters.json`（`run.mjs` 发布时合并进详情，`festival-daily.yml` 每轮预算 80 部），`workers/intel.js festival-resolve` 改用英文 credits 校验导演。
- **推荐结果「完整资料」修复**：之前一律按 movie 取详情，剧集条目会解析成同 tmdbId 的另一部电影（如 无敌少侠 → The Music Box Kid）；现按条目类型取 tv/movie，并把 `&type=tv` 写进 URL；进入详情页强制回到页面顶部。
- **购物车收藏详情浮层层级**：`FavoriteDetailModal` 在购物车内由 `z-[60]` 改为 `z-[53]`（高于购物车 50、低于右侧悬浮按钮 55），手机端右侧分享/收藏/语言按钮不再被遮挡。
- **收藏体系**：6 组分类 + 空分类不显示 + 右侧悬浮购物车（大图 / 小图、手势返回、浮层分享）+ 详情页「想看 / 想听 · 喜欢」按钮 + 卡片图片导出（自动降采样，手机也导出电脑版排版）+ 收藏标题随信息源中文名同步。
- **精选单元与周情报电影节精选同源**：两者都读 `public/api/festival-films.json`（266 部，按 7 个电影节分组），影视墙精选单元支持按电影节二级筛选与卡片角标。
- **音乐墙**（`/music-wall`）：七来源采集 + 每日 6 项精选 + 特别企划 + 全量档案；Apple Music 区域直链、Bandcamp 直链、网易云实体链接与 30 秒试听；614 条 DeepSeek 译名（`zhMap`）。
- **周情报**：影评 / 剧评 RSS 推荐（多来源累积、TMDB 对齐、来源记录展示）、自然周切分、预告片预览、详情页想看 / 喜欢。
- **影视墙**：电影墙 / 剧集墙 / 社区墙三墙合一，精选单元 266 部。
- **PWA**：安装按钮位于右侧悬浮组首位（安装 → 收藏 → 语言 → 分享）；线上核验 installability 无报错、Service Worker 接管、点击可唤起安装弹窗。
- 全站细节请以 [docs/SYSTEM-MANUAL.md](docs/SYSTEM-MANUAL.md)（2026-12-30 基线）为准。

---

## 技术栈 / Tech Stack

| 层 | 技术 |
|---|---|
| 构建 | Vite 6（CI Node 24） |
| 前端 | React 18.3 + React Router 7 + Tailwind CSS 4 |
| 后端 | Cloudflare Workers ×7（ESM + Service Bindings） |
| 存储 | Cloudflare KV + 边缘缓存 + 仓库静态 JSON |
| AI | DeepSeek Chat（推荐问答 / 摘要 / 翻译） |
| 数据 | TMDB v4 · Bandcamp Daily / Pitchfork / The Quietus / Stereogum / Blow / Modern Jazz Today / Apple Music 榜单 · iTunes Search API · 网易云公开搜索（链接解析）· 电影节官方站点（BIFF 釜山、BFI、Cannes、HKIFF、IDFA、IFFR、Venice、SIFF 上海、JCC 迦太基、Les Arcs、WFFT 东京） |
| 邮件 | Resend（`digest@bloodyrex.xyz`） |
| 部署 | Cloudflare Pages + GitHub Actions |

---

MIT © BLOODYREX (Rex Huang)
