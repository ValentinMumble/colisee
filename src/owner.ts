/**
 * Colisée holds one person's orders: the server answers only to its owner's key (OWNER_KEY). The owner opens the site
 * once as /#owner=<key>, or pastes the key in Setup: it is kept in this browser and sent with each request.
 */
const KEY = 'colisee.owner';

export function ownerKey(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setOwnerKey(key: string | null) {
  try {
    if (key) localStorage.setItem(KEY, key);
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the key lasts until the next reload.
  }
}

/** Keeps the key from a #owner=... address and takes it out of the address bar. */
export function captureOwnerKey() {
  const match = /^#owner=(.+)$/.exec(window.location.hash);
  if (!match) return;
  setOwnerKey(decodeURIComponent(match[1]));
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

/** Headers for the API: the owner's key, when this browser has it. */
export function authHeaders(): HeadersInit {
  const key = ownerKey();

  return key ? {authorization: `Bearer ${key}`} : {};
}
