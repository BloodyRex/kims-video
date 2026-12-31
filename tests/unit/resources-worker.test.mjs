import test from "node:test";
import assert from "node:assert/strict";
import worker, {
  pansouBases,
  pansouItems,
  checkableLink,
  normalizeCheckState,
  summarizeLinkStats,
} from "../../workers/resources.js";
import { normalizeLink } from "../../scripts/resource-match.mjs";

/**
 * workers/resources.js 集成测试（mock 全局 fetch / caches.default / KV）：
 * 覆盖任务书 §11 的集成场景：
 *  - PanSou 单独可用 / Cue 单独可用 / 双来源同时可用
 *  - PanSou 超时、Cue 正常 / Cue 超时、PanSou 正常 / 双来源都不可用
 *  - PanSou 仅返回部分异步结果（首查空 → 重查命中）
 *  - 重复资源合并 / 空结果缓存 / 缓存命中与刷新节流 / 单家失败保留旧缓存
 *  - 电影与剧集搜索 / /resources/health 多来源探针与成功率
 */

const BASE = "https://api.bloodyrex.xyz";
const IH_A = "a".repeat(40);
const IH_B = "b".repeat(40);
const IH_C = "c".repeat(40);

const PANSOU_QUARK = {
  url: "https://pan.quark.cn/s/aaa111",
  password: "ab12",
  note: "沙丘2 2024 4K REMUX 中字 64GB",
  datetime: "2026-12-28T09:00:00Z",
  source: "plugin:demo",
};
const PANSOU_MAGNET = {
  url: `magnet:?xt=urn:btih:${IH_B}`,
  note: "沙丘2 Dune.Part.Two.2024.2160p.WEB-DL.中字",
  datetime: "2026-12-27T09:00:00Z",
  source: "tg:demo",
};
const CUE_MAGNET = {
  name: "沙丘2.Dune.Part.Two.2024.2160p.BluRay.REMUX.DoVi.Atmos.TrueHD7.1-DreamHD 64.42GB",
  magnet: `magnet:?xt=urn:btih:${IH_C}`,
};

const GOT_NAMES = {
  quarkNote: "0356.权力的游戏 第一季4k Game.of.Thrones.S01.2160p.BluRay.HEVC.TrueHD.7.1.[4ksj.com]",
  cueName: "幕府将军.第一季[全10集][简繁英字幕].Shogun.S01.2024.2160p.DSNP.WEB-DL.DDP5.1.H265.HDR-ParkTV 60.36GB",
};

/* ── 测试支架 ─────────────────────────────────────────────────────── */

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function abortError() {
  const e = new Error("aborted");
  e.name = "AbortError";
  return e;
}

function makeKV() {
  const store = new Map();
  return {
    store,
    async get(key, type) {
      const row = store.get(key);
      if (!row) return null;
      return type === "json" ? JSON.parse(row.value) : row.value;
    },
    async put(key, value, opts = {}) {
      store.set(key, { value, ttl: opts.expirationTtl });
    },
  };
}

function freshGlobals() {
  const cacheStore = new Map();
  globalThis.caches = {
    default: {
      async match(req) {
        const v = cacheStore.get(req.url);
        if (!v) return undefined;
        return new Response(JSON.stringify(v), { headers: { "Content-Type": "application/json" } });
      },
      async put(req, res) {
        try {
          cacheStore.set(req.url, await res.json());
        } catch (_) {}
      },
    },
  };
}

function installFetch(handlers) {
  const calls = { tmdb: 0, pansou: 0, cue: 0, resolve: 0, check: 0 };
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    for (const h of handlers) {
      if (h.match(u, options)) {
        calls[h.tag] = (calls[h.tag] || 0) + 1;
        return h.reply(u, options);
      }
    }
    throw new Error(`unexpected fetch: ${u}`);
  };
  return calls;
}

function tmdbHandlers() {
  return [
    { tag: "tmdb", match: (u) => u.includes("/movie/916224/alternative_titles"), reply: () => jsonRes({ titles: [] }) },
    {
      tag: "tmdb",
      match: (u) => u.includes("/movie/916224?"),
      reply: () => jsonRes({ id: 916224, title: "沙丘2", original_title: "Dune: Part Two", release_date: "2024-02-27" }),
    },
    { tag: "tmdb", match: (u) => u.includes("/tv/1399/alternative_titles"), reply: () => jsonRes({ results: [] }) },
    {
      tag: "tmdb",
      match: (u) => u.includes("/tv/1399?"),
      reply: () =>
        jsonRes({
          id: 1399,
          name: "幕府将军",
          original_name: "Shogun",
          first_air_date: "2024-02-27",
          number_of_seasons: 1,
          last_episode_to_air: { season_number: 1 },
          seasons: [{ season_number: 1 }],
        }),
    },
  ];
}

function pansouSearchReply(body) {
  const kw = JSON.parse(body || "{}").kw || "";
  const isTv = kw.includes("幕府将军") || kw.includes("Shogun");
  return {
    code: 0,
    message: "success",
    data: {
      total: 3,
      merged_by_type: {
        quark: [
          isTv
            ? { url: "https://pan.quark.cn/s/got111", password: "", note: GOT_NAMES.quarkNote, datetime: "2026-12-28T00:00:00Z", source: "tg:demo" }
            : PANSOU_QUARK,
        ],
        magnet: isTv ? [] : [PANSOU_MAGNET],
        others: [{ url: "https://www.1lou.me/thread-123.htm", note: isTv ? "权力的游戏" : "沙丘2 4K" }],
      },
    },
  };
}

function cueSearchReply(body) {
  const q = JSON.parse(body || "{}").query || "";
  const isTv = q.includes("幕府将军") || q.includes("Shogun");
  return { items: [isTv ? { name: GOT_NAMES.cueName, magnet: `magnet:?xt=urn:btih:${IH_C}` } : CUE_MAGNET] };
}

function makeEnv(kv, overrides = {}) {
  return {
    TMDB_API_READ_ACCESS_TOKEN: "test-token",
    PANSOU_API_BASE: "https://pansou.test",
    DISCOVER_KV: kv,
    ...overrides,
  };
}

function defaultCheckReply(u, o) {
  const body = JSON.parse(o.body || "{}");
  const items = Array.isArray(body.items) ? body.items : [];
  return jsonRes({
    results: items.map((it) => ({ disk_type: it.disk_type, url: it.url, state: "ok", summary: "链接有效" })),
  });
}

