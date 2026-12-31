#!/usr/bin/env node
/**
 * Festival Calendar —— 每日/高频更新编排
 *
 * 数据流（严格单向，AI 不参与事实）：
 *   Official Source → Fetch/Parse → Normalize → Validate → Store → Change Detection → Publish
 *
 * 用法：
 *   node scripts/festivals/run.mjs                  # 按注册表状态节流（CI 每 30 分钟调用一次）
 *   node scripts/festivals/run.mjs --force          # 忽略节流，立即重抓
 *   node scripts/festivals/run.mjs --only=biff-2026 # 只处理某届
 *   node scripts/festivals/run.mjs --proxy=http://127.0.0.1:7897   # 本地（被墙环境）走代理
 *   node scripts/festivals/run.mjs --dry-run        # 只抓取与校验，不写盘
 *
 * 失败安全：任何一步失败都保留旧数据，绝不发布更差的结果（见 normalize.validate 的硬性规则）。
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createFetcher, nowIso, daysBetween } from "./lib.mjs";
import { normalize, validate } from "./normalize.mjs";
import { detectChanges, summarize } from "./diff.mjs";
import { buildPublished, registryOnlyStore, blockedEditions, authorizationAllows, GATE_ENFORCED } from "./publish.mjs";
import { withFilmPosters } from "./posters.mjs";
import * as biff from "./adapters/biff.mjs";
import * as idfa from "./adapters/idfa.mjs";
import * as bfi from "./adapters/bfi.mjs";
import * as hkiff from "./adapters/hkiff.mjs";
import * as venice from "./adapters/venice.mjs";
import * as cannes from "./adapters/cannes.mjs";
import * as iffr from "./adapters/iffr.mjs";
import * as siff from "./adapters/siff.mjs";
import * as jcc from "./adapters/jcc.mjs";
import * as lesarcs from "./adapters/lesarcs.mjs";
import * as wfft from "./adapters/wfft.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..");
const DATA_DIR = join(ROOT, "data", "festivals");
const EDITIONS_DIR = join(DATA_DIR, "editions");
const SNAPS_DIR = join(DATA_DIR, "snapshots");
const API_DIR = join(ROOT, "public", "api");
const API_FEST_DIR = join(API_DIR, "festivals");

const ADAPTERS = { biff, idfa, bfi, hkiff, venice, cannes, iffr, siff, jcc, lesarcs, wfft };
const CHANGES_MAX = 1000;

const args = process.argv.slice(2);
const flag = (name) => args.some((a) => a === `--${name}`);
const opt = (name, dflt = null) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};

const FORCE = flag("force");
const DRY = flag("dry-run");
const PUBLISH_ONLY = flag("publish-only");
const ONLY = opt("only");
const PROXY = opt("proxy");
const SNAPSHOT = opt("snapshot"); // 离线快照目录：用本地已抓页面替代网络抓取（未获授权时的合规模式）
const log = (...a) => console.log(...a);

/**
 * 离线快照 fetcher —— 与 createFetcher 返回的 fetchText 同签名。
 * 从 SNAPSHOT 目录读取已抓取的页面，绝不发起网络请求。
 * 映射：/schedule → schedule.html；/period(/…) → period.html；/movie/:slug（兼容旧 /film/:slug）→ films/<slug>.html
 */
function createSnapshotFetcher(dir) {
  const resolve = (url) => {
    let pathname = url;
    try {
      pathname = new URL(url).pathname;
    } catch {
      /* keep raw */
    }
    if (pathname === "/schedule" || pathname === "/schedule/") return join(dir, "schedule.html");
    if (pathname === "/period" || pathname === "/period/" || /^\/period\/.+/.test(pathname))
      return join(dir, "period.html");
    const fm = pathname.match(/^\/(?:film|movie)\/([^/]+)\/?$/);
    if (fm) return join(dir, "films", `${fm[1]}.html`);
    return null;
  };
  async function fetchText(url, { label = url } = {}) {
    const p = resolve(url);
    if (!p || !existsSync(p)) {
      return { ok: false, status: 0, error: `snapshot missing: ${p || url}`, url, label };
    }
    try {
      return { ok: true, status: 200, body: readFileSync(p, "utf8"), url };
    } catch (e) {
      return { ok: false, status: 0, error: String(e?.message || e), url, label };
    }
  }
  return { fetchText, proxy: null, snapshot: dir };
}

