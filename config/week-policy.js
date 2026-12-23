/**
 * Natural-week boundaries in Beijing date space (Monday–Sunday).
 * Shared by the intel Worker and the daily data pipeline so movies / TV
 * categories and coming.json use exactly the same week definition.
 */
export function weekBounds(dayStr) {
  const day = String(dayStr || "").slice(0, 10);
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0 … Sunday = 6
  const startMs = d.getTime() - dow * 86400000;
  const weekStart = new Date(startMs).toISOString().slice(0, 10);
  const weekEnd = new Date(startMs + 6 * 86400000).toISOString().slice(0, 10);
  return { weekStart, weekEnd };
}
