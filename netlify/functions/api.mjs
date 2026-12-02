// Netlify Function: shared, cross-device study storage on Netlify Blobs.
// Routes: /api/health, /api/assign, /api/event, /api/submit, /api/admin/*
import { getStore } from "@netlify/blobs";
import * as core from "../../public/assets/core.mjs";

export function blobAdapter(store) {
  return {
    async getJSON(key) {
      const r = await store.getWithMetadata(key, { type: "json" });
      return r ? { data: r.data, etag: r.etag } : null;
    },
    setJSON: (key, data, opts) => store.setJSON(key, data, opts),
    async list(prefix) {
      const { blobs } = await store.list(prefix ? { prefix } : {});
      return blobs.map((b) => b.key);
    },
    delete: (key) => store.delete(key),
  };
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function handle(req, store, researcherKey) {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  let body = {};
  if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 20000) return json({ error: "too_large", message: "Request too large" }, 413);
    try { body = text ? JSON.parse(text) : {}; } catch { return json({ error: "bad_request", message: "Invalid JSON" }, 400); }
  }
  try {
    if (route === "health" && req.method === "GET") return json({ ...(await core.health(store)), storage: "shared" });
    if (route === "assign" && req.method === "POST") return json(await core.assign(store));
    if (route === "event" && req.method === "POST") return json(await core.recordEvent(store, body));
    if (route === "submit" && req.method === "POST") return json(await core.submit(store, body));

    if (route.startsWith("admin/")) {
      if (!researcherKey || researcherKey.length < 8)
        return json({ error: "no_key", message: "RESEARCHER_KEY is not set (min. 8 characters) in Netlify environment variables. Set it and redeploy." }, 503);
      if (!safeEqual(req.headers.get("x-researcher-key") || "", researcherKey))
        return json({ error: "unauthorised", message: "Incorrect researcher key" }, 401);
      const action = route.slice(6);
      if (action === "verify") return json({ ok: true });
      if (action === "state" && req.method === "GET") return json(await core.adminState(store));
      if (req.method !== "POST") return json({ error: "method" }, 405);
      if (action === "init") return json(await core.adminInit(store));
      if (action === "reissue") return json(await core.adminReissue(store, body));
      if (action === "coding") return json(await core.adminCoding(store, body));
      if (action === "reset") {
        if (body.confirm !== "DELETE ALL DATA") return json({ error: "bad_request", message: "Confirmation text did not match" }, 400);
        return json(await core.adminReset(store));
      }
    }
    return json({ error: "not_found" }, 404);
  } catch (e) {
    if (e instanceof core.StudyError) return json({ error: e.code, message: e.message }, e.status);
    console.error(e);
    return json({ error: "server", message: "Server error. Please try again." }, 500);
  }
}

export default async (req) => {
  const store = blobAdapter(getStore({ name: "ab-study-paperboat", consistency: "strong" }));
  const key = (globalThis.Netlify && Netlify.env.get("RESEARCHER_KEY")) || process.env.RESEARCHER_KEY;
  return handle(req, store, key);
};

export const config = { path: "/api/*" };
