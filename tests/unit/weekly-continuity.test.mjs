import test from "node:test";
import assert from "node:assert/strict";
import { applyWeeklyContinuity, weekStart, itemKey } from "../../scripts/weekly-continuity.js";

const item = (id, title) => ({ tmdbId: id, title });
const caps = { "movies.json.nowPlaying": 30 };

test("weekStart returns Monday for any day of the week", () => {
  assert.equal(weekStart("2026-12-19"), "2026-12-14"); // Saturday → Monday
  assert.equal(weekStart("2026-12-14"), "2026-12-14"); // Monday itself
  assert.equal(weekStart("2026-12-21"), "2026-12-21"); // next Monday
});

test("itemKey prefers tmdbId and keeps plain keys for locked sections", () => {
  assert.equal(itemKey({ tmdbId: 123 }), "123");
  assert.equal(itemKey({ tmdbId: 123, mediaType: "tv" }), "tv:123");
  assert.equal(itemKey({}), null);
});

test("new week with fresh data resets the lock to the fresh list only", async () => {
  const prev = [item(1, "A"), item(2, "B")];
  const r = await applyWeeklyContinuity({
    file: "movies.json",
    fresh: { updated: "2026-12-21", nowPlaying: [item(9, "Z")] },
    previous: { updated: "2026-12-20", nowPlaying: prev },
    state: { weekStart: "2026-12-14", sections: { "movies.json.nowPlaying": ["1", "2"] }, failures: {} },
    today: "2026-12-21",
    caps,
    verifyDead: false,
  });
  assert.deepEqual(r.data.nowPlaying.map((p) => p.tmdbId), [9]);
  assert.deepEqual(r.state.sections["movies.json.nowPlaying"], ["9"]);
});

test("same-week empty fresh keeps locked items (data-source failure protection)", async () => {
  const prev = [item(1, "A"), item(2, "B")];
  const r = await applyWeeklyContinuity({
    file: "movies.json",
    fresh: { updated: "2026-12-19", nowPlaying: [] },
    previous: { updated: "2026-12-18", nowPlaying: prev },
    state: { weekStart: "2026-12-14", sections: { "movies.json.nowPlaying": ["1", "2"] }, failures: {} },
    today: "2026-12-19",
    caps,
    verifyDead: false,
  });
  assert.deepEqual(r.data.nowPlaying.map((p) => p.tmdbId), [1, 2]);
  assert.equal(r.report[0].emptyFallback, true);
});

test("same-week fresh merges new items with carried locked items and respects cap", async () => {
  const prev = [item(1, "A"), item(2, "B")];
  const fresh = [item(9, "Z"), item(10, "Y")];
  const r = await applyWeeklyContinuity({
    file: "movies.json",
    fresh: { updated: "2026-12-19", nowPlaying: fresh },
    previous: { updated: "2026-12-18", nowPlaying: prev },
    state: { weekStart: "2026-12-14", sections: { "movies.json.nowPlaying": ["1", "2"] }, failures: {} },
    today: "2026-12-19",
    caps: { "movies.json.nowPlaying": 3 },
    verifyDead: false,
  });
  assert.deepEqual(r.data.nowPlaying.map((p) => p.tmdbId), [9, 1, 2]);
  assert.equal(r.report[0].dropped, 1);
});
