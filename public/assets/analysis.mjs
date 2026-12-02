// Pure analysis + CSV functions (no DOM) so they can be unit-tested.
import { RATING_ITEMS, Q11_OPTIONS, suggestBrandCode, suggestProductCode } from "./core.mjs";

export const TREATMENTS = {
  A: "Original: product-focused contemporary advertisement",
  B: "Proposed: 'The Forbidden Sip' nostalgia-plus-contemporary advertisement",
};
export const GROUPS = ["A", "B"];

export function describe(values) {
  const v = values.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  const n = v.length;
  if (!n) return { n: 0, mean: null, median: null, sd: null };
  const mean = v.reduce((s, x) => s + x, 0) / n;
  const median = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  const sd = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : null;   // sample SD (n − 1)
  return { n, mean, median, sd };
}

export function finalCodes(resp, codings) {
  const c = codings[resp.code] || {};
  const bRule = suggestBrandCode(resp.answers.q1_brand_recall);
  const pRule = suggestProductCode(resp.answers.q2_product_recall);
  return {
    brandRule: bRule, brandResearcher: c.brand ?? null, brand: c.brand ?? bRule,
    productRule: pRule, productResearcher: c.product ?? null, product: c.product ?? pRule,
    brandReviewed: c.brand != null, productReviewed: c.product != null, note: c.note || "",
  };
}

export const completed = (state) => state.responses.filter((r) => GROUPS.includes(r.treatment));

export function ratingStats(state) {
  const resp = completed(state);
  return RATING_ITEMS.map((it) => {
    const by = {};
    for (const g of GROUPS) {
      const rs = resp.filter((r) => r.treatment === g);
      const vals = rs.map((r) => r.answers[it.id]);
      by[g] = { ...describe(vals),
        declined: vals.filter((v) => v === "declined").length,
        notFamiliar: vals.filter((v) => v === "not_familiar").length,
        missing: vals.filter((v) => v === undefined || v === null || v === "").length,
        total: rs.length };
    }
    const diff = by.A.mean != null && by.B.mean != null ? by.B.mean - by.A.mean : null;
    const mdiff = by.A.median != null && by.B.median != null ? by.B.median - by.A.median : null;
    return { item: it, by, diff, medianDiff: mdiff };
  });
}

export function recallStats(state) {
  const resp = completed(state);
  const out = { brand: {}, product: {} };
  for (const g of GROUPS) {
    const rs = resp.filter((r) => r.treatment === g);
    const codes = rs.map((r) => finalCodes(r, state.codings));
    for (const k of ["brand", "product"]) {
      const counts = { correct: 0, partial: 0, incorrect: 0, no_response: 0 };
      codes.forEach((c) => { counts[c[k]] += 1; });
      out[k][g] = { n: rs.length, counts, reviewed: codes.filter((c) => c[k + "Reviewed"]).length };
    }
  }
  return out;
}

export function q11Stats(state) {
  const resp = completed(state);
  const out = {};
  for (const g of GROUPS) {
    const rs = resp.filter((r) => r.treatment === g);
    out[g] = { n: rs.length, counts: Object.fromEntries(Q11_OPTIONS.map(([k]) => [k, rs.filter((r) => r.answers.q11_tried_before === k).length])) };
  }
  return out;
}