const readJson = (p, fallback) => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
};
const writeJson = (p, obj) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(obj, null, 1) + "\n");
};

function localDay(iso, timeZone) {
  try {
    return new Date(iso).toLocaleDateString("en-CA", { timeZone });
  } catch {
    return iso.slice(0, 10);
  }
}

/** 按注册表状态决定本次是否抓取（>30天 24h / ≤30天 6h / 进行中 30min / 排片待发布 立即） */
function fetchIntervalMinutes(edition, lastStatus, now) {
  const tz = edition.timezone || "UTC";
  const today = localDay(now, tz);
  const policy = edition.fetch || { farHours: 24, nearDays: 30, nearHours: 6, liveMinutes: 30 };
  const live = today >= edition.startDate && today <= edition.endDate;
  if (live) return policy.liveMinutes ?? 30;
  const daysToStart = daysBetween(today, edition.startDate);
  if (daysToStart <= (policy.nearDays ?? 30)) {
    // 节目/排片尚未公布时，官网随时可能上线 —— 用更高频率
    const pending = lastStatus?.statusDetail && lastStatus.statusDetail.schedule !== "LIVE";
    return pending ? Math.max(30, Math.round((policy.nearHours ?? 6) * 60 / 2)) : (policy.nearHours ?? 6) * 60;
  }
  return (policy.farHours ?? 24) * 60;
}

function isDue(edition, state, now) {
  const last = state?.editions?.[edition.id];
  if (!last?.lastFetchedAt) return { due: true, reason: "never fetched" };
  if (FORCE) return { due: true, reason: "forced" };
  if (SNAPSHOT) return { due: true, reason: "snapshot mode" };
  const interval = fetchIntervalMinutes(edition, last, now);
  const ageMin = (Date.parse(now) - Date.parse(last.lastFetchedAt)) / 60000;
  if (ageMin >= interval) return { due: true, reason: `age ${Math.round(ageMin)}min ≥ ${interval}min` };
  return { due: false, reason: `age ${Math.round(ageMin)}min < ${interval}min` };
}