function providerHandlers({ pansou, cue, check } = {}) {
  const ps = pansou || ((u, o) => jsonRes(pansouSearchReply(o.body)));
  const cq = cue || ((u, o) => jsonRes(cueSearchReply(o.body)));
  const ck = check || defaultCheckReply;
  return [
    ...tmdbHandlers(),
    { tag: "check", match: (u) => u.startsWith("https://pansou.test/api/check/links"), reply: ck },
    { tag: "pansou", match: (u) => u.startsWith("https://pansou.test/api/search"), reply: ps },
    { tag: "cue", match: (u) => u.includes("/v1/search"), reply: cq },
    { tag: "resolve", match: (u) => u.includes("/v1/resolve"), reply: () => jsonRes({ magnet: `magnet:?xt=urn:btih:${IH_A}` }) },
  ];
}

/** 可自定义 check 状态的回包（stateByUrl: url -> state） */
function checkReplyByUrl(stateByUrl, summary) {
  return (u, o) => {
    const body = JSON.parse(o.body || "{}");
    const items = Array.isArray(body.items) ? body.items : [];
    return jsonRes({
      results: items.map((it) => ({
        disk_type: it.disk_type,
        url: it.url,
        state: stateByUrl[it.url] || "ok",
        summary: summary || "测试",
      })),
    });
  };
}

