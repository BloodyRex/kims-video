// TEMP diagnostic: why is 复仇者联盟5 (id 1003596) missing from movies.json?
// Mirrors worker/intel.js pool queries (handleIntelMovies) with the real token.
const token = process.env.TMDB_API_READ_ACCESS_TOKEN;
if (!token) { console.log("NO TOKEN"); process.exit(1); }
const H = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const iso = (shift) => new Date(Date.now() + shift * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
const today = iso(0);
const TARGETS = new Set([1003596, 1170608]); // 复仇者联盟5, 沙丘3

async function g(path, q = {}) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  Object.entries(q).forEach(([k, v]) => u.searchParams.set(k, String(v)));
  u.searchParams.set("language", "zh-CN");
  const r = await fetch(u, { headers: H });
  if (!r.ok) return { __err: r.status, __body: (await r.text()).slice(0, 200) };
  return r.json();
}

function scan(label, items, offset = 0) {
  const hits = [];
  items.forEach((m, i) => {
    if (TARGETS.has(m.id)) hits.push({ rank: offset + i + 1, id: m.id, title: m.title, release_date: m.release_date, popularity: m.popularity, vote_average: m.vote_average, vote_count: m.vote_count });
  });
  console.log(`[${label}] n=${items.length} hits=${JSON.stringify(hits)}`);
}

console.log("today(Beijing) =", today);

// 1) discover released (intelFetchReleasedMovies: -90d .. today, popularity desc)
{
  let all = [];
  for (let p = 1; p <= 3; p++) {
    const d = await g("/discover/movie", { "primary_release_date.gte": iso(-90), "primary_release_date.lte": today, sort_by: "popularity.desc", page: p });
    if (d.__err) { console.log("discoverReleased p" + p + " ERR", d.__err, d.__body); break; }
    if (p === 1) console.log("discoverReleased total_results =", d.total_results, "total_pages =", d.total_pages);
    all = all.concat(d.results || []);
  }
  scan("discoverReleased(3p)", all);
}

// 2) discover upcoming (intelFetchUpcomingMovies: today .. +90d, popularity desc, page 1)
{
  const d = await g("/discover/movie", { "primary_release_date.gte": today, "primary_release_date.lte": iso(90), sort_by: "popularity.desc", page: 1 });
  if (d.__err) console.log("discoverUpcoming ERR", d.__err, d.__body);
  else { console.log("discoverUpcoming total_results =", d.total_results); scan("discoverUpcoming(1p)", d.results || []); }
}

// 3) now_playing US / CN pages 1-2
for (const region of ["US", "CN"]) {
  let all = [];
  for (let p = 1; p <= 2; p++) {
    const d = await g("/movie/now_playing", { region, page: p });
    if (d.__err) { console.log(`nowPlaying ${region} p${p} ERR`, d.__err); break; }
    if (p === 1) console.log(`nowPlaying ${region} total_results =`, d.total_results);
    all = all.concat(d.results || []);
  }
  scan(`nowPlaying-${region}(2p)`, all);
}

// 4) release_dates for targets (what intelPickCnReleaseDate sees)
for (const id of TARGETS) {
  const rd = await g(`/movie/${id}/release_dates`);
  if (rd.__err) { console.log("release_dates ERR", id, rd.__err); continue; }
  const pick = (cc) => (rd.results || []).find((x) => x.iso_3166_1 === cc);
  const fmt = (cc) => {
    const reg = pick(cc);
    if (!reg) return `${cc}: (none)`;
    return `${cc}: ` + (reg.release_dates || []).map((d) => `${d.release_date?.slice(0, 10)} type${d.type}${d.note ? "(" + d.note + ")" : ""}`).join(", ");
  };
  console.log(`release_dates ${id}:`, fmt("CN"), "|", fmt("US"), "|", fmt("HK"));
  const det = await g(`/movie/${id}`);
  if (!det.__err) console.log(`detail ${id}:`, JSON.stringify({ title: det.title, release_date: det.release_date, popularity: det.popularity, vote_average: det.vote_average, vote_count: det.vote_count, status: det.status }));
}