async function main() {
  const now = nowIso();
  const registry = readJson(join(DATA_DIR, "registry.json"), { festivals: [] });
  const state = readJson(join(DATA_DIR, "state.json"), { editions: {} });
  const changeLog = readJson(join(DATA_DIR, "changes.json"), { changes: [] });
  const fetchTextOpts = { proxy: PROXY };
  const { fetchText } = SNAPSHOT ? createSnapshotFetcher(SNAPSHOT) : createFetcher(fetchTextOpts);

  const report = { at: now, proxy: !!PROXY, force: FORCE, editions: [], errors: [] };

  for (const festival of registry.festivals || []) {
    for (const edition of festival.editions || []) {
      if (ONLY && edition.id !== ONLY) continue;
      const storePath = join(EDITIONS_DIR, `${edition.id}.json`);
      const previous = readJson(storePath, null);
      const st = state.editions[edition.id] || {};
      const { due, reason } = isDue(edition, state, now);
      const entry = { slug: edition.id, due, reason, status: previous?.status || null };

      const adapter = festival.adapter ? ADAPTERS[festival.adapter] : null;
      if (!adapter) {
        entry.action = "registry-only (no adapter)";
        report.editions.push(entry);
        continue;
      }
      if (PUBLISH_ONLY) {
        entry.action = "skipped (publish-only)";
        report.editions.push(entry);
        continue;
      }

      // 授权闸门：只有明确放行（granted / testing）的届次才允许实时抓取 —— 缺失 / pending / 任何未知值
      // 一律跳过，仅允许 --snapshot 离线快照在本地生成。
      // 防止 CI 定时任务在未授权（或授权状态未知）情况下抓取受条款限制的站点（如 HKIFF）。
      const auth = edition.authorization || festival.authorization;
      // 统一授权规则（P1）：只有明确放行（granted / testing）才允许实时抓取 —— 与 verify.mjs / publish.mjs 门禁一致。
      // 缺失（undefined）与 pending / 任何未知值一律跳过，杜绝「状态未知即抓取」。
      if (!SNAPSHOT && !authorizationAllows(auth)) {
        entry.action = `skipped (authorization: ${auth ?? "missing"})`;
        entry.authorization = auth ?? null;
        report.editions.push(entry);
        continue;
      }

            if (!due) {
              entry.action = "skipped (throttled)";
              report.editions.push(entry);
              continue;
            }

            let raw;
            try {
              raw = await adapter.fetchEdition({ festival, edition, fetchText, log, snapshotDir: SNAPSHOT });
            } catch (e) {
              entry.action = "fetch failed";
              entry.error = String(e?.message || e);
              state.editions[edition.id] = {
                ...st,
                lastAttemptAt: now,
                failCount: (st.failCount || 0) + 1,
                lastError: entry.error,
              };
              report.editions.push(entry);
              report.errors.push(`${edition.id}: fetch threw ${entry.error}`);
              continue;
            }

            const store = normalize({ festival, edition, raw });
      const verdict = validate(store, previous);
      entry.parsed = {
        films: store.stats.films,
        screenings: store.stats.screenings,
        venues: store.stats.venues,
        days: store.stats.days,
        sourcesOk: store.sources.filter((s) => s.ok).length,
        sourcesTotal: store.sources.length,
        status: store.status,
        lifecycle: store.lifecycle,
      };
      entry.warnings = verdict.warnings;

      if (!verdict.ok) {
        entry.action = "REJECTED (kept previous data)";
        entry.errors = verdict.errors;
        state.editions[edition.id] = {
          ...st,
          lastAttemptAt: now,
          failCount: (st.failCount || 0) + 1,
          lastError: verdict.errors.slice(0, 3).join(" | "),
        };
        report.editions.push(entry);
        report.errors.push(`${edition.id}: ${verdict.errors.slice(0, 3).join(" | ")}`);
        continue;
      }

      if (DRY) {
        entry.action = "validated (dry-run, not written)";
        report.editions.push(entry);
        continue;
      }

      // 变更检测（写盘前先算，旧快照仍完整）
      const rawChanges = detectChanges(previous, store, { at: now, siteLabel: festival.name.en });
      const { changes, collapsed } = summarize(rawChanges);
      if (rawChanges.length) {
        changeLog.changes = [...changes, ...(changeLog.changes || [])].slice(0, CHANGES_MAX);
        changeLog.updated = now;
      }

      if (previous) writeJson(join(SNAPS_DIR, `${edition.id}.json`), previous);
      writeJson(storePath, store);
      writeJson(join(DATA_DIR, "changes.json"), changeLog);
      state.editions[edition.id] = {
        lastFetchedAt: store.fetchedAt,
        lastVerifiedAt: store.lastVerifiedAt,
        lastChangedAt: rawChanges.length ? now : st.lastChangedAt || null,
        lastStatus: store.status,
        statusDetail: store.statusDetail,
        lifecycle: store.lifecycle,
        counts: { films: store.stats.films, screenings: store.stats.screenings },
        failCount: 0,
        lastError: null,
        changesLastRun: rawChanges.length,
        collapsed,
      };
      entry.action = "updated";
      entry.changes = rawChanges.length;
      report.editions.push(entry);
      log(`[run] ${edition.id}: updated — ${store.stats.screenings} screenings, ${rawChanges.length} change record(s)`);
    }
  }

  // ── 发布：始终从磁盘上的「当前最佳数据」生成，保证局部失败也能发布 ──
  // 注意：--only 只约束「抓取」阶段；发布必须收录注册表内全部届次，
  // 否则单站运行（如 --only=idfa-2026）会把其它站从 public/api/festivals.json 索引里挤掉。
  const stores = [];
  for (const festival of registry.festivals || []) {
    for (const edition of festival.editions || []) {
      const store = readJson(join(EDITIONS_DIR, `${edition.id}.json`), null);
      if (store) stores.push(store);
      else if (!festival.adapter) stores.push(registryOnlyStore(festival, edition, now));
    }
  }

  // ── 发布授权门禁（P1）── 未明确放行（granted / testing）的届次不得进入任何公开产物。
  // 门禁在「写盘前」集中执行：详情文件也只写已放行届次，杜绝旧待授权数据被重新发布。
  // 注意：只决定「是否发布」，绝不修改 store 自身字段，也不改动磁盘上的 editions/*.json。
  // 影片海报（2026-12-31）：从 data/festivals/film-posters.json 缓存合并进 films（只加 poster 字段，
  // 不覆盖官方事实），详情页与本周页即可显示小海报。
  const posterCache = readJson(join(DATA_DIR, "film-posters.json"), null);
  const posterEntries = posterCache?.entries || {};
  const publishStores = stores.map((s) => withFilmPosters(s, posterEntries));
  const publishable = publishStores.filter((s) => authorizationAllows(s.festival?.authorization));
  report.blockedEditions = blockedEditions(publishStores);
  if (GATE_ENFORCED && report.blockedEditions.length) {
    log(
      `[run] authorization gate blocked ${report.blockedEditions.length} edition(s): ` +
        report.blockedEditions.map((b) => `${b.slug}(${b.authorization ?? "missing"})`).join(", ")
    );
  }

  if (!DRY && stores.length) {
    // 安全失败（P1）：没有任何届次获准发布（granted）时，绝不写盘。
    // 否则会把 0 卡片的索引与 0 条变更的 feed 静默覆盖到 public/api/**，
    // 造成「空索引」上线事故。此处选择保留既有公开产物不动，并以非零退出码中止。
    if (!publishable.length) {
      console.error(
        `[run] authorization gate: 0 of ${stores.length} edition(s) authorized (granted) — ` +
          `refusing to publish. public/api/** left untouched (no silent empty index/changes overwrite).`
      );
      report.published = { skipped: true, reason: "no authorized edition (safe-fail)", authorized: 0, total: stores.length };
      writeJson(join(ROOT, "data", "festivals", "last-run.json"), report);
      process.exit(1);
    }
    const published = buildPublished({ stores: publishStores, changes: changeLog.changes || [], now });
    for (const store of publishable) {
      const detail = { ...store };
      delete detail.warnings;
      detail.films = (detail.films || []).map(({ idx, ...rest }) => rest);
      writeJson(join(API_FEST_DIR, `${store.slug}.json`), detail);
    }
    writeJson(join(API_DIR, "festivals.json"), published.summary);
    writeJson(join(API_DIR, "festival-changes.json"), published.changesFeed);
    report.published = {
      festivals: published.summary.festivals.length,
      stats: published.summary.stats,
      detailFiles: publishable.map((s) => s.slug),
    };
    log(`[run] published public/api/festivals.json — ${JSON.stringify(published.summary.stats)}`);
  }

  if (!DRY) {
    state.updated = now;
    writeJson(join(DATA_DIR, "state.json"), state);
  }

  writeJson(join(ROOT, "data", "festivals", "last-run.json"), report);
  log("[run] report:\n" + JSON.stringify(report, null, 1));
  if (!stores.length) {
    console.error("[run] no edition store available — nothing published");
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("[run] fatal:", e);
  process.exit(1);
});
