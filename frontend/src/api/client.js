export const ENV_API_URL = (import.meta.env.VITE_API_URL || "")
  .trim()
  .replace(/\/+$/, "");

export function loadSavedMapping(storeId) {
  try {
    const raw = localStorage.getItem(`csv_mapping:${storeId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveStoreMapping(storeId, mapping) {
  try {
    localStorage.setItem(`csv_mapping:${storeId}`, JSON.stringify(mapping));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function loadAuthToken() {
  try {
    return localStorage.getItem("auth_token") || "";
  } catch {
    return "";
  }
}

export function saveAuthToken(token) {
  try {
    if (token) localStorage.setItem("auth_token", token);
    else localStorage.removeItem("auth_token");
  } catch {
    // Ignore storage errors
  }
}

export async function openWithAuth(url, token) {
  if (!token) {
    window.open(url, "_blank");
    return;
  }
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return;
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  window.open(objUrl, "_blank");
  setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
}