async function callSearch(env, body) {
  const res = await worker.fetch(
    new Request(`${BASE}/resources/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    env,
    { waitUntil() {} }
  );
  return { status: res.status, body: await res.json() };
}

function ageCache(kv, ms) {
  for (const [k, row] of kv.store.entries()) {
    if (!k.startsWith("res:v3:")) continue;
    try {
      const obj = JSON.parse(row.value);
      if (obj && obj.fetchedAt) {
        obj.fetchedAt = new Date(Date.now() - ms).toISOString();
        row.value = JSON.stringify(obj);
      }
    } catch (_) {}
  }
}

/* ── 纯函数 ───────────────────────────────────────────────────────── */

test("pansouItems: 摊平 merged_by_type（丢弃 others、保留 channel/pwd/datetime、去重）", () => {
  const out = pansouItems({
    merged_by_type: {
      quark: [
        { url: "https://pan.quark.cn/s/x", password: "ab12", note: "沙丘2", datetime: "2026-12-28T00:00:00Z", source: "tg:ch" },
        { url: "https://pan.quark.cn/s/x", password: "ab12", note: "重复链接" },
      ],
      others: [{ url: "https://www.1lou.me/1.htm", note: "论坛附件页" }],
      magnet: [{ url: `magnet:?xt=urn:btih:${IH_A}`, note: "沙丘2 磁力" }],
    },
  });
  assert.equal(out.length, 2);
  const q = out.find((x) => x.disk === "quark");
  assert.equal(q.provider, "pansou");
  assert.equal(q.pwd, "ab12");
  assert.equal(q.source, "tg:ch");
  assert.equal(q.link, "https://pan.quark.cn/s/x");
  assert.equal(q.datetime, "2026-12-28T00:00:00Z");
  const m = out.find((x) => x.disk === "magnet");
  assert.ok(m.magnet.startsWith("magnet:?xt=urn:btih:"));
});

test("pansouBases: 逗号分隔主备、去尾斜杠、仅 http(s)、最多 3 个", () => {
  assert.deepEqual(pansouBases({}), []);
  assert.deepEqual(pansouBases({ PANSOU_API_BASE: "https://a.test/" }), ["https://a.test"]);
  assert.deepEqual(
    pansouBases({ PANSOU_API_BASE: "https://a.test/, https://b.test ,ftp://bad , https://c.test ,https://d.test" }),
    ["https://a.test", "https://b.test", "https://c.test"]
  );
});

/* ── 集成：Provider 可用性组合 ─────────────────────────────────────── */

test("PanSou 单独可用、Cue 不可用 → 仍返回 PanSou 结果并记录 providers", async () => {
  freshGlobals();
  const kv = makeKV();
  const calls = installFetch(
    providerHandlers({
      cue: () => {
        throw abortError();
      },
    })
  );
  const { status, body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.cached, false);
  assert.ok(body.items.length >= 1);
  const ps = body.items.find((x) => x.provider === "pansou" && x.disk === "quark");
  assert.ok(ps, "应包含 PanSou 夸克网盘结果");
  assert.equal(ps.pwd, "ab12");
  assert.equal(ps.origin, "plugin:demo");
  assert.equal(body.providers.pansou.ok, true);
  assert.ok(body.providers.pansou.ms >= 0);
  assert.equal(body.providers.pansou.stale, 0);
  assert.equal(body.providers.cue.ok, false);
  assert.equal(body.providers.cue.error, "timeout");
  assert.ok(calls.cue >= 2, "Cue 两个镜像都应被尝试");
});

test("Cue 单独可用（未配置 PanSou）→ 返回 Cue 磁力结果，PanSou 标记 not_configured", async () => {
  freshGlobals();
  const kv = makeKV();
  const calls = installFetch(providerHandlers());
  const { status, body } = await callSearch(makeEnv(kv, { PANSOU_API_BASE: "" }), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(calls.pansou, 0);
  assert.ok(body.items.length >= 1);
  assert.ok(body.items.every((x) => x.provider === "cue"));
  assert.ok(body.items.some((x) => /^magnet:/.test(x.magnet)));
  assert.equal(body.providers.pansou.configured, false);
  assert.equal(body.providers.pansou.ok, false);
  assert.equal(body.providers.pansou.error, "not_configured");
  assert.equal(body.providers.cue.ok, true);
});

test("双来源同时可用 → 合并结果并去重（同 info_hash 磁力只保留 1 条）", async () => {
  freshGlobals();
  const kv = makeKV();
  // Cue 返回与 PanSou 相同的 info_hash（IH_B），只是名字不同
  installFetch(
    providerHandlers({
      cue: () =>
        jsonRes({
          items: [
            CUE_MAGNET,
            { name: "沙丘2 Dune Part Two 2024 1080p WEB-DL 中字", magnet: `magnet:?xt=urn:btih:${IH_B}` },
          ],
        }),
    })
  );
  const { body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  const ids = body.items.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, "id 必须唯一");
  const ihb = body.items.filter((x) => x.id === IH_B);
  assert.equal(ihb.length, 1, "同一 info_hash 跨来源只保留一条");
  assert.ok(body.items.some((x) => x.provider === "pansou" && x.disk === "quark"));
  assert.ok(body.providers.pansou.matched >= 1);
  assert.ok(body.providers.cue.matched >= 1);
  assert.ok(body.providers.pansou.ms >= 0 && body.providers.cue.ms >= 0);
  // others 分类（论坛附件页）不应出现在结果里
  assert.ok(body.items.every((x) => !/1lou\.me/.test(x.link || "")));
});

test("PanSou 超时、Cue 正常 → 返回 Cue 结果，providers.pansou.ok=false / error=timeout", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      pansou: () => {
        throw abortError();
      },
    })
  );
  const { status, body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 200);
  assert.equal(body.providers.pansou.ok, false);
  assert.equal(body.providers.pansou.error, "https://pansou.test:timeout");
  assert.equal(body.providers.cue.ok, true);
  assert.ok(body.items.some((x) => x.provider === "cue"));
});

test("Cue 超时、PanSou 正常 → 返回 PanSou 结果，providers.cue.ok=false / error=timeout", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      cue: () => {
        throw abortError();
      },
    })
  );
  const { status, body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 200);
  assert.equal(body.providers.pansou.ok, true);
  assert.equal(body.providers.cue.ok, false);
  assert.equal(body.providers.cue.error, "timeout");
  assert.ok(body.items.some((x) => x.provider === "pansou"));
});

test("双来源都不可用 → 502 gateway_unavailable，不写结果缓存", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      pansou: () => {
        throw abortError();
      },
      cue: () => {
        throw abortError();
      },
    })
  );
  const { status, body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 502);
  assert.equal(body.ok, false);
  assert.equal(body.error, "gateway_unavailable");
  assert.equal(kv.store.has("res:v3:movie:916224"), false);
});

test("PanSou 仅返回空（异步先响应）→ 等待 1.2s 重查命中并保留结果", { timeout: 15000 }, async () => {
  freshGlobals();
  const kv = makeKV();
  const seen = new Map();
  installFetch(
    providerHandlers({
      pansou: (u, o) => {
        const kw = JSON.parse(o.body || "{}").kw || "";
        const n = (seen.get(kw) || 0) + 1;
        seen.set(kw, n);
        if (n === 1) return jsonRes({ code: 0, message: "success", data: { total: 0, merged_by_type: {} } });
        return jsonRes(pansouSearchReply(o.body));
      },
      cue: () => jsonRes({ items: [] }),
    })
  );
  const { status, body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 200);
  assert.equal(body.providers.pansou.ok, true);
  assert.ok(body.items.some((x) => x.provider === "pansou" && x.disk === "quark"), "重查后应拿到 PanSou 结果");
  assert.ok([...seen.values()].every((n) => n >= 2), "每个查询词都应发生一次重查");
});

/* ── 缓存行为 ─────────────────────────────────────────────────────── */

test("空结果缓存 TTL 2 天；有结果缓存 7 天", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      pansou: () => jsonRes({ code: 0, message: "success", data: { total: 0, merged_by_type: {} } }),
      cue: () => jsonRes({ items: [] }),
    })
  );
  // 空结果：PanSou 会 1.2s 重查一次
  const empty = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(empty.status, 200);
  assert.equal(empty.body.items.length, 0);
  assert.equal(kv.store.get("res:v3:movie:916224").ttl, 2 * 86400);

  // 有结果
  freshGlobals();
  const kv2 = makeKV();
  installFetch(providerHandlers());
  const hit = await callSearch(makeEnv(kv2), { type: "movie", tmdbId: 916224 });
  assert.ok(hit.body.items.length > 0);
  assert.equal(kv2.store.get("res:v3:movie:916224").ttl, 7 * 86400);
});

test("缓存命中直接返回；刷新 60s 节流；过期后 refresh 重新检索", async () => {
  freshGlobals();
  const kv = makeKV();
  const calls = installFetch(providerHandlers());
  const first = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(first.body.cached, false);
  const afterFirst = calls.pansou;

  // 非刷新请求 → 缓存命中，不再打外部接口
  const second = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(second.body.cached, true);
  assert.equal(calls.pansou, afterFirst);

  // 60s 内 refresh=true → 节流返回缓存
  const throttled = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224, refresh: true });
  assert.equal(throttled.body.cached, true);
  assert.equal(throttled.body.throttled, true);
  assert.equal(calls.pansou, afterFirst);

  // 把缓存时间拨早 10 分钟 → refresh=true 重新检索
  ageCache(kv, 10 * 60 * 1000);
  const refreshed = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224, refresh: true });
  assert.equal(refreshed.body.cached, false);
  assert.ok(calls.pansou > afterFirst);

  // peek 接口：只读 KV
  const peek = await worker.fetch(new Request(`${BASE}/resources/cache?type=movie&tmdbId=916224`), makeEnv(kv), { waitUntil() {} });
  const peekBody = await peek.json();
  assert.equal(peekBody.cached, true);
  assert.equal(peekBody.ok, true);
  assert.ok(Array.isArray(peekBody.items));
});

test("单家失败刷新时不覆盖旧缓存：保留失败来源的旧结果并标 stale", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(providerHandlers());
  const first = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.ok(first.body.items.some((x) => x.provider === "pansou"));
  assert.ok(first.body.items.some((x) => x.provider === "cue"));
  ageCache(kv, 10 * 60 * 1000);

  // 刷新：PanSou 挂了，Cue 正常
  installFetch(
    providerHandlers({
      pansou: () => {
        throw abortError();
      },
    })
  );
  const second = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224, refresh: true });
  assert.equal(second.status, 200);
  assert.equal(second.body.providers.pansou.ok, false);
  const stale = second.body.items.filter((x) => x.stale === true);
  assert.ok(stale.length >= 1, "旧缓存里 PanSou 的结果应被带回");
  assert.ok(stale.every((x) => x.provider === "pansou"));
  assert.equal(second.body.providers.pansou.stale, stale.length);
  assert.equal(second.body.providers.merged ?? second.body.providers.pansou.stale, second.body.providers.pansou.stale);
  assert.ok(second.body.items.some((x) => x.provider === "cue" && !x.stale), "Cue 本次结果应正常返回");
});

/* ── 电影 / 剧集 ──────────────────────────────────────────────────── */

test("剧集搜索：按 season 写入 res:v3:tv:{id}:s{N} 与 :latest 键，只返回整季资源", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(providerHandlers());
  const { status, body } = await callSearch(makeEnv(kv), { type: "tv", tmdbId: 1399, season: 1 });
  assert.equal(status, 200);
  assert.equal(body.type, "tv");
  assert.equal(body.season, 1);
  assert.ok(body.items.length >= 1, "应命中整季资源");
  assert.ok(body.items.every((x) => Array.isArray(x.seasons) && x.seasons.includes(1)));
  assert.equal(kv.store.has("res:v3:tv:1399:s1"), true);
  assert.equal(kv.store.has("res:v3:tv:1399:latest"), true);
  assert.equal(kv.store.has("res:v3:movie:1399"), false);

  // 指定季号查询 peek 读 s1
  const peek = await worker.fetch(new Request(`${BASE}/resources/cache?type=tv&tmdbId=1399&season=1`), makeEnv(kv), { waitUntil() {} });
  const peekBody = await peek.json();
  assert.equal(peekBody.cached, true);
  assert.equal(peekBody.season, 1);
});

/* ── 健康检查 ─────────────────────────────────────────────────────── */

test("GET /resources/health：PanSou 探针结构校验 + Cue 镜像 + 最近搜索成功率", async () => {
  freshGlobals();
  const kv = makeKV();
  // 预置累计统计：PanSou 8 成 2 败（80%），Cue 5 成 5 败（50%）
  await kv.put(
    "res:stats:v1",
    JSON.stringify({
      pansou: { ok: 8, fail: 2, lastRunAt: "2026-12-30T10:00:00.000Z", lastOkAt: "2026-12-30T10:00:00.000Z", lastFailAt: "2026-12-29T09:00:00.000Z" },
      cue: { ok: 5, fail: 5, lastRunAt: "2026-12-30T10:00:00.000Z" },
      updatedAt: "2026-12-30T10:00:00.000Z",
    }),
    { expirationTtl: 100 }
  );
  installFetch([
    {
      tag: "cue",
      match: (u) => u.includes("/v1/search"),
      reply: () => jsonRes({ items: [{ name: "沙丘2 4K" }] }),
    },
    {
      tag: "pansou",
      match: (u) => u.includes("/api/health"),
      reply: () => jsonRes({ status: "ok", plugin_count: 46, channels_count: 127, auth_enabled: false }),
    },
  ]);
  const res = await worker.fetch(new Request(`${BASE}/resources/health`), makeEnv(kv), { waitUntil() {} });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.gateways.length, 2);
  assert.ok(body.gateways.every((g) => g.ok && g.count === 1));
  assert.equal(body.pansou.configured, true);
  assert.equal(body.pansou.bases.length, 1);
  assert.equal(body.pansou.bases[0].ok, true);
  assert.equal(body.pansou.bases[0].plugins, 46);
  assert.equal(body.pansou.bases[0].channels, 127);
  assert.equal(body.searchStats.pansou.successRate, 80);
  assert.equal(body.searchStats.pansou.total, 10);
  assert.equal(body.searchStats.cue.successRate, 50);
  assert.equal(body.searchStats.cue.total, 10);
});

test("搜索成功后记录 res:stats:v1（/resources/health 能看到成功率）", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(providerHandlers());
  await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  const stats = JSON.parse(kv.store.get("res:stats:v1").value);
  assert.equal(stats.pansou.ok, 1);
  assert.equal(stats.pansou.fail, 0);
  assert.equal(stats.cue.ok, 1);
  assert.ok(stats.updatedAt);

  // 第二次把 PanSou 打挂 → 记录 fail
  ageCache(kv, 10 * 60 * 1000);
  installFetch(
    providerHandlers({
      pansou: () => {
        throw abortError();
      },
    })
  );
  await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224, refresh: true });
  const stats2 = JSON.parse(kv.store.get("res:stats:v1").value);
  assert.equal(stats2.pansou.ok, 1);
  assert.equal(stats2.pansou.fail, 1);
  assert.equal(stats2.cue.ok, 2);
});

/* ── Phase E：链接可用性校验 ─────────────────────────────────────── */

test("checkableLink: 只认 http(s) 网盘链接（磁力/ed2k/不支持平台跳过）", () => {
  assert.deepEqual(checkableLink({ disk: "quark", link: "https://pan.quark.cn/s/abc", pwd: "ab12" }), {
    link: "https://pan.quark.cn/s/abc",
    disk: "quark",
    pwd: "ab12",
  });
  assert.equal(checkableLink({ disk: "magnet", link: "https://pan.quark.cn/s/abc" }), null, "磁力条目即使带 url 也不检");
  assert.equal(checkableLink({ disk: "quark", link: "magnet:?xt=urn:btih:abc" }), null);
  assert.equal(checkableLink({ disk: "magnet", link: "magnet:?xt=urn:btih:abc" }), null);
  assert.equal(checkableLink({ disk: "ed2k", link: "ed2k://|file|a|1|abc|/" }), null);
  assert.equal(checkableLink({ disk: "pikpak", link: "https://mypikpak.com/s/abc" }), null);
  assert.equal(checkableLink({ disk: "guangya", link: "https://guangyapan.com/s/abc" }), null);
  assert.equal(checkableLink({ disk: "others", link: "https://www.1lou.me/thread-1.htm" }), null);
  assert.equal(checkableLink({ disk: "quark", link: "ftp://x" }), null);
  assert.equal(checkableLink({ disk: "quark", link: "" }), null);
  assert.equal(checkableLink(null), null);
});

test("normalizeCheckState: ok / bad / 其它一律 unknown（不误杀）", () => {
  assert.equal(normalizeCheckState("ok"), "ok");
  assert.equal(normalizeCheckState("OK"), "ok");
  assert.equal(normalizeCheckState("bad"), "bad");
  assert.equal(normalizeCheckState("uncertain"), "unknown");
  assert.equal(normalizeCheckState("unsupported"), "unknown");
  assert.equal(normalizeCheckState("locked"), "unknown");
  assert.equal(normalizeCheckState(""), "unknown");
  assert.equal(normalizeCheckState(undefined), "unknown");
});

test("summarizeLinkStats: 最近 24 小时分桶汇总 + okRate + totals", () => {
  const hour = Math.floor(Date.now() / 3600000);
  const raw = {
    hourly: {
      [String(hour)]: { ok: 3, bad: 1, unknown: 0 },
      [String(hour - 2)]: { ok: 1, bad: 1, unknown: 1 },
      [String(hour - 30)]: { ok: 10, bad: 0, unknown: 0 },
    },
    totals: { ok: 14, bad: 2, unknown: 1 },
    lastCheckAt: "2026-12-31T04:00:00.000Z",
  };
  const s = summarizeLinkStats(raw);
  assert.equal(s.checked24h, 7);
  assert.deepEqual(s.states24h, { ok: 4, bad: 2, unknown: 1 });
  assert.equal(s.okRate, 57.1);
  assert.equal(s.lastCheckAt, "2026-12-31T04:00:00.000Z");
  assert.deepEqual(s.totals, raw.totals);
  assert.deepEqual(summarizeLinkStats(null), {
    lastCheckAt: null,
    okRate: null,
    checked24h: 0,
    states24h: { ok: 0, bad: 0, unknown: 0 },
    totals: null,
  });
});

test("链接校验：头部网盘链接 ok → linkState=ok，磁力保持 unchecked，写 res:link 缓存 6h", async () => {
  freshGlobals();
  const kv = makeKV();
  const calls = installFetch(providerHandlers());
  const { body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  const quark = body.items.find((x) => x.disk === "quark");
  const mag = body.items.find((x) => x.disk === "magnet");
  assert.equal(quark.linkState, "ok");
  assert.equal(quark.linkSummary, "链接有效");
  assert.ok(quark.linkCheckedAt);
  assert.equal(mag.linkState, "unchecked");
  assert.equal(body.linkCheck.checked, 1);
  assert.equal(body.linkCheck.ok, 1);
  assert.equal(body.linkCheck.bad, 0);
  assert.equal(body.linkCheck.dropped, 0);
  assert.equal(body.linkCheck.topN, 8);
  assert.ok(body.providers.pansou.checkMs >= 0);
  assert.equal(calls.check, 1);
  const row = kv.store.get("res:link:" + normalizeLink(quark.link));
  assert.ok(row, "应写入 res:link:* 缓存");
  assert.equal(row.ttl, 6 * 3600);
  assert.equal(JSON.parse(row.value).state, "ok");
});

test("链接校验：部分 bad → 从列表剔除并计数（linkCheck.dropped / stats.linkDropped）", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      check: checkReplyByUrl({ [PANSOU_QUARK.url]: "bad" }, "链接失效"),
    })
  );
  const { status, body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 200);
  assert.ok(!body.items.some((x) => x.link && x.link.includes("pan.quark.cn")), "bad 链接必须剔除");
  assert.equal(body.linkCheck.bad, 1);
  assert.equal(body.linkCheck.dropped, 1);
  assert.equal(body.stats.linkDropped, 1);
  assert.ok(body.items.some((x) => x.disk === "magnet"), "磁力不受影响");
  assert.equal(kv.store.get("res:link:" + normalizeLink(PANSOU_QUARK.url)).ttl, 6 * 3600);
});

test("链接校验：全 bad → 只保留磁力/未校验条目，接口仍 200", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      pansou: (u, o) =>
        jsonRes({
          code: 0,
          message: "success",
          data: { total: 2, merged_by_type: { quark: [PANSOU_QUARK], magnet: [PANSOU_MAGNET] } },
        }),
      check: checkReplyByUrl({ [PANSOU_QUARK.url]: "bad" }, "分享已取消"),
    })
  );
  const { status, body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 200);
  assert.ok(body.items.length >= 1);
  assert.ok(body.items.every((x) => x.linkState === "unchecked"), "剩下的全是未校验的磁力条目");
  assert.equal(body.linkCheck.bad, 1);
  assert.equal(body.linkCheck.dropped, 1);
});

test("链接校验：check 超时/失败不算失效 → unknown 保留并排序降级", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      check: () => {
        throw abortError();
      },
    })
  );
  const { status, body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(status, 200);
  const quark = body.items.find((x) => x.disk === "quark");
  assert.ok(quark, "校验失败时条目必须保留");
  assert.equal(quark.linkState, "unknown");
  assert.equal(body.linkCheck.bad, 0);
  assert.equal(body.linkCheck.unknown, 1);
  assert.equal(body.linkCheck.dropped, 0);
  assert.equal(kv.store.get("res:link:" + normalizeLink(quark.link)).ttl, 30 * 60, "unknown 只缓存 30 分钟");
  assert.equal(body.items[body.items.length - 1].id, quark.id, "unknown 排在已验证/未校验之后");
});

test("链接校验：uncertain / unsupported 映射 unknown 且保留", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      check: checkReplyByUrl({ [PANSOU_QUARK.url]: "uncertain" }, "响应解析失败"),
    })
  );
  const { body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  const quark = body.items.find((x) => x.disk === "quark");
  assert.ok(quark);
  assert.equal(quark.linkState, "unknown");
  assert.equal(quark.linkSummary, "响应解析失败");
  assert.equal(body.linkCheck.dropped, 0);
});

test("链接校验：res:link 缓存命中不重复请求；refresh=true 强制重检并淘汰", async () => {
  freshGlobals();
  const kv = makeKV();
  const calls = installFetch(
    providerHandlers({
      check: checkReplyByUrl({ [PANSOU_QUARK.url]: "bad" }, "链接失效"),
    })
  );
  // 预置 KV 校验缓存：有效 → 不发 check 请求，条目保留 ok
  await kv.put(
    "res:link:" + normalizeLink(PANSOU_QUARK.url),
    JSON.stringify({ state: "ok", summary: "缓存命中", checkedAt: "2026-12-31T00:00:00.000Z" }),
    { expirationTtl: 6 * 3600 }
  );
  const first = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  const quark = first.body.items.find((x) => x.disk === "quark");
  assert.ok(quark);
  assert.equal(quark.linkState, "ok");
  assert.equal(quark.linkSummary, "缓存命中");
  assert.equal(calls.check, 0, "KV 校验缓存命中不应请求 check 接口");

  // 刷新（超过 60s 节流）→ force 重检，拿到 bad → 剔除
  ageCache(kv, 10 * 60 * 1000);
  const second = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224, refresh: true });
  assert.equal(second.body.cached, false);
  assert.equal(calls.check, 1, "refresh=true 应强制重检");
  assert.ok(!second.body.items.some((x) => x.disk === "quark"));
  assert.equal(second.body.linkCheck.dropped, 1);
});

test("链接校验：并发上限 ≤6，单条请求带 disk_type/url，提取码透传", async () => {
  freshGlobals();
  const kv = makeKV();
  const links = Array.from({ length: 8 }, (_, i) => `https://pan.quark.cn/s/q${i}000`);
  const reply = {
    code: 0,
    message: "success",
    data: {
      total: 8,
      merged_by_type: {
        quark: links.map((url, i) => ({
          url,
          password: i === 0 ? "zz99" : "",
          note: `沙丘2 Dune.Part.Two.2024.2160p.WEB-DL.中字.C${i}.${10 + i}GB`,
          datetime: "2026-12-28T08:00:00Z",
          source: "plugin:demo",
        })),
      },
    },
  };
  const seenBodies = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const calls = installFetch(
    providerHandlers({
      pansou: () => jsonRes(reply),
      cue: () => jsonRes({ items: [] }),
      check: async (u, o) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const body = JSON.parse(o.body || "{}");
        seenBodies.push(body.items[0]);
        await new Promise((r) => setTimeout(r, 8));
        inFlight--;
        return jsonRes({ results: [{ disk_type: body.items[0].disk_type, url: body.items[0].url, state: "ok", summary: "链接有效" }] });
      },
    })
  );
  const { body } = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(body.linkCheck.checked, 8);
  assert.equal(body.linkCheck.ok, 8);
  assert.equal(calls.check, 8);
  assert.ok(maxInFlight <= 6, `并发应 ≤6，实际 ${maxInFlight}`);
  assert.ok(maxInFlight >= 2, "应并发执行（不是串行）");
  assert.ok(seenBodies.every((b) => b.disk_type === "quark" && b.url.startsWith("https://pan.quark.cn/")));
  assert.equal(seenBodies.filter((b) => b.password === "zz99").length, 1, "提取码应透传给校验接口");
});

