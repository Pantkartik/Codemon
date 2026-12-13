// Shared helpers for the load tests. Talks to a LOCAL Codemon backend only.
export const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};

export const BASE = arg("base", "http://127.0.0.1:3100");

// Refuse anything that is not loopback unless the caller insists. Protects production and shared databases.
const host = new URL(BASE).hostname;
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host) && process.env.ALLOW_REMOTE_LOADTEST !== "yes") {
  console.error(`Refusing to load test ${BASE}: not a loopback address. Set ALLOW_REMOTE_LOADTEST=yes only for a system you own and may stress.`);
  process.exit(2);
}

// The backend rate-limits per IP. Run it with TRUST_PROXY=1 and every virtual client gets its own X-Forwarded-For,
// which is how production (behind Vercel's proxy) sees distinct users.
let ipCounter = Math.floor(Math.random() * 2 ** 23); // random start so parallel generator processes do not share addresses
export const nextIp = () => { ipCounter += 1; return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`; };

export async function api(method, path, { token, body, ip = nextIp() } = {}) {
  const started = performance.now();
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, ms: performance.now() - started, bytes: Buffer.byteLength(text) };
}

export async function register(username) {
  const r = await api("POST", "/api/auth/register", { body: { username, email: `${username}@loadtest.invalid`, password: "load-test-password-1" } });
  if (r.status !== 201) throw new Error(`register ${username}: ${r.status} ${JSON.stringify(r.json)}`);
  return { username, token: r.json.accessToken, userId: r.json.user?.id };
}

export const pct = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : NaN;
export const summarize = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return { n: s.length, p50: +pct(s, .5).toFixed(1), p95: +pct(s, .95).toFixed(1), p99: +pct(s, .99).toFixed(1), max: +(s.at(-1) ?? NaN).toFixed(1) };
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const runPool = async (items, size, fn) => {
  let i = 0; const out = [];
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
};
