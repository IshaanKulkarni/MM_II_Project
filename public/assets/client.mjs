// Chooses between shared server storage (Netlify Function) and single-device mode (localStorage).
import * as core from "./core.mjs";

const LOCAL_DB = "abstudy_local_db_v1";
const LOCAL_PASS = "abstudy_local_pass_v1";

export function localStore() {
  const load = () => { try { return JSON.parse(localStorage.getItem(LOCAL_DB)) || { v: 0, items: {} }; } catch { return { v: 0, items: {} }; } };
  const save = (db) => localStorage.setItem(LOCAL_DB, JSON.stringify(db));
  return {
    async getJSON(k) { const it = load().items[k]; return it ? { data: structuredClone(it.data), etag: String(it.etag) } : null; },
    async setJSON(k, data, o = {}) {
      const db = load(); const it = db.items[k];
      if (o.onlyIfNew && it) return { modified: false };
      if (o.onlyIfMatch && (!it || String(it.etag) !== o.onlyIfMatch)) return { modified: false };
      db.v += 1; db.items[k] = { data: structuredClone(data), etag: db.v }; save(db);
      return { modified: true, etag: String(db.v) };
    },
    async list(prefix) { return Object.keys(load().items).filter((k) => k.startsWith(prefix)).sort(); },
    async delete(k) { const db = load(); delete db.items[k]; save(db); },
  };
}

async function sha256(s) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("abstudy:" + s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class ApiError extends Error {
  constructor(code, message, status) { super(message); this.code = code; this.status = status; }
}

export async function detectMode() {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch("/api/health", { cache: "no-store", signal: ctl.signal });
    clearTimeout(t);
    if (r.ok && (r.headers.get("content-type") || "").includes("application/json")) {
      const j = await r.json();
      if (j && j.ok && j.storage === "shared") return "shared";
    }
  } catch { /* fall through */ }
  return "local";
}

function remoteClient() {
  let key = null;
  async function call(path, { method = "GET", body, admin = false } = {}) {
    let r;
    try {
      r = await fetch("/api/" + path, {
        method, cache: "no-store",
        headers: { "content-type": "application/json", ...(admin ? { "x-researcher-key": key || "" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new ApiError("network", "Could not reach the server. Check your connection and try again.", 0); }
    let j = {};
    try { j = await r.json(); } catch { /* ignore */ }
    if (!r.ok) throw new ApiError(j.error || "server", j.message || `Server error (${r.status})`, r.status);
    return j;
  }
  return {
    mode: "shared",
    health: () => call("health"),
    assign: () => call("assign", { method: "POST", body: {} }),
    event: (b) => call("event", { method: "POST", body: b }),
    submit: (b) => call("submit", { method: "POST", body: b }),
    async login(k) { key = k; await call("admin/verify", { method: "POST", body: {}, admin: true }); return true; },
    async verifyKey(k) { const old = key; key = k; try { await call("admin/verify", { method: "POST", body: {}, admin: true }); return true; } catch (e) { if (e.status === 401) return false; throw e; } finally { key = old; } },
    state: () => call("admin/state", { admin: true }),
    init: () => call("admin/init", { method: "POST", body: {}, admin: true }),
    reissue: (slot) => call("admin/reissue", { method: "POST", body: { slot }, admin: true }),
    coding: (b) => call("admin/coding", { method: "POST", body: b, admin: true }),
    reset: (confirm) => call("admin/reset", { method: "POST", body: { confirm }, admin: true }),
  };
}

function localClient() {
  const store = localStore();
  let authed = false;
  const wrap = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e instanceof core.StudyError) throw new ApiError(e.code, e.message, e.status);
      throw e;
    }
  };
  const need = () => { if (!authed) throw new ApiError("unauthorised", "Log in first", 401); };
  return {
    mode: "local",
    health: () => wrap(() => core.health(store)),
    assign: () => wrap(() => core.assign(store)),
    event: (b) => wrap(() => core.recordEvent(store, b)),
    submit: (b) => wrap(() => core.submit(store, b)),
    hasPasscode: () => !!localStorage.getItem(LOCAL_PASS),
    async setPasscode(p) { localStorage.setItem(LOCAL_PASS, await sha256(p)); authed = true; },
    async login(p) {
      const h = localStorage.getItem(LOCAL_PASS);
      if (!h) throw new ApiError("no_key", "No passcode set on this device yet", 400);
      if (h !== (await sha256(p))) throw new ApiError("unauthorised", "Incorrect passcode", 401);
      authed = true; return true;
    },
    async verifyKey(p) { const h = localStorage.getItem(LOCAL_PASS); return !!h && h === (await sha256(p)); },
    state: () => { need(); return wrap(() => core.adminState(store)); },
    init: () => { need(); return wrap(() => core.adminInit(store)); },
    reissue: (slot) => { need(); return wrap(() => core.adminReissue(store, { slot })); },
    coding: (b) => { need(); return wrap(() => core.adminCoding(store, b)); },
    reset: (confirm) => {
      need();
      if (confirm !== "DELETE ALL DATA") throw new ApiError("bad_request", "Confirmation text did not match", 400);
      return wrap(() => core.adminReset(store));
    },
  };
}

export function makeClient(mode) { return mode === "shared" ? remoteClient() : localClient(); }
