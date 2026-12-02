import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../public/assets/core.mjs";
import { handle } from "../netlify/functions/api.mjs";
import { describe, toCSV, rawRows, summaryRows, RAW_COLUMNS, ratingStats } from "../public/assets/analysis.mjs";
import { memStore } from "./memstore.mjs";

const answers = (o = {}) => ({ q1_brand_recall: "Paper boat", q2_product_recall: "sparkling coffee",
  q3_ad_appeal: 5, q4_purchase_intention: 4, q5_emotional_engagement: 3, q6_brand_congruence: "not_familiar",
  q7_lifestyle_relevance: 2, q8_brand_modernity: 6, q9_nostalgia: "declined", q10_message_clarity: 7,
  q11_tried_before: "no", q12_stood_out: "the can", ...o });

test("not open before sequence generated", async () => {
  const s = memStore();
  await assert.rejects(core.assign(s), { code: "not_open" });
});

test("balanced 15/15 allocation under 45 concurrent starts; no slot claimed twice", async () => {
  const s = memStore({ latency: 15 });
  await core.adminInit(s);
  const cfg = (await s.getJSON("config")).data;
  assert.equal(cfg.total, 30);
  const results = await Promise.allSettled(Array.from({ length: 45 }, () => core.assign(s)));
  const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
  const fail = results.filter((r) => r.status === "rejected");
  assert.equal(ok.length, 30);
  assert.ok(fail.every((f) => f.reason.code === "full"), fail.map((f) => f.reason.code).join());
  assert.equal(new Set(ok.map((o) => o.code)).size, 30);
  const st = await core.adminState(s);
  assert.equal(st.slots.filter((x) => x.status === "assigned").length, 30);
  assert.equal(st.slots.filter((x) => x.treatment === "A").length, 15);
  assert.equal(st.slots.filter((x) => x.treatment === "B").length, 15);
  assert.equal(new Set(st.slots.map((x) => x.code)).size, 30);
  // each code maps to its slot and the stimulus matches the slot's treatment
  for (const o of ok) {
    const map = (await s.getJSON(`codes/${o.code}`)).data;
    const slot = (await s.getJSON(`slots/${String(map.slot).padStart(3, "0")}`)).data;
    assert.equal(slot.code, o.code);
    assert.equal(o.stimulus, core.STUDY.stimuli[slot.treatment]);
    assert.equal(o.exposureMs, 20000);
  }
});

test("sequence randomness: both arms appear in varied orders across generations", async () => {
  const seqs = new Set();
  for (let i = 0; i < 20; i++) { const q = core.shuffledSequence(30); assert.equal(q.filter((x) => x === "A").length, 15); seqs.add(q.join("")); }
  assert.equal(seqs.size, 20);
});

test("submit: token check, validation, duplicate prevention (incl. concurrent)", async () => {
  const s = memStore();
  await core.adminInit(s);
  const a = await core.assign(s);
  await assert.rejects(core.submit(s, { code: a.code, token: "x", answers: answers() }), { code: "session_void" });
  await assert.rejects(core.submit(s, { code: "P-NOPE00", token: a.token, answers: answers() }), { code: "unknown_session" });
  await assert.rejects(core.submit(s, { code: a.code, token: a.token, answers: answers({ q4_purchase_intention: 8 }) }), { code: "bad_request" });
  await assert.rejects(core.submit(s, { code: a.code, token: a.token, answers: answers({ q4_purchase_intention: 0 }) }), { code: "bad_request" });
  await assert.rejects(core.submit(s, { code: a.code, token: a.token, answers: answers({ q3_ad_appeal: "not_familiar" }) }), { code: "bad_request" });
  await assert.rejects(core.submit(s, { code: a.code, token: a.token, answers: answers({ q11_tried_before: undefined }) }), { code: "bad_request" });
  await core.recordEvent(s, { code: a.code, token: a.token, type: "exposure_start" });
  const both = await Promise.allSettled([1, 2, 3].map(() => core.submit(s, { code: a.code, token: a.token, answers: answers(), exposure: { measuredMs: 20004, tabHiddenMs: 0 } })));
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(both.filter((r) => r.status === "rejected").every((r) => r.reason.code === "duplicate"));
  const st = await core.adminState(s);
  assert.equal(st.responses.length, 1);
  const r = st.responses[0];
  assert.equal(r.answers.q6_brand_congruence, "not_familiar");
  assert.equal(r.answers.q9_nostalgia, "declined");
  assert.ok(r.exposureStartedAt);
  assert.equal(r.exposure.measuredMs, 20004);
  assert.equal(st.slots.find((x) => x.code === a.code).status, "completed");
});

test("void & reissue keeps the same treatment and rejects the voided code", async () => {
  const s = memStore();
  await core.adminInit(s);
  const a1 = await core.assign(s);
  const a2 = await core.assign(s);
  const st0 = await core.adminState(s);
  const slot0 = st0.slots[0];
  assert.equal(slot0.code, a1.code);
  assert.equal(st0.slots[2].treatment, null, "future slot treatment concealed");
  await core.adminReissue(s, { slot: 0 });
  await assert.rejects(core.submit(s, { code: a1.code, token: a1.token, answers: answers() }), { code: "session_void" });
  const a3 = await core.assign(s);
  const st1 = await core.adminState(s);
  assert.equal(st1.slots[0].code, a3.code);
  assert.equal(st1.slots[0].treatment, slot0.treatment);
  assert.equal(st1.slots[0].history[0].code, a1.code);
  assert.equal(a3.stimulus, a1.stimulus);
  await core.submit(s, { code: a2.code, token: a2.token, answers: answers() });
  await assert.rejects(core.adminReissue(s, { slot: 1 }), { code: "not_reissuable" });
  const rows = rawRows(st1);
  assert.ok(rows.some((r) => r.participant_code === a1.code && r.record_status === "void_reissued"));
});

test("HTTP handler: auth, routing, reset confirmation", async () => {
  const s = memStore();
  const req = (p, method = "GET", body, key) => handle(new Request("http://x/api/" + p, { method, headers: key ? { "x-researcher-key": key } : {}, body: body ? JSON.stringify(body) : undefined }), s, "correct-horse");
  assert.equal((await req("health")).status, 200);
  assert.equal((await (await req("health")).json()).storage, "shared");
  assert.equal((await req("admin/state")).status, 401);
  assert.equal((await req("admin/state", "GET", null, "wrong-horse")).status, 401);
  assert.equal((await req("admin/init", "POST", {}, "correct-horse")).status, 200);
  assert.equal((await req("admin/init", "POST", {}, "correct-horse")).status, 409);
  const as = await (await req("assign", "POST", {})).json();
  assert.ok(as.code && as.token && as.stimulus);
  assert.equal(JSON.stringify(as).includes('"A"') || JSON.stringify(as).includes('"B"'), false, "assign response carries no treatment label");
  assert.equal((await req("admin/reset", "POST", { confirm: "yes" }, "correct-horse")).status, 400);
  assert.equal((await req("admin/reset", "POST", { confirm: "DELETE ALL DATA" }, "correct-horse")).status, 200);
  assert.equal((await (await req("health")).json()).studyOpen, false);
  const noKey = await handle(new Request("http://x/api/admin/state"), s, undefined);
  assert.equal(noKey.status, 503);
});

test("descriptive statistics", () => {
  const d = describe([4, 1, 3, 2, "declined", null]);
  assert.equal(d.n, 4); assert.equal(d.mean, 2.5); assert.equal(d.median, 2.5);
  assert.ok(Math.abs(d.sd - 1.2909944) < 1e-6);
  assert.deepEqual(describe([5]), { n: 1, mean: 5, median: 5, sd: null });
  assert.equal(describe([]).mean, null);
  assert.equal(describe([7, 1, 4]).median, 4);
});

test("CSV escaping, BOM, formula-injection guard, declined kept blank not zero", async () => {
  const csv = toCSV(["a", "b"], [{ a: 'he said "hi", ok', b: "=SUM(A1)" }, { a: "line1\nline2", b: 3.14159 }]);
  assert.ok(csv.startsWith("﻿a,b\r\n"));
  assert.ok(csv.includes('"he said ""hi"", ok"'));
  assert.ok(csv.includes("'=SUM(A1)"));
  assert.ok(csv.includes('"line1\nline2",3.1416'));
  const s = memStore();
  await core.adminInit(s);
  const a = await core.assign(s);
  await core.submit(s, { code: a.code, token: a.token, answers: answers(), exposure: { measuredMs: 20001 } });
  const st = await core.adminState(s);
  const row = rawRows(st).find((r) => r.participant_code === a.code);
  assert.equal(row.q9_nostalgia, null); assert.equal(row.q9_nostalgia_status, "declined");
  assert.equal(row.q6_brand_congruence, null); assert.equal(row.q6_brand_congruence_status, "not_familiar");
  assert.equal(row.q1_brand_code_rule, "correct"); assert.equal(row.q2_product_code_rule, "correct");
  const out = toCSV(RAW_COLUMNS, rawRows(st));
  assert.equal(out.split("\r\n")[0].replace("﻿", ""), RAW_COLUMNS.join(","));
  const sr = summaryRows(st);
  const q9 = sr.find((r) => r.variable === "q9_nostalgia" && r.group === row.treatment);
  assert.equal(q9.n_valid, 0); assert.equal(q9.n_declined, 1); assert.equal(q9.mean, null);
});

test("recall coding suggestions", () => {
  for (const [t, c] of [["Paper Boat", "correct"], ["paperboat", "correct"], ["paper-boat drinks", "correct"], ["", "no_response"], ["Coca cola", "incorrect"], ["Paper", "incorrect"]]) assert.equal(core.suggestBrandCode(t), c, t);
  for (const [t, c] of [["Sparkling coffee", "correct"], ["zero coffee", "correct"], ["cold coffee", "partial"], ["sparkling water", "partial"], ["juice", "incorrect"], ["  ", "no_response"]]) assert.equal(core.suggestProductCode(t), c, t);
});

test("researcher recall override is stored and wins over the rule", async () => {
  const { finalCodes, recallStats } = await import("../public/assets/analysis.mjs");
  const s = memStore();
  await core.adminInit(s);
  const a = await core.assign(s);
  await core.submit(s, { code: a.code, token: a.token, answers: answers({ q1_brand_recall: "Paperbot", q2_product_recall: "coffee" }) });
  let st = await core.adminState(s);
  assert.equal(finalCodes(st.responses[0], st.codings).brand, "incorrect");
  await core.adminCoding(s, { code: a.code, brand: "correct", product: "partial" });
  await assert.rejects(core.adminCoding(s, { code: a.code, brand: "maybe" }), { code: "bad_request" });
  st = await core.adminState(s);
  const c = finalCodes(st.responses[0], st.codings);
  assert.equal(c.brand, "correct"); assert.equal(c.brandRule, "incorrect"); assert.equal(c.brandResearcher, "correct");
  const g = st.responses[0].treatment;
  assert.equal(recallStats(st).brand[g].counts.correct, 1); assert.equal(recallStats(st).brand[g].reviewed, 1);
  await core.adminCoding(s, { code: a.code, brand: null });
  st = await core.adminState(s);
  assert.equal(finalCodes(st.responses[0], st.codings).brand, "incorrect");
});
