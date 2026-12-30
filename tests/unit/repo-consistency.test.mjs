import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(root, p), "utf8");

test("all seven workers exist and router binds six sub-workers", () => {
  for (const w of ["router.js", "discover.js", "intel.js", "digest.js", "admin.js", "wall.js", "resources.js"]) {
    assert.ok(existsSync(join(root, "workers", w)), `missing workers/${w}`);
  }
  const routerToml = read("wrangler.toml");
  const bindings = routerToml.match(/\[\[services\]\]/g) || [];
  assert.equal(bindings.length, 6, "router must bind exactly 6 sub-workers");
  for (const b of ["DISCOVER_WORKER", "INTEL_WORKER", "DIGEST_WORKER", "ADMIN_WORKER", "WALL_WORKER", "RESOURCES_WORKER"]) {
    assert.ok(routerToml.includes(`binding = "${b}"`), `missing binding ${b}`);
  }
  const router = read("workers/router.js");
  assert.ok(router.includes('path.startsWith("/resources/")'), "router must route /resources/*");
  const resToml = read("wrangler.resources.toml");
  assert.ok(resToml.includes('binding = "DISCOVER_KV"'), "resources worker reuses DISCOVER_KV");
  assert.ok(resToml.includes("workers_dev = false"), "sub-worker must keep workers_dev = false");
});

test("discover worker keeps R2 binding and its crons declared", () => {
  const toml = read("wrangler.discover.toml");
  assert.ok(toml.includes('binding = "DISCOVER_R2"'), "DISCOVER_R2 binding must stay in wrangler.discover.toml");
  assert.ok(toml.includes('"7,37 * * * *"'), "festival dispatch cron missing");
  assert.ok(toml.includes('"45 22 * * *"'), "migrate purge cron missing");
});

test("every worker CORS allowlist contains production origins", () => {
  for (const w of ["discover.js", "intel.js", "digest.js", "admin.js", "wall.js", "resources.js"]) {
    const src = read(`workers/${w}`);
    assert.ok(src.includes('"https://bloodyrex.xyz"'), `${w}: missing https://bloodyrex.xyz in ALLOWED_ORIGINS`);
    assert.ok(src.includes('"https://www.bloodyrex.xyz"'), `${w}: missing www origin`);
  }
});

test("KV key prefixes used by workers stay intact", () => {
  const discover = read("workers/discover.js");
  assert.ok(discover.includes("result:"), "result: prefix");
  assert.ok(discover.includes("wallRec:"), "wallRec: prefix");
  const digest = read("workers/digest.js");
  assert.ok(digest.includes("sub:"), "sub: prefix");
  assert.ok(digest.includes("digestStatus:"), "digestStatus: prefix");
  const resources = read("workers/resources.js");
  assert.ok(resources.includes("res:v${CACHE_VERSION}"), "resource cache prefix");
  assert.ok(resources.includes("cue-api.nyork.cn") && resources.includes("cue.mukicheung.com"), "both Cue gateway mirrors");
});

test("festival-daily workflow is dispatch-only (no throttled GitHub schedule)", () => {
  const yml = read(".github/workflows/festival-daily.yml");
  assert.ok(!/^\s*schedule:/m.test(yml), "festival-daily.yml should not rely on Actions schedule (throttled); CF Worker cron dispatches it");
  assert.ok(yml.includes("workflow_dispatch:"), "workflow_dispatch trigger must remain");
  const worker = read("workers/discover.js");
  assert.ok(worker.includes("festival-daily.yml/dispatches"), "discover worker must dispatch festival-daily.yml");
  assert.ok(worker.includes("FESTIVAL_DISPATCH_TOKEN"), "discover worker expects FESTIVAL_DISPATCH_TOKEN");
});

test("workflows use Node 24 consistently", () => {
  for (const f of ["deploy-frontend.yml", "deploy-worker.yml", "festival-daily.yml", "intelligence-daily.yml"]) {
    const yml = read(`.github/workflows/${f}`);
    assert.ok(!/node-version:\s*20\b/.test(yml), `${f} still pins Node 20 (deprecated on Actions runners)`);
  }
});

test("festival registry: all adapter modules exist and the 4 new festivals are registered", () => {
  const reg = JSON.parse(read("data/festivals/registry.json"));
  assert.ok(Array.isArray(reg.festivals) && reg.festivals.length === 11, `expected 11 festivals, got ${reg.festivals?.length}`);
  for (const f of reg.festivals) {
    if (f.adapter) assert.ok(existsSync(join(root, "scripts/festivals/adapters", `${f.adapter}.mjs`)), `missing adapter module ${f.adapter}.mjs`);
    for (const e of f.editions || []) {
      assert.ok(e.startDate && e.endDate && e.startDate <= e.endDate, `bad dates on ${e.id}`);
    }
  }
  for (const id of ["siff", "jcc", "lesarcs", "wfft"]) {
    assert.ok(reg.festivals.some((f) => f.id === id), `registry missing festival ${id}`);
  }
});
