// In-memory store with the same conditional-write semantics as Netlify Blobs; random latency to surface races.
export function memStore({ latency = 8 } = {}) {
  const items = new Map(); let v = 0;
  const wait = () => new Promise((r) => setTimeout(r, Math.random() * latency));
  return {
    items,
    async getJSON(k) { await wait(); const it = items.get(k); return it ? { data: structuredClone(it.data), etag: String(it.etag) } : null; },
    async setJSON(k, d, o = {}) {
      await wait();
      const it = items.get(k);
      if (o.onlyIfNew && it) return { modified: false };
      if (o.onlyIfMatch && (!it || String(it.etag) !== o.onlyIfMatch)) return { modified: false };
      items.set(k, { data: structuredClone(d), etag: ++v }); await wait();
      return { modified: true, etag: String(v) };
    },
    async list(prefix) { await wait(); return [...items.keys()].filter((k) => k.startsWith(prefix)).sort(); },
    async delete(k) { await wait(); items.delete(k); },
  };
}
