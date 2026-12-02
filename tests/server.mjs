// Local stand-in for Netlify: serves /public and routes /api/* to the real function handler.
// Usage: node tests/server.mjs <port> [--no-api]
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { handle } from "../netlify/functions/api.mjs";
import { memStore } from "./memstore.mjs";
const port = Number(process.argv[2] || 8888), noApi = process.argv.includes("--no-api");
const root = new URL("../public/", import.meta.url).pathname;
const store = memStore({ latency: 5 });
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".txt": "text/plain" };
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname.startsWith("/api/")) {
    if (noApi) { res.writeHead(404, { "content-type": "text/html" }); return res.end("<h1>Not found</h1>"); }
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await handle(new Request(url, { method: req.method, headers: req.headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined }), store, "test-researcher-key");
    res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(await r.text());
  }
  let p = url.pathname === "/" ? "/index.html" : url.pathname;
  const f = normalize(join(root, p));
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  try { const b = await readFile(f); res.writeHead(200, { "content-type": types[extname(f)] || "application/octet-stream" }); res.end(b); }
  catch { res.writeHead(404, { "content-type": "text/html" }); res.end("<h1>Not found</h1>"); }
}).listen(port, () => console.log(`listening ${port}${noApi ? " (no api)" : ""}`));