const STOP = new Set("the and was that this with for are but its it's not you your very had have has from they them their there what which who how all just more most some into out about would could should been were also like really only than then when where while being because over such can did does doing too own same few each both any other off very i me my we our a an of to in on at by as is be or so if no it".split(" "));
export function wordFrequencies(texts, top = 12) {
  const df = new Map();
  for (const t of texts) {
    const words = new Set((t || "").toLowerCase().match(/[a-z][a-z']{2,}/g) || []);
    for (const w of words) if (!STOP.has(w)) df.set(w, (df.get(w) || 0) + 1);
  }
  return [...df.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top);
}

// ---------------- CSV ----------------
function cell(v) {
  if (v === null || v === undefined) return "";
  let s = typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 10000) / 10000)) : String(v);
  if (/^[=+\-@\t\r]/.test(s) && typeof v !== "number") s = "'" + s;   // spreadsheet formula-injection guard
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCSV(columns, rows) {
  return "﻿" + [columns.map(cell).join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}

const secs = (ms) => (typeof ms === "number" ? Math.round(ms / 100) / 10 : null);
function ratingStatus(v) {
  if (typeof v === "number") return "answered";
  if (v === "declined") return "declined";
  if (v === "not_familiar") return "not_familiar";
  return "missing";
}

export const RAW_COLUMNS = [
  "participant_code", "allocation_position", "treatment", "treatment_description", "record_status",
  "assigned_at", "exposure_started_at_server", "exposure_started_at_client", "exposure_ended_at_client",
  "exposure_target_ms", "exposure_measured_ms", "exposure_tab_hidden_ms", "exposure_interrupted", "submitted_at",
  "recall_page_seconds", "ratings_page_seconds", "final_page_seconds",
  "q1_brand_recall_text", "q1_brand_code_rule", "q1_brand_code_researcher", "q1_brand_code_final",
  "q2_product_recall_text", "q2_product_code_rule", "q2_product_code_researcher", "q2_product_code_final",
  ...RATING_ITEMS.flatMap((it) => [it.id, it.id + "_status"]),
  "q11_tried_before", "q12_stood_out", "coding_note",
];

export function rawRows(state) {
  const rows = [];
  const byCode = Object.fromEntries(state.responses.map((r) => [r.code, r]));
  for (const s of state.slots) {
    if (s.status === "completed" && byCode[s.code]) {
      const r = byCode[s.code];
      const c = finalCodes(r, state.codings);
      const row = {
        participant_code: r.code, allocation_position: r.slot + 1, treatment: r.treatment, treatment_description: TREATMENTS[r.treatment],
        record_status: "completed", assigned_at: r.assignedAt, exposure_started_at_server: r.exposureStartedAt,
        exposure_started_at_client: r.exposure.startedClientAt, exposure_ended_at_client: r.exposure.endedClientAt,
        exposure_target_ms: r.exposure.targetMs, exposure_measured_ms: r.exposure.measuredMs, exposure_tab_hidden_ms: r.exposure.tabHiddenMs,
        exposure_interrupted: r.exposure.interrupted ? "yes" : "no", submitted_at: r.submittedAt,
        recall_page_seconds: secs(r.timing.recallPageMs), ratings_page_seconds: secs(r.timing.ratingsPageMs), final_page_seconds: secs(r.timing.finalPageMs),
        q1_brand_recall_text: r.answers.q1_brand_recall, q1_brand_code_rule: c.brandRule, q1_brand_code_researcher: c.brandResearcher, q1_brand_code_final: c.brand,
        q2_product_recall_text: r.answers.q2_product_recall, q2_product_code_rule: c.productRule, q2_product_code_researcher: c.productResearcher, q2_product_code_final: c.product,
        q11_tried_before: r.answers.q11_tried_before, q12_stood_out: r.answers.q12_stood_out, coding_note: c.note,
      };
      for (const it of RATING_ITEMS) {
        const v = r.answers[it.id];
        row[it.id] = typeof v === "number" ? v : null;
        row[it.id + "_status"] = ratingStatus(v);
      }
      rows.push(row);
    } else if (s.status === "assigned") {
      rows.push({ participant_code: s.code, allocation_position: s.index + 1, treatment: s.treatment, treatment_description: TREATMENTS[s.treatment],
        record_status: s.exposureStartedAt ? "incomplete_exposed" : "incomplete_not_exposed",
        assigned_at: s.assignedAt, exposure_started_at_server: s.exposureStartedAt, exposure_target_ms: state.config?.exposureMs });
    }
    for (const h of s.history || []) {
      rows.push({ participant_code: h.code, allocation_position: s.index + 1, treatment: s.treatment, treatment_description: TREATMENTS[s.treatment],
        record_status: "void_reissued", assigned_at: h.assignedAt, exposure_started_at_server: h.exposureStartedAt, exposure_target_ms: state.config?.exposureMs, coding_note: `voided ${h.voidedAt}` });
    }
  }
  return rows.sort((a, b) => a.allocation_position - b.allocation_position || String(a.assigned_at).localeCompare(String(b.assigned_at)));
}

export const SUMMARY_COLUMNS = ["section", "variable", "question", "label", "outcome_role", "group", "n_valid", "mean", "median", "sd",
  "n_declined", "n_not_familiar", "n_missing", "category", "count", "proportion", "n_reviewed_by_researcher", "note"];

export function summaryRows(state) {
  const rows = [];
  for (const s of ratingStats(state)) {
    const base = { section: "rating_1to7", variable: s.item.id, question: s.item.num, label: s.item.short,
      outcome_role: s.item.role === "primary" ? "primary" : "secondary/exploratory" };
    for (const g of GROUPS) {
      const b = s.by[g];
      rows.push({ ...base, group: g, n_valid: b.n, mean: b.mean, median: b.median, sd: b.sd, n_declined: b.declined, n_not_familiar: s.item.notFamiliar ? b.notFamiliar : null, n_missing: b.missing,
        note: "Excludes 'Prefer not to answer'" + (s.item.notFamiliar ? " and 'Not familiar enough to assess'" : "") + "; SD uses n-1" });
    }
    rows.push({ ...base, group: "B minus A", mean: s.diff, median: s.medianDiff, note: "Raw difference (B - A); no inferential test" });
  }
  const rc = recallStats(state);
  for (const [k, q, label] of [["brand", 1, "Brand recall"], ["product", 2, "Product recall"]]) {
    for (const g of GROUPS) {
      const x = rc[k][g];
      for (const cat of k === "brand" ? ["correct", "incorrect", "no_response"] : ["correct", "partial", "incorrect", "no_response"]) {
        rows.push({ section: "recall", variable: k === "brand" ? "q1_brand_code_final" : "q2_product_code_final", question: q, label, outcome_role: "secondary/exploratory",
          group: g, n_valid: x.n, category: cat, count: x.counts[cat], proportion: x.n ? x.counts[cat] / x.n : null, n_reviewed_by_researcher: x.reviewed,
          note: "Final code = researcher code where set, otherwise rule-based suggestion" });
      }
    }
  }
  const q11 = q11Stats(state);
  for (const g of GROUPS) for (const [k] of Q11_OPTIONS) {
    rows.push({ section: "prior_trial", variable: "q11_tried_before", question: 11, label: "Tried product before", outcome_role: "descriptive/covariate",
      group: g, n_valid: q11[g].n, category: k, count: q11[g].counts[k], proportion: q11[g].n ? q11[g].counts[k] / q11[g].n : null });
  }
  return rows;
}
