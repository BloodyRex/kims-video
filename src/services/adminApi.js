const apiBaseUrl = "https://api.bloodyrex.xyz";

export async function adminLogin(password) {
  const r = await fetch(`${apiBaseUrl}/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  return r.json();
}

export async function adminFetchResults(token) {
  const r = await fetch(`${apiBaseUrl}/admin/results`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return r.json();
}

export async function adminDeleteResult(token, id) {
  const r = await fetch(`${apiBaseUrl}/admin/results/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  return r.json();
}

export async function adminPatchResult(token, id, genre) {
  const r = await fetch(`${apiBaseUrl}/admin/results/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ genre }),
  });
  return r.json();
}

export async function adminFetchConfig(token) {
  const r = await fetch(`${apiBaseUrl}/admin/config`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return r.json();
}

// Partial JSON merge: only the keys you send are updated; the rest keep defaults.
export async function adminSaveConfig(token, patchBody) {
  const r = await fetch(`${apiBaseUrl}/admin/config`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(patchBody),
  });
  return r.json();
}

// Trigger GitHub Actions workflow_dispatch to set festival authorization.
export async function adminSetAuthorization(token, editionId, authorization) {
  const r = await fetch(`${apiBaseUrl}/admin/set-authorization`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ edition_id: editionId, authorization }),
  });
  return r.json();
}

// ── Music Wall admin overlay (KV) ──
export async function adminFetchMusicWallState(token) {
  const r = await fetch(`${apiBaseUrl}/admin/music-wall/state`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return r.json();
}

export async function adminPatchMusicWallState(token, patch) {
  const r = await fetch(`${apiBaseUrl}/admin/music-wall/state`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(patch),
  });
  return r.json();
}