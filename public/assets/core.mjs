// Shared study logic. Runs in two places:
//  - inside the Netlify Function (shared, cross-device storage via Netlify Blobs)
//  - in the browser for single-device mode (localStorage)
// Every operation goes through a small store adapter with conditional writes,
// so concurrent participants can never claim the same allocation slot.

export const STUDY = {
  totalParticipants: 30,          // must be even: equal arms
  exposureMs: 20000,              // identical exposure for both advertisements
  stimuli: {                      // images are served unaltered from /stimuli/
    A: "/stimuli/stimulus-1.jpg",
    B: "/stimuli/stimulus-2.jpg",
  },
  stimulusAspect: [1122, 1402],
};

export const RATING_ITEMS = [
  { id: "q3_ad_appeal", num: 3, short: "Ad appeal", role: "secondary",
    text: "How appealing did you find the advertisement overall?",
    low: "Not at all appealing", high: "Extremely appealing" },
  { id: "q4_purchase_intention", num: 4, short: "Purchase intention", role: "primary",
    text: "How likely would you be to purchase the advertised product if it were available to you?",
    low: "Extremely unlikely", high: "Extremely likely" },
  { id: "q5_emotional_engagement", num: 5, short: "Emotional engagement", role: "secondary",
    text: "How emotionally engaging did you find the advertisement?",
    low: "Not at all engaging", high: "Extremely engaging" },
  { id: "q6_brand_congruence", num: 6, short: "Brand congruence", role: "secondary", notFamiliar: true,
    text: "How well does this advertisement fit your existing perception of Paper Boat?",
    low: "Does not fit at all", high: "Fits extremely well" },
  { id: "q7_lifestyle_relevance", num: 7, short: "Lifestyle relevance", role: "secondary",
    text: "How relevant does the advertised product feel to your current lifestyle?",
    low: "Not at all relevant", high: "Extremely relevant" },
  { id: "q8_brand_modernity", num: 8, short: "Brand modernity", role: "secondary",
    text: "How modern and contemporary does the brand appear in this advertisement?",
    low: "Not at all modern", high: "Extremely modern" },
  { id: "q9_nostalgia", num: 9, short: "Nostalgia", role: "secondary",
    text: "How strongly did the advertisement evoke memories of your childhood?",
    low: "Not at all", high: "Very strongly" },
  { id: "q10_message_clarity", num: 10, short: "Message clarity", role: "secondary",
    text: "How clearly did the advertisement communicate the product being offered?",
    low: "Very unclear", high: "Very clear" },
];

export const Q11_OPTIONS = [
  ["yes", "Yes"], ["no", "No"], ["not_sure", "Not sure"], ["declined", "Prefer not to answer"],
];

const TEXT_LIMIT = 2000;

// ---------- randomness ----------
function randInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}
export function shuffledSequence(total) {
  const half = total / 2;
  const seq = [...Array(half).fill("A"), ...Array(half).fill("B")];
  for (let i = seq.length - 1; i > 0; i--) {           // Fisher–Yates
    const j = randInt(i + 1);
    [seq[i], seq[j]] = [seq[j], seq[i]];
  }
  return seq;
}
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode() {
  let s = "P-";
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[randInt(CODE_ALPHABET.length)];
  return s;
}
function newToken() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// ---------- store helpers ----------
const slotKey = (i) => `slots/${String(i).padStart(3, "0")}`;
const now = () => new Date().toISOString();

export class StudyError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

// read-modify-write with optimistic concurrency
async function update(store, key, fn) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const cur = await store.getJSON(key);
    if (!cur) throw new StudyError("not_found", "Record not found", 404);
    const next = fn(structuredClone(cur.data));
    if (next === undefined) return cur.data;
    const w = await store.setJSON(key, next, { onlyIfMatch: cur.etag });
    if (w && w.modified) return next;
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 80));
  }
  throw new StudyError("busy", "Storage is busy. Please try again.", 503);
}

async function readAllSlots(store, total) {
  return Promise.all([...Array(total).keys()].map((i) => store.getJSON(slotKey(i))));
}

async function authParticipant(store, code, token) {
  if (typeof code !== "string" || typeof token !== "string") throw new StudyError("bad_request", "Missing session", 400);
  const map = await store.getJSON(`codes/${code}`);
  if (!map) throw new StudyError("unknown_session", "Unknown session", 403);
  const slot = await store.getJSON(slotKey(map.data.slot));
  const s = slot && slot.data;
  if (!s || s.code !== code || s.token !== token) throw new StudyError("session_void", "This session is no longer valid.", 403);
  return { slotIndex: map.data.slot, slot: s };
}

// ---------- participant operations ----------
export async function health(store) {
  const cfg = await store.getJSON("config");
  return { ok: true, studyOpen: !!cfg };
}

export async function assign(store) {
  const cfg = await store.getJSON("config");
  if (!cfg) throw new StudyError("not_open", "The study is not open yet.", 409);
  const total = cfg.data.total;
  for (let round = 0; round < 6; round++) {
    const slots = await readAllSlots(store, total);
    const open = slots.map((s, i) => ({ s, i })).filter((x) => x.s && x.s.data.status === "open");
    if (!open.length) throw new StudyError("full", "All participant places have been filled.", 409);
    for (const { s, i } of open) {                       // lowest open position first
      let code;
      for (;;) {                                         // reserve a unique code
        code = newCode();
        const w = await store.setJSON(`codes/${code}`, { slot: i, createdAt: now() }, { onlyIfNew: true });
        if (w && w.modified) break;
      }
      const token = newToken();
      const claimed = { ...s.data, status: "assigned", code, token, assignedAt: now(), exposureStartedAt: null, completedAt: null };
      const w = await store.setJSON(slotKey(i), claimed, { onlyIfMatch: s.etag });
      if (w && w.modified) {
        return { code, token, stimulus: STUDY.stimuli[claimed.treatment], exposureMs: cfg.data.exposureMs };
      }
      await store.setJSON(`codes/${code}`, { slot: i, createdAt: now(), abandonedClaim: true });
    }
  }
  throw new StudyError("busy", "Many people are starting at once. Please try again.", 503);
}

export async function recordEvent(store, { code, token, type }) {
  const { slotIndex } = await authParticipant(store, code, token);
  if (type !== "exposure_start") throw new StudyError("bad_request", "Unknown event", 400);
  await update(store, slotKey(slotIndex), (s) => {
    if (s.code !== code || s.exposureStartedAt) return undefined;
    s.exposureStartedAt = now();
    return s;
  });
  return { ok: true };
}

function cleanText(v) {
  if (v == null) return "";
  if (typeof v !== "string") throw new StudyError("bad_request", "Invalid text answer", 400);
  return v.replace(/\r\n?/g, "\n").trim().slice(0, TEXT_LIMIT);
}
function num(v, lo, hi) {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(hi, Math.max(lo, n));
}

export function sanitizeAnswers(a) {
  if (!a || typeof a !== "object") throw new StudyError("bad_request", "Missing answers", 400);
  const out = {
    q1_brand_recall: cleanText(a.q1_brand_recall),
    q2_product_recall: cleanText(a.q2_product_recall),
  };
  for (const it of RATING_ITEMS) {
    const v = a[it.id];
    if (v === "declined" || (it.notFamiliar && v === "not_familiar")) out[it.id] = v;
    else if (Number.isInteger(v) && v >= 1 && v <= 7) out[it.id] = v;
    else throw new StudyError("bad_request", `Missing or invalid answer for question ${it.num}`, 400);
  }
  if (!Q11_OPTIONS.some(([k]) => k === a.q11_tried_before)) throw new StudyError("bad_request", "Missing answer for question 11", 400);
  out.q11_tried_before = a.q11_tried_before;
  out.q12_stood_out = cleanText(a.q12_stood_out);
  return out;
}

export function sanitizeExposure(e = {}) {
  return {
    targetMs: STUDY.exposureMs,
    measuredMs: num(e.measuredMs, 0, 36e5),
    tabHiddenMs: num(e.tabHiddenMs, 0, 36e5) ?? 0,
    interrupted: e.interrupted === true,
    startedClientAt: typeof e.startedClientAt === "string" ? e.startedClientAt.slice(0, 40) : null,
    endedClientAt: typeof e.endedClientAt === "string" ? e.endedClientAt.slice(0, 40) : null,
  };
}

export async function submit(store, { code, token, answers, exposure, timing }) {
  const { slotIndex, slot } = await authParticipant(store, code, token);
  if (slot.status === "completed") throw new StudyError("duplicate", "A response has already been recorded for this session.", 409);
  const record = {
    code, slot: slotIndex, treatment: slot.treatment,
    assignedAt: slot.assignedAt, exposureStartedAt: slot.exposureStartedAt, submittedAt: now(),
    exposure: sanitizeExposure(exposure),
    timing: { recallPageMs: num(timing && timing.recallPageMs, 0, 864e5), ratingsPageMs: num(timing && timing.ratingsPageMs, 0, 864e5), finalPageMs: num(timing && timing.finalPageMs, 0, 864e5) },
    answers: sanitizeAnswers(answers),
  };
  const w = await store.setJSON(`responses/${code}`, record, { onlyIfNew: true });
  if (!w || !w.modified) throw new StudyError("duplicate", "A response has already been recorded for this session.", 409);
  let voided = false;
  await update(store, slotKey(slotIndex), (s) => {
    if (s.code !== code) { voided = true; return undefined; }
    s.status = "completed";
    s.completedAt = record.submittedAt;
    return s;
  });
  if (voided) {
    await store.delete(`responses/${code}`);
    throw new StudyError("session_void", "This session was closed by the researcher.", 403);
  }
  return { ok: true };
}

// ---------- researcher operations ----------
export async function adminInit(store) {
  if (await store.getJSON("config")) throw new StudyError("exists", "An allocation sequence already exists. Reset the study first to generate a new one.", 409);
  const total = STUDY.totalParticipants;
  if (total % 2) throw new StudyError("config", "Total participants must be even.", 500);
  const sequence = shuffledSequence(total);
  for (let i = 0; i < total; i++) {
    await store.setJSON(slotKey(i), { index: i, treatment: sequence[i], status: "open", code: null, token: null, assignedAt: null, exposureStartedAt: null, completedAt: null, history: [] });
  }
  const cfg = { total, perArm: total / 2, exposureMs: STUDY.exposureMs, createdAt: now(),
    method: "Fisher–Yates shuffle of 15 A + 15 B using crypto.getRandomValues; slots filled in sequence order" };
  cfg.method = cfg.method.replace("15 A + 15 B", `${total / 2} A + ${total / 2} B`);
  await store.setJSON("config", cfg);
  return { ok: true };
}

export async function adminState(store) {
  const cfg = await store.getJSON("config");
  if (!cfg) return { config: null, slots: [], responses: [], codings: {} };
  const slotsRaw = await readAllSlots(store, cfg.data.total);
  const slots = slotsRaw.map((r) => r && r.data).filter(Boolean);
  const allConcluded = slots.every((s) => s.status === "completed");
  const respKeys = await store.list("responses/");
  const responses = (await Promise.all(respKeys.map((k) => store.getJSON(k)))).filter(Boolean).map((r) => r.data);
  const codeKeys = await store.list("coding/");
  const codings = {};
  for (const r of await Promise.all(codeKeys.map((k) => store.getJSON(k)))) if (r) codings[r.data.code] = r.data;
  // Allocation concealment: future (never-assigned) slots do not reveal their treatment.
  const publicSlots = slots.map((s) => {
    const revealed = allConcluded || s.status !== "open" || s.history.length > 0;
    return { index: s.index, status: s.status, code: s.code, treatment: revealed ? s.treatment : null,
      assignedAt: s.assignedAt, exposureStartedAt: s.exposureStartedAt, completedAt: s.completedAt,
      history: s.history.map((h) => ({ code: h.code, assignedAt: h.assignedAt, exposureStartedAt: h.exposureStartedAt, voidedAt: h.voidedAt })) };
  });
  return {
    config: { ...cfg.data, sequence: allConcluded ? slots.map((s) => s.treatment) : null },
    slots: publicSlots, responses, codings,
  };
}