test("懒校验 POST /resources/check：按 id 校验未校验条目、写 res:link 但不改主缓存", async () => {
  freshGlobals();
  const kv = makeKV();
  const TWO_QUARK = {
    code: 0,
    message: "success",
    data: {
      total: 2,
      merged_by_type: {
        quark: [
          PANSOU_QUARK,
          {
            url: "https://pan.quark.cn/s/bbb222",
            password: "",
            note: "沙丘2 2024 2160p WEB-DL 中字 8.2GB",
            datetime: "2026-12-28T08:00:00Z",
            source: "plugin:demo",
          },
        ],
      },
    },
  };
  const calls = installFetch(
    providerHandlers({
      pansou: () => jsonRes(TWO_QUARK),
      cue: () => jsonRes({ items: [] }),
      check: checkReplyByUrl({ "https://pan.quark.cn/s/bbb222": "bad" }, "链接失效"),
    })
  );
  const env = makeEnv(kv, { RESOURCE_CHECK_TOP_N: "1" });
  const first = await callSearch(env, { type: "movie", tmdbId: 916224 });
  const quarkStates = first.body.items.filter((x) => x.disk === "quark").map((x) => x.linkState).sort();
  assert.deepEqual(quarkStates, ["ok", "unchecked"], "只校验头部 1 条，其余保持 unchecked");
  const unchecked = first.body.items.find((x) => x.linkState === "unchecked" && x.disk === "quark");
  assert.ok(unchecked);
  const before = calls.check;

  const res = await worker.fetch(
    new Request(`${BASE}/resources/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "movie", tmdbId: 916224, ids: [unchecked.id] }),
    }),
    env,
    { waitUntil() {} }
  );
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.results.length, 1);
  assert.equal(body.results[0].id, unchecked.id);
  assert.equal(body.results[0].linkState, "bad");
  assert.equal(body.results[0].linkSummary, "链接失效");
  assert.ok(calls.check > before, "懒校验应调用 check 接口");
  assert.ok(kv.store.has("res:link:" + normalizeLink(unchecked.link)), "应写 res:link:* 缓存");

  const saved = JSON.parse(kv.store.get("res:v3:movie:916224:latest").value);
  assert.ok(
    saved.items.some((x) => x.id === unchecked.id && x.linkState === "unchecked"),
    "懒校验不改写主缓存条目"
  );

  // 参数校验
  const badReq = await worker.fetch(
    new Request(`${BASE}/resources/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "movie", tmdbId: 916224, ids: [] }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(badReq.status, 400);
  const badType = await worker.fetch(
    new Request(`${BASE}/resources/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "music", tmdbId: 916224, ids: ["x"] }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(badType.status, 400);
});

test("缓存命中时链接状态过期（>6h）→ 顺带重检、淘汰 bad 并写回 v3 缓存", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(providerHandlers());
  const first = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(first.body.items.find((x) => x.disk === "quark").linkState, "ok");

  // 模拟 7 小时后：结果里的 linkCheckedAt / fetchedAt 老化，且 res:link 缓存已过期（删除）
  for (const k of [...kv.store.keys()]) if (k.startsWith("res:link:")) kv.store.delete(k);
  for (const k of ["res:v3:movie:916224", "res:v3:movie:916224:latest"]) {
    const obj = JSON.parse(kv.store.get(k).value);
    const old = new Date(Date.now() - 7 * 3600 * 1000).toISOString();
    obj.fetchedAt = old;
    obj.linkCheckedAt = old;
    kv.store.get(k).value = JSON.stringify(obj);
  }
  const calls = installFetch(
    providerHandlers({
      check: checkReplyByUrl({ [PANSOU_QUARK.url]: "bad" }, "链接已取消"),
    })
  );
  const second = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(second.body.cached, true);
  assert.equal(calls.check, 1, "过期链接状态应触发重检");
  assert.ok(!second.body.items.some((x) => x.disk === "quark"), "重检发现的 bad 链接应被淘汰");
  assert.equal(second.body.linkCheck.dropped, 1);
  const saved = JSON.parse(kv.store.get("res:v3:movie:916224:latest").value);
  assert.ok(!saved.items.some((x) => x.disk === "quark"), "剔除结果应写回缓存");
  assert.ok(Date.parse(saved.linkCheckedAt) > Date.now() - 60000);

  // 校验时间已刷新 → 再次命中缓存不再请求 check
  const again = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(again.body.cached, true);
  assert.equal(calls.check, 1, "新校验结果有效期内不重复请求");
});

test("缓存回退：只有 v2 旧缓存时 peek 仍可读，旧条目按 unchecked 处理", async () => {
  freshGlobals();
  const kv = makeKV();
  const v2 = {
    v: 2,
    type: "movie",
    tmdbId: 916224,
    season: 0,
    title: "沙丘2",
    fetchedAt: new Date().toISOString(),
    items: [{ id: "l1", name: "沙丘2 4K", disk: "quark", link: "https://pan.quark.cn/s/aaa111", provider: "pansou", res: 2160 }],
    otherSeason: [],
    stats: {},
  };
  await kv.put("res:v2:movie:916224:latest", JSON.stringify(v2), { expirationTtl: 1000 });
  const peek = await worker.fetch(new Request(`${BASE}/resources/cache?type=movie&tmdbId=916224`), makeEnv(kv), { waitUntil() {} });
  const pb = await peek.json();
  assert.equal(pb.cached, true);
  assert.equal(pb.items[0].linkState, "unchecked");
});

test("GET /resources/health linkCheck：校验后输出 okRate / checked24h / states24h", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      check: checkReplyByUrl({ [PANSOU_QUARK.url]: "bad" }, "链接失效"),
    })
  );
  await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  installFetch([
    { tag: "cue", match: (u) => u.includes("/v1/search"), reply: () => jsonRes({ items: [] }) },
    { tag: "pansou", match: (u) => u.includes("/api/health"), reply: () => jsonRes({ status: "ok", plugin_count: 46, channels_count: 127, auth_enabled: false }) },
  ]);
  const res = await worker.fetch(new Request(`${BASE}/resources/health`), makeEnv(kv), { waitUntil() {} });
  const body = await res.json();
  assert.equal(body.linkCheck.configured, true);
  assert.ok(body.linkCheck.lastCheckAt);
  assert.equal(body.linkCheck.checked24h, 1);
  assert.equal(body.linkCheck.okRate, 0);
  assert.deepEqual(body.linkCheck.states24h, { ok: 0, bad: 1, unknown: 0 });
});

/* ── A：来源质量反馈闭环 ─────────────────────────────────────────── */

test("A: 校验结果按 origin 累计进 res:linkstats:v1.origins（只统计新鲜校验，缓存命中不重复计）", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(providerHandlers());
  await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  let stats = JSON.parse(kv.store.get("res:linkstats:v1").value);
  assert.equal(stats.origins["plugin:demo"].ok, 1);
  assert.equal(stats.origins["plugin:demo"].bad, 0);
  assert.ok(stats.origins["plugin:demo"].lastCheckAt);
  assert.equal(stats.origins["tg:demo"], undefined, "磁力不参与校验，不计入来源质量");

  // 再次命中缓存（不重检）→ 计数不变
  await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  stats = JSON.parse(kv.store.get("res:linkstats:v1").value);
  assert.equal(stats.origins["plugin:demo"].ok, 1);

  // 刷新强制重检，这次是 bad → 同 origin 累加
  ageCache(kv, 10 * 60 * 1000);
  installFetch(providerHandlers({ check: checkReplyByUrl({ [PANSOU_QUARK.url]: "bad" }, "链接失效") }));
  await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224, refresh: true });
  stats = JSON.parse(kv.store.get("res:linkstats:v1").value);
  assert.equal(stats.origins["plugin:demo"].ok, 1);
  assert.equal(stats.origins["plugin:demo"].bad, 1);
  assert.ok(stats.origins["plugin:demo"].lastBadAt);
});

test("A: 预置来源质量 —— 高失效率来源同档降权但保留；达屏蔽阈值直接剔除（stats.blocked）", async () => {
  // 降权（未达屏蔽）：8 坏 2 好 → 保留
  freshGlobals();
  let kv = makeKV();
  await kv.put("res:linkstats:v1", JSON.stringify({ origins: { "plugin:demo": { ok: 2, bad: 8 } } }), { expirationTtl: 86400 });
  installFetch(providerHandlers());
  let r = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.ok(r.body.items.some((x) => x.origin === "plugin:demo"), "降权不剔除");
  assert.equal(r.body.stats.blocked || 0, 0);

  // 屏蔽：10 坏 0 好 → plugin:demo 的夸克条目被剔除，磁力（tg:demo）保留
  freshGlobals();
  kv = makeKV();
  await kv.put("res:linkstats:v1", JSON.stringify({ origins: { "plugin:demo": { ok: 0, bad: 10 } } }), { expirationTtl: 86400 });
  const calls = installFetch(providerHandlers());
  r = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(r.status, 200);
  assert.ok(!r.body.items.some((x) => x.origin === "plugin:demo"), "被屏蔽来源的条目不应出现");
  assert.ok(r.body.items.some((x) => x.disk === "magnet"), "其它来源不受影响");
  assert.equal(r.body.stats.blocked, 1);
  assert.equal(r.body.stats.rejected.origin_blocked, 1);
  assert.equal(calls.check, 0, "没有可校验的网盘条目，不应发起 check");
});

test("A: /resources/health 输出 origins 汇总（tracked / blocked / 降权分 / 有效率）", async () => {
  freshGlobals();
  const kv = makeKV();
  await kv.put(
    "res:linkstats:v1",
    JSON.stringify({
      origins: {
        "tg:dead": { ok: 0, bad: 10, unknown: 2, lastCheckAt: "2026-12-31T00:00:00.000Z" },
        "plugin:good": { ok: 8, bad: 1, unknown: 0 },
      },
    }),
    { expirationTtl: 86400 }
  );
  installFetch([
    { tag: "cue", match: (u) => u.includes("/v1/search"), reply: () => jsonRes({ items: [] }) },
    { tag: "pansou", match: (u) => u.includes("/api/health"), reply: () => jsonRes({ status: "ok", plugin_count: 46, channels_count: 127, auth_enabled: false }) },
  ]);
  const res = await worker.fetch(new Request(`${BASE}/resources/health`), makeEnv(kv), { waitUntil() {} });
  const body = await res.json();
  assert.equal(body.origins.tracked, 2);
  assert.equal(body.origins.blocked, 1);
  const dead = body.origins.top.find((x) => x.origin === "tg:dead");
  assert.equal(dead.penalty, 45);
  assert.equal(dead.blocked, true);
  assert.equal(dead.okRate, 0);
  assert.equal(dead.unknown, 2);
  const good = body.origins.top.find((x) => x.origin === "plugin:good");
  assert.equal(good.penalty, 0);
  assert.equal(good.blocked, false);
  assert.equal(good.okRate, 88.9);
});

/* ── B：诊断接口 /resources/diagnostics ──────────────────────────── */

test("B: 诊断返回查询词、来源耗时、校验汇总、被剔除明细与来源质量", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(providerHandlers({ check: checkReplyByUrl({ [PANSOU_QUARK.url]: "bad" }, "链接失效") }));
  await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });

  const res = await worker.fetch(new Request(`${BASE}/resources/diagnostics?type=movie&tmdbId=916224`), makeEnv(kv), { waitUntil() {} });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.cached, true);
  assert.equal(body.v, 3);
  assert.equal(body.title, "沙丘2");
  assert.ok(body.queries.includes("沙丘2"), "应列出实际查询词");
  assert.equal(body.providers.pansou.ok, true);
  assert.ok(body.providers.pansou.ms >= 0);
  assert.equal(body.linkCheck.bad, 1);
  assert.equal(body.linkCheck.dropped, 1);
  assert.equal(body.dropped.length, 1);
  assert.equal(body.dropped[0].disk, "quark");
  assert.equal(body.dropped[0].origin, "plugin:demo");
  assert.equal(body.dropped[0].linkSummary, "链接失效");
  assert.ok(!body.items.some((x) => x.disk === "quark"), "items 不包含已剔除条目");
  assert.equal(body.originInfo["plugin:demo"].bad, 1);
  assert.equal(body.originInfo["plugin:demo"].okRate, 0);
  assert.ok(body.originInfo["plugin:demo"].penalty >= 0);
  assert.deepEqual(body.blockedOrigins, []);
  assert.deepEqual(body.events, []);

  // 未缓存作品 → cached:false，仍返回事件（空）
  const miss = await worker.fetch(new Request(`${BASE}/resources/diagnostics?type=movie&tmdbId=999`), makeEnv(kv), { waitUntil() {} });
  const missBody = await miss.json();
  assert.equal(missBody.cached, false);
  assert.deepEqual(missBody.events, []);

  // 参数校验
  const bad = await worker.fetch(new Request(`${BASE}/resources/diagnostics?type=music&tmdbId=916224`), makeEnv(kv), { waitUntil() {} });
  assert.equal(bad.status, 400);
});

test("B: 来源失败写事件环 res:events:v1；诊断只返回该作品相关事件", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      pansou: () => {
        throw abortError();
      },
    })
  );
  const r = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(r.status, 200, "PanSou 挂了但 Cue 仍可用");
  const stored = JSON.parse(kv.store.get("res:events:v1").value);
  assert.equal(stored.events.length, 1);
  assert.equal(stored.events[0].provider, "pansou");
  assert.ok(String(stored.events[0].error).includes("timeout"), "错误原文保留（含来源地址）");
  assert.equal(stored.events[0].tmdbId, 916224);

  const res = await worker.fetch(new Request(`${BASE}/resources/diagnostics?type=movie&tmdbId=916224`), makeEnv(kv), { waitUntil() {} });
  const body = await res.json();
  assert.equal(body.events.length, 1);
  assert.equal(body.events[0].kind, "provider");
  assert.equal(body.providers.pansou.ok, false);

  // 另一部作品（不同 tmdbId）的诊断不包含这条事件
  const other = await worker.fetch(new Request(`${BASE}/resources/diagnostics?type=tv&tmdbId=1399`), makeEnv(kv), { waitUntil() {} });
  const otherBody = await other.json();
  assert.deepEqual(otherBody.events, []);
});

test("B: 双来源都不可用 → 返回 502 并记 search_failed 事件", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(
    providerHandlers({
      pansou: () => {
        throw abortError();
      },
      cue: () => {
        throw abortError();
      },
    })
  );
  const r = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, "gateway_unavailable");
  const stored = JSON.parse(kv.store.get("res:events:v1").value);
  assert.ok(stored.events.some((e) => e.kind === "search_failed" && e.error === "gateway_unavailable"));
});

test("B: 缓存命中重检淘汰的 bad 追加进 payload.dropped 并写回缓存", async () => {
  freshGlobals();
  const kv = makeKV();
  installFetch(providerHandlers());
  const first = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.deepEqual(first.body.dropped, []);

  for (const k of [...kv.store.keys()]) if (k.startsWith("res:link:")) kv.store.delete(k);
  for (const k of ["res:v3:movie:916224", "res:v3:movie:916224:latest"]) {
    const obj = JSON.parse(kv.store.get(k).value);
    const old = new Date(Date.now() - 7 * 3600 * 1000).toISOString();
    obj.fetchedAt = old;
    obj.linkCheckedAt = old;
    kv.store.get(k).value = JSON.stringify(obj);
  }
  installFetch(providerHandlers({ check: checkReplyByUrl({ [PANSOU_QUARK.url]: "bad" }, "链接已取消") }));
  const second = await callSearch(makeEnv(kv), { type: "movie", tmdbId: 916224 });
  assert.equal(second.body.cached, true);
  assert.equal(second.body.dropped.length, 1);
  assert.equal(second.body.dropped[0].disk, "quark");
  assert.equal(second.body.dropped[0].linkSummary, "链接已取消");
  const saved = JSON.parse(kv.store.get("res:v3:movie:916224:latest").value);
  assert.equal(saved.dropped.length, 1);
  const diag = await worker.fetch(new Request(`${BASE}/resources/diagnostics?type=movie&tmdbId=916224`), makeEnv(kv), { waitUntil() {} });
  const db = await diag.json();
  assert.equal(db.dropped.length, 1);
  assert.equal(db.originInfo["plugin:demo"].bad, 1);
});
