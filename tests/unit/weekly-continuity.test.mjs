import test from "node:test";
import assert from "node:assert/strict";
import { applyWeeklyContinuity, weekStart, itemKey } from "../../scripts/weekly-continuity.js";

const item = (id, title) => ({ mbid: id, title, artist: "Test Artist" });
const caps = { "music.json.picks": 40 };

test("weekStart returns Monday for any day of the week", () => {
  assert.equal(weekStart("2026-12-19"), "2026-12-14"); // Saturday → Monday
  assert.equal(weekStart("2026-12-14"), "2026-12-14"); // Monday itself
  assert.equal(weekStart("2026-12-21"), "2026-12-21"); // next Monday
});

test("itemKey prefers mbid and keeps plain keys for locked sections", () => {
  assert.equal(itemKey({ mbid: "mb-1" }), "mb-1");
  assert.equal(itemKey({ tmdbId: 123 }), "123");
  assert.equal(itemKey({ tmdbId: 123, mediaType: "tv" }), "tv:123");
  assert.equal(itemKey({}), null);
});

test("cross-week carry: new week Monday with empty fresh keeps last week's music picks", async () => {
  const prev = [item("mb-1", "A"), item("mb-2", "B")];
  const r = await applyWeeklyContinuity({
    file: "music.json",
    fresh: { updated: "2026-12-21", picks: [] },
    previous: { updated: "2026-12-20", picks: prev },
    state: { weekStart: "2026-12-14", sections: { "music.json.picks": ["mb-1", "mb-2"] }, failures: {} },
    today: "2026-12-21",
    caps,
    verifyDead: false,
  });
  assert.equal(r.data.picks.length, 2);
  assert.deepEqual(r.state.sections["music.json.picks"], ["mb-1", "mb-2"]);
  assert.equal(r.report[0].crossWeekFallback, true);
});

test("new week with fresh data resets the lock to the fresh list only", async () => {
  const prev = [item("mb-1", "A"), item("mb-2", "B")];
  const r = await applyWeeklyContinuity({
    file: "music.json",
    fresh: { updated: "2026-12-21", picks: [item("mb-9", "Z")] },
    previous: { updated: "2026-12-20", picks: prev },
    state: { weekStart: "2026-12-14", sections: { "music.json.picks": ["mb-1", "mb-2"] }, failures: {} },
    today: "2026-12-21",
    caps,
    verifyDead: false,
  });
  assert.deepEqual(r.data.picks.map((p) => p.mbid), ["mb-9"]);
  assert.deepEqual(r.state.sections["music.json.picks"], ["mb-9"]);
});

test("same-week empty fresh keeps locked items (data-source failure protection)", async () => {
  const prev = [item("mb-1", "A"), item("mb-2", "B")];
  const r = await applyWeeklyContinuity({
    file: "music.json",
    fresh: { updated: "2026-12-19", picks: [] },
    previous: { updated: "2026-12-18", picks: prev },
    state: { weekStart: "2026-12-14", sections: { "music.json.picks": ["mb-1", "mb-2"] }, failures: {} },
    today: "2026-12-19",
    caps,
    verifyDead: false,
  });
  assert.deepEqual(r.data.picks.map((p) => p.mbid), ["mb-1", "mb-2"]);
  assert.equal(r.report[0].emptyFallback, true);
});

test("same-week fresh merges new items with carried locked items and respects cap", async () => {
  const prev = [item("mb-1", "A"), item("mb-2", "B")];
  const freshPicks = [item("mb-9", "Z"), item("mb-10", "Y")];
  const r = await applyWeeklyContinuity({
    file: "music.json",
    fresh: { updated: "2026-12-19", picks: freshPicks },
    previous: { updated: "2026-12-18", picks: prev },
    state: { weekStart: "2026-12-14", sections: { "music.json.picks": ["mb-1", "mb-2"] }, failures: {} },
    today: "2026-12-19",
    caps: { "music.json.picks": 3 },
    verifyDead: false,
  });
  assert.deepEqual(r.data.picks.map((p) => p.mbid), ["mb-9", "mb-1", "mb-2"]);
  assert.equal(r.report[0].dropped, 1);
});