export async function adminReissue(store, { slot }) {
  const cfg = await store.getJSON("config");
  if (!cfg) throw new StudyError("not_open", "No study configured", 409);
  const i = Number(slot);
  if (!Number.isInteger(i) || i < 0 || i >= cfg.data.total) throw new StudyError("bad_request", "Invalid slot", 400);
  let oldCode = null;
  await update(store, slotKey(i), (s) => {
    if (s.status !== "assigned") throw new StudyError("not_reissuable", "Only assigned, uncompleted places can be reissued.", 409);
    oldCode = s.code;
    s.history.push({ code: s.code, assignedAt: s.assignedAt, exposureStartedAt: s.exposureStartedAt, voidedAt: now() });
    Object.assign(s, { status: "open", code: null, token: null, assignedAt: null, exposureStartedAt: null, completedAt: null });
    return s;
  });
  return { ok: true, voidedCode: oldCode };
}

const BRAND_CODES = ["correct", "incorrect", "no_response"];
const PRODUCT_CODES = ["correct", "partial", "incorrect", "no_response"];
export async function adminCoding(store, { code, brand, product, note }) {
  if (!(await store.getJSON(`responses/${code}`))) throw new StudyError("not_found", "No response with that code", 404);
  const cur = await store.getJSON(`coding/${code}`);
  const rec = cur ? cur.data : { code };
  if (brand !== undefined) { if (brand !== null && !BRAND_CODES.includes(brand)) throw new StudyError("bad_request", "Invalid brand code", 400); rec.brand = brand; }
  if (product !== undefined) { if (product !== null && !PRODUCT_CODES.includes(product)) throw new StudyError("bad_request", "Invalid product code", 400); rec.product = product; }
  if (note !== undefined) rec.note = cleanText(note).slice(0, 500);
  rec.updatedAt = now();
  await store.setJSON(`coding/${code}`, rec);
  return { ok: true, coding: rec };
}

export async function adminReset(store) {
  const keys = await store.list("");
  for (const k of keys) await store.delete(k);
  return { ok: true, deleted: keys.length };
}

// ---------- transparent recall coding rules (suggestions only; researcher confirms) ----------
const norm = (s) => (s || "").toLowerCase().replace(/[^a-z]/g, "");
export const RECALL_RULES = {
  brand: "Correct if the answer contains “paper boat” (spaces, hyphens and case ignored, e.g. “paperboat”, “Paper-Boat”). Blank → no response. Anything else → incorrect.",
  product: "Correct if it mentions coffee AND one of sparkling / carbonated / fizzy / zero. Partial if it mentions coffee only, or sparkling / carbonated / zero without coffee. Blank → no response. Anything else → incorrect.",
};
export function suggestBrandCode(text) {
  if (!text || !text.trim()) return "no_response";
  return norm(text).includes("paperboat") ? "correct" : "incorrect";
}
export function suggestProductCode(text) {
  if (!text || !text.trim()) return "no_response";
  const t = text.toLowerCase();
  const coffee = /coff?ee|kaapi|cofee/.test(t);
  const qualifier = /sparkl|carbonat|fizz|\bzero\b|soda/.test(t);
  if (coffee && qualifier) return "correct";
  if (coffee || qualifier) return "partial";
  return "incorrect";
}
