// Per-tab sign-in identity.
//
// All tabs of a browser profile share one cookie jar, so one "refresh token" cookie would make
// every tab the same user. Each tab instead gets a random id kept in its own sessionStorage and
// sends it as X-Tab-Id on auth calls; the server names the httpOnly refresh cookie after it
// (rt_<tabId>). Reloading a tab keeps its id (and so its session); a new tab gets a new id and
// starts signed out; two tabs can hold two different users at once.

const KEY = "codemon.tabId";
const CHANNEL = "codemon.tabs";

const newId = (crypto = globalThis.crypto) => {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

let cached;

export function getTabId(storage = globalThis.sessionStorage) {
  if (cached) return cached;
  let id = storage.getItem(KEY);
  if (!id) {
    id = newId();
    storage.setItem(KEY, id);
  }
  cached = id;
  return id;
}

export function resetTabIdForTests() { cached = undefined; }

/**
 * Browsers copy sessionStorage into a duplicated tab or a window.open()ed one, which would make
 * two live tabs share one id (and so one session). Ask the other tabs whether anyone already
 * uses our id; if one answers, mint a fresh id before this tab does any auth.
 * Resolves once the question is settled; call before the first auth request.
 */
export function claimTabId({ storage = globalThis.sessionStorage, Channel = globalThis.BroadcastChannel, wait = 150 } = {}) {
  const id = getTabId(storage);
  if (!Channel) return Promise.resolve(id);
  const channel = new Channel(CHANNEL);
  const nonce = newId();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
    channel.onmessage = ({ data }) => {
      if (data?.id !== getTabId(storage)) return;
      if (data.type === "who-has" && data.nonce !== nonce) channel.postMessage({ type: "i-have", id: data.id, nonce: data.nonce });
      if (data.type === "i-have" && data.nonce === nonce && !settled) {
        const fresh = newId();
        storage.setItem(KEY, fresh);
        cached = fresh;
        finish(fresh);
      }
    };
    channel.postMessage({ type: "who-has", id, nonce });
    setTimeout(() => finish(getTabId(storage)), wait);
  });
}

/** fetch() for /api/auth/*: cookies included, tab id attached. */
export function authFetch(url, options = {}) {
  return fetch(url, {
    ...options,
    credentials: "include",
    headers: { ...(options.headers ?? {}), "X-Tab-Id": getTabId() },
  });
}
