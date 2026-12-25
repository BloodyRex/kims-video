#!/usr/bin/env node
/**
 * translate-wall-local — wall.json 简介汉化（DeepSeek via Worker，已取消本地 Ollama）
 *
 * 用法:
 *   node scripts/translate-wall-local.js [--limit N] [--no-push]
 *
 * 行为:
 *   1. 读 public/api/wall.json，找出 pending 条目（summary 缺失或非中文）
 *   2. 逐条走 Worker 的 /intelligence/translate-overview（DeepSeek）：
 *      端点自己从 TMDB 取英文原文并翻译，返回 { translated, hasOverview }
 *   3. 逐条写回 wall.json（中断不丢进度），统计并 commit + push（--no-push 跳过）
 *
 * 依赖: 网络可达 https://api.bloodyrex.xyz（2026-12-25 Rex 要求取消本地 Ollama）
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

const API_DIR = join("public", "api");
const WALL_PATH = arg("--wall-path", join(API_DIR, "wall.json")) || join(API_DIR, "wall.json");
const WORKER_BASE = "https://api.bloodyrex.xyz";
const DEFAULT_LIMIT = 80;

const hasZh = (s) => /[\u4e00-\u9fff]/.test(s || "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  if (i === -1 || !process.argv[i + 1]) return fallback;
  return process.argv[i + 1];
}
const LIMIT = parseInt(arg("--limit", String(DEFAULT_LIMIT)), 10);
const NO_PUSH = process.argv.includes("--no-push");

/** Worker 端 DeepSeek 翻译（端点负责从 TMDB 取英文原文再翻译） */
async function translateViaWorker(tmdbId) {
  try {
    const r = await fetch(`${WORKER_BASE}/intelligence/translate-overview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tmdbId }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    return d?.content || null; // { translated, hasOverview }
  } catch (e) {
    console.warn(`  Worker 翻译失败 (tmdbId=${tmdbId}): ${e.message}`);
    return null;
  }
}

// ── Main ──
async function main() {
  if (!existsSync(WALL_PATH)) {
    console.error(`wall.json 不存在: ${WALL_PATH}`);
    process.exit(1);
  }
  const wall = JSON.parse(readFileSync(WALL_PATH, "utf8"));
  const movies = wall.movies || [];

  // pending: summary 缺失或非中文（与 pipeline 的 !summary && !summarySkip 对齐，并涵盖英文残留）
  const pending = movies
    .filter((m) => !m.summarySkip && (!m.summary || !hasZh(m.summary)) && m.tmdbId)
    .sort((a, b) => String(b.firstSeen || "").localeCompare(String(a.firstSeen || "")));
  if (!pending.length) {
    console.log("translate-wall-local: nothing pending");
    return;
  }

  const batch = pending.slice(0, LIMIT);
  console.log(`translate-wall-local: ${pending.length} pending, 本次处理 ${batch.length} 条 (limit=${LIMIT})，翻译走 Worker/DeepSeek`);

  let translated = 0;
  let noOverview = 0;
  let failed = 0;

  const writeWall = () => {
    wall.updated = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
    wall.count = movies.length;
    writeFileSync(WALL_PATH, JSON.stringify(wall, null, 2), "utf8");
  };

  for (const m of batch) {
    const label = String(m.title || m.titleEn || m.tmdbId).slice(0, 24);
    const res = await translateViaWorker(m.tmdbId);
    if (res && res.hasOverview && res.translated) {
      m.summary = res.translated;
      translated++;
    } else if (res && res.hasOverview === false) {
      m.summarySkip = true; // TMDB 无英文简介，永久跳过
      noOverview++;
    } else {
      failed++;
    }
    console.log(`  [${translated + noOverview + failed}/${batch.length}] ${label} → ${res?.translated ? "ok" : res?.hasOverview === false ? "skip(无原文)" : "FAIL"}`);
    if (res) writeWall(); // 逐条落盘：中断/超时只丢当前条
    await sleep(400);     // 温和限速
  }

  writeWall();
  console.log(`\n完成: 翻译 ${translated} | 无原文跳过 ${noOverview} | 失败 ${failed}`);
  if (translated + noOverview > 0) {
    try {
      execSync("git add public/api/wall.json", { cwd: process.cwd() });
      execSync(
        `git commit -q -m "chore: wall translate (${translated} translated, ${noOverview} skip)"`,
        { cwd: process.cwd() }
      );
      console.log("已提交");
      if (!NO_PUSH) {
        execSync("git pull --no-rebase origin main", { cwd: process.cwd(), stdio: "pipe" });
        execSync("git push origin main", { cwd: process.cwd(), stdio: "pipe" });
        console.log("已推送");
      }
    } catch (e) {
      console.warn("git 提交/推送失败 (可手动处理):", e.message);
    }
  }
}

main().catch((e) => {
  console.error("translate-wall-local 异常:", e);
  process.exit(1);
});
