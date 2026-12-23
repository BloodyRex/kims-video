# Kim's Video — AI Entertainment Platform / AI 娱乐推荐平台

**线上：** [bloodyrex.xyz](https://bloodyrex.xyz) · **API：** `https://api.bloodyrex.xyz`

> 📘 完整系统逻辑（算法公式、KV 结构、端点、运维）见 [docs/SYSTEM-MANUAL.md](docs/SYSTEM-MANUAL.md) · 面向使用者的操作说明见 [使用手册.md](使用手册.md)

![Tech Stack](https://img.shields.io/badge/React-18-61DAFB?logo=react)
![Tech Stack](https://img.shields.io/badge/Vite-6-646CFF?logo=vite)
![Tech Stack](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss)
![Tech Stack](https://img.shields.io/badge/Cloudflare_Workers_×6-F38020?logo=cloudflare)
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
    <td width="50%"><img src="docs/screenshots/festivals.jpg" alt="电影节" /><br/><sub><b>电影节 Festivals</b> — 11 个国际电影节排片：今天 / 本周 / 月历 / 电影节库 / 变更记录 + 每日摘要与精选单元</sub></td>
    <td width="50%"><img src="docs/screenshots/my-data.jpg" alt="我的数据" /><br/><sub><b>我的数据 My Data</b> — 收藏（想看 ★ / 喜欢 ♥）、搜索与推荐历史、加密导出 / 导入、跨设备迁移码</sub></td>
  </tr>
</table>

> 截图取自线上 [bloodyrex.xyz](https://bloodyrex.xyz)（2026-12-22），已含最新版：音乐墙（七来源采集 + 简要链接/试听解析 + 今日音乐精选 + 每周循环 / 每日累加 + 特别企划）、折叠卡片收藏、影视墙今日精选、电影节今日折叠分组、周情报电影节精选、移动端适配与 PWA 安装。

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
| **电影节 Festivals** | `/festivals` | 11 个国际电影节排片：今天 / 本周 / 月历 / 电影节库 / 变更记录 + 单届详情 | `public/api/festivals*.json`（Worker Cron 每 30 分钟触发抓取） |
| **我的数据 My Data** | `/my-data` | 收藏（想看 ★ / 喜欢 ♥ 两态）、搜索与推荐历史、加密导出 / 导入、跨设备迁移码 | 浏览器本地存储 + discover worker |

另有 `/admin`（管理后台，口令登录）与 `/entry`（开屏四图入口）。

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
  └── POST /*（AI 推荐 / AI 搜索）        → kims-video-intel（通用 AI 代理）

存储：Cloudflare KV（DISCOVER_KV / SUBSCRIBE_KV）+ 边缘缓存 + 仓库内静态 JSON（public/api/、data/festivals/）
外部：DeepSeek（AI）、TMDB v4（影视）、影评/剧评 RSS（IndieWire Movies / IndieWire Shows / The Film Stage / MUBI Notebook / The Playlist / TVLine / Collider TV；Letterboxd Journal 与 The A.V. Club TV 因 Cloudflare 403 预置停用；Rotten Tomatoes 无可用的官方 RSS 未接入）、Bandcamp Daily / Pitchfork / The Quietus / Stereogum / Blow 吹音乐（音乐墙 RSS）、Modern Jazz Today（WP REST 专辑）、Apple Music 热门专辑榜（Apple Marketing Tools RSS JSON）、Apple iTunes Search/Lookup API 与网易云音乐公开搜索（仅离线解析直达链接与 30 秒试听，不抓取音频流）、Resend（邮件）、电影节官方站点
```

6 个 Worker 均为**自包含机械切片**（不互相 import，避免 KV 前缀漂移）。部署顺序固定：5 个子 worker（`workers_dev=false`，无公网路由）→ router（保住 `api.bloodyrex.xyz` 自定义域名）。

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
| Worker 部署 | push 后 | `deploy-worker.yml`（Node 24）：5 子 worker + router |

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
│   ├── FestivalCalendarPage.jsx  # 电影节（今天 / 本周 / 月历 / 电影节库 / 变更 + 详情）
│   ├── MyDataPage.jsx / MyDataPanel.jsx  # 我的数据：独立页 + 首页内嵌版，共享逻辑需同步改
│   ├── AdminPage.jsx             # 管理后台（卡片审核 / 参数配置 / 电影节授权 / 音乐墙覆盖层）
│   ├── FavGroup.jsx / SafeCover.jsx / PlatformLink.jsx  # 折叠收藏卡 / 封面降级 / 平台 App 深链
│   ├── PixelAvatar.jsx           # 像素分身（仅桌面端显示，内嵌 public/pixel-avatar-v16.html）
│   └── Cards.jsx / IntelCards.jsx / DetailModals.jsx / SiteFooter.jsx ...
├── hooks/                        # useMovieDetail / useJsonData / useMusicWallData / usePeopleSearch / useActiveTabScroll / useOverlayLock
├── logic/useMovieEngine.js       # 推荐引擎
├── services/                     # api / adminApi / discoverApi / migrationApi / prompts / seo / aiConfig
└── utils/                        # personalStore / musicWall / appLinks / poster / cache / stylePreference / url

workers/                          # 6 个 Worker 源码：router + discover / intel / digest / admin / wall
wrangler.toml                     # router（[[services]] 绑定 5 个子 worker）
wrangler.{discover,intel,digest,admin,wall}.toml
config/                           # music-wall.config.js、intel-rss.config.js、intelligence.config.js、壁纸主题/尺寸
scripts/                          # fetch-intelligence-data.js、intel-rss-pipeline.mjs / intel-rss-lib.mjs、music-wall-pipeline.mjs、music-wall-resolver.mjs、festivals/*（11 站 adapter）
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
push `workers/**` / `wrangler*.toml` / 壁纸配置 → `deploy-worker.yml`：先 5 个子 worker，最后 router。

### Actions Secrets
`CLOUDFLARE_API_TOKEN` · `CLOUDFLARE_ACCOUNT_ID` · `TMDB_API_READ_ACCESS_TOKEN` · `DEEPSEEK_API_KEY` · `RESEND_API_KEY` · `DIGEST_SECRET`
Worker 运行时密钥（如 `ADMIN_PASSWORD`）用 `wrangler secret put` 手动维护。

### 本地开发
```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # prebuild 生成 sitemap，postbuild 生成类型页/详情页
```

---

## 技术栈 / Tech Stack

| 层 | 技术 |
|---|---|
| 构建 | Vite 6（CI Node 24） |
| 前端 | React 18.3 + React Router 7 + Tailwind CSS 4 |
| 后端 | Cloudflare Workers ×6（ESM + Service Bindings） |
| 存储 | Cloudflare KV + 边缘缓存 + 仓库静态 JSON |
| AI | DeepSeek Chat（推荐问答 / 摘要 / 翻译） |
| 数据 | TMDB v4 · Bandcamp Daily / Pitchfork / The Quietus / Stereogum / Blow / Modern Jazz Today / Apple Music 榜单 · iTunes Search API · 网易云公开搜索（链接解析）· 电影节官方站点（BIFF 釜山、BFI、Cannes、HKIFF、IDFA、IFFR、Venice、SIFF 上海、JCC 迦太基、Les Arcs、WFFT 东京） |
| 邮件 | Resend（`digest@bloodyrex.xyz`） |
| 部署 | Cloudflare Pages + GitHub Actions |

---

MIT © BLOODYREX (Rex Huang)
