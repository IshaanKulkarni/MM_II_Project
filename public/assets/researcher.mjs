import { RATING_ITEMS, Q11_OPTIONS, RECALL_RULES, STUDY } from "./core.mjs";
import { detectMode, makeClient } from "./client.mjs";
import { TREATMENTS, GROUPS, ratingStats, recallStats, q11Stats, finalCodes, wordFrequencies, completed,
  toCSV, rawRows, RAW_COLUMNS, summaryRows, SUMMARY_COLUMNS } from "./analysis.mjs";

const app = document.getElementById("app");
const tip = document.getElementById("tip");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const f2 = (x) => (x == null ? "–" : x.toFixed(2));
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
const signed = (x) => (x == null ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(2));
const SHORT = { A: "A · Original", B: "B · Forbidden Sip" };
const COLOR = { A: "var(--series-a)", B: "var(--series-b)" };
let client, mode, state = null;

// ---------------- auth ----------------
async function boot() {
  mode = await detectMode();
  client = makeClient(mode);
  const saved = sessionStorage.getItem("abstudy_rkey");
  if (saved) { try { await client.login(saved); return load(); } catch { sessionStorage.removeItem("abstudy_rkey"); } }
  renderLogin();
}

function modeBanner() {
  return mode === "shared"
    ? `<span class="badge ok">Shared server storage · all devices</span>`
    : `<span class="badge warn">Single-device mode</span>`;
}
function localWarning() {
  return mode === "local" ? `<div class="notice"><strong>Shared cross-device storage is unavailable</strong> (the Netlify Function at <code>/api</code> is not responding — e.g. the site was deployed by drag-and-drop, or opened locally).
    The study is running in <strong>single-device mode</strong>: allocation and responses are stored only in this browser on this device, so every participant must use <em>this</em> device, operated by a researcher.
    Clearing browser data deletes everything — <strong>export the CSV after every session</strong>.</div>` : "";
}

function renderLogin(msg = "") {
  const firstLocal = mode === "local" && !client.hasPasscode();
  app.innerHTML = `
  <div class="card">
    <div class="row" style="justify-content:space-between"><h1>Researcher dashboard</h1>${modeBanner()}</div>
    ${localWarning()}
    ${firstLocal
      ? `<p>Set a researcher passcode for this device. You will need it to open this dashboard and to reset the device between participants.</p>
         <div class="row"><input type="password" id="k1" placeholder="New passcode (min. 6 characters)"><input type="password" id="k2" placeholder="Repeat passcode"><button class="btn" id="go">Set passcode</button></div>`
      : `<p>${mode === "shared" ? "Enter the researcher key (the <code>RESEARCHER_KEY</code> environment variable set in Netlify)." : "Enter this device's researcher passcode."}</p>
         <div class="row"><input type="password" id="k1" placeholder="Researcher key"><button class="btn" id="go">Open dashboard</button></div>`}
    <p class="error" id="msg">${esc(msg)}</p>
  </div>`;
  const go = document.getElementById("go");
  const k1 = document.getElementById("k1");
  k1.focus();
  const submit = async () => {
    const k = k1.value;
    try {
      if (firstLocal) {
        if (k.length < 6) return renderLogin("Passcode must be at least 6 characters.");
        if (k !== document.getElementById("k2").value) return renderLogin("Passcodes do not match.");
        await client.setPasscode(k);
      } else {
        await client.login(k);
      }
      sessionStorage.setItem("abstudy_rkey", k);
      load();
    } catch (e) { renderLogin(e.message); }
  };
  go.onclick = submit;
  app.querySelectorAll("input").forEach((i) => i.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); }));
}

async function load() {
  try { state = await client.state(); render(); }
  catch (e) { if (e.status === 401) { sessionStorage.removeItem("abstudy_rkey"); renderLogin(e.message); } else app.innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p><button class="btn" onclick="location.reload()">Retry</button></div>`; }
}

// ---------------- charts ----------------
function roundedTop(x, y0, w, yTop, r = 4) {
  const h = y0 - yTop;
  if (h <= 0.5) return "";
  r = Math.min(r, h, w / 2);
  return `M${x},${y0}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${y0}Z`;
}
function groupedBars({ categories, values, tips, min, max, ticks, fmt, primaryIndex = -1, height = 340, width = 1000 }) {
  const W = width, H = height, m = { l: 48, r: 12, t: 14, b: 62 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const y = (v) => m.t + ph - ((v - min) / (max - min)) * ph;
  const gw = pw / categories.length, bw = Math.min(34, (gw - 24) / 2);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" style="display:block;font-family:inherit">`;
  for (const t of ticks) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)" stroke-width="1"/><text x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end" font-size="12" fill="var(--text-secondary)">${fmt(t)}</text>`;
  categories.forEach((cat, i) => {
    const cx = m.l + i * gw + gw / 2;
    GROUPS.forEach((g, gi) => {
      const v = values[g][i];
      const x = cx - bw - 1 + gi * (bw + 2);
      if (v != null) s += `<path d="${roundedTop(x, y(min), bw, y(v))}" fill="${COLOR[g]}"/>`;
      s += `<rect x="${x - 2}" y="${m.t}" width="${bw + 4}" height="${ph}" fill="transparent" data-tip="${esc(tips[g][i])}"/>`;
    });
    const words = cat.split(" ");
    const lines = words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)).join(" "), words.slice(Math.ceil(words.length / 2)).join(" ")] : [cat];
    lines.forEach((ln, li) => { s += `<text x="${cx}" y="${H - m.b + 20 + li * 15}" text-anchor="middle" font-size="12.5" fill="var(--text-primary)" ${i === primaryIndex ? 'font-weight="700"' : ""}>${esc(ln)}</text>`; });
    if (i === primaryIndex) s += `<text x="${cx}" y="${H - m.b + 20 + lines.length * 15}" text-anchor="middle" font-size="11" fill="var(--text-secondary)">(primary)</text>`;
  });
  s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(min)}" y2="${y(min)}" stroke="var(--text-secondary)" stroke-width="1"/></svg>`;
  return s;
}
const legend = () => `<div class="legend">${GROUPS.map((g) => `<span><span class="sw" style="background:${COLOR[g]}"></span>${SHORT[g]}</span>`).join("")}</div>`;
document.addEventListener("mousemove", (e) => {
  const t = e.target.closest && e.target.closest("[data-tip]");
  if (!t) { tip.style.opacity = 0; return; }
  tip.textContent = t.getAttribute("data-tip");
  tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + "px";
  tip.style.top = e.clientY + 14 + "px";
  tip.style.opacity = 1;
});

// ---------------- render ----------------
function render() {
  const cfg = state.config;
  const head = `<div class="card"><div class="row" style="justify-content:space-between">
      <div><h1>Researcher dashboard</h1><p class="muted small">Paper Boat Zero Sparkling Coffee · advertising A/B experiment · ${STUDY.totalParticipants} participants, ${STUDY.exposureMs / 1000}s exposure</p></div>
      <div class="row">${modeBanner()}<button class="btn secondary" id="refresh">Refresh</button><button class="btn secondary" id="logout">Log out</button></div></div>
      ${localWarning()}<p class="small muted">Updated ${new Date().toLocaleTimeString()}. Participant link: <code>${esc(location.origin)}/</code> — do not share this dashboard's address with participants.</p></div>`;
  if (!cfg) {
    app.innerHTML = head + `<div class="card"><h2>1. Generate the allocation sequence</h2>
      <p>Before recruitment, generate the randomised allocation: ${STUDY.totalParticipants / 2} × A (original advertisement) and ${STUDY.totalParticipants / 2} × B (The Forbidden Sip), shuffled with a cryptographic random number generator. Participants are given positions in order, so assignments are exactly balanced.</p>
      <p class="small muted">Tip: do a test run first, then use “Reset study” at the bottom of this page and generate a fresh sequence before real recruitment.</p>
      <button class="btn" id="init">Generate allocation sequence</button> <span id="msg" class="error"></span></div>`;
    bindCommon();
    document.getElementById("init").onclick = async (e) => {
      e.target.disabled = true;
      try { await client.init(); load(); } catch (err) { document.getElementById("msg").textContent = err.message; e.target.disabled = false; }
    };
    return;
  }
  app.innerHTML = head + statusSection() + primarySection() + ratingsSection() + recallSection() + q11Section() + qualSection() + rawSection() + exportSection() + dangerSection();
  bindCommon(); bindStatus(); bindRecall(); bindExport(); bindDanger();
}

function bindCommon() {
  document.getElementById("refresh").onclick = load;
  document.getElementById("logout").onclick = () => { sessionStorage.removeItem("abstudy_rkey"); location.reload(); };
}

function statusSection() {
  const sl = state.slots;
  const c = (g, st) => sl.filter((s) => s.treatment === g && s.status === st).length;
  const open = sl.filter((s) => s.status === "open").length;
  const tiles = GROUPS.map((g) => `
    <div class="tile"><div class="l"><span class="sw" style="background:${COLOR[g]}"></span>${SHORT[g]} · completed</div><div class="v">${c(g, "completed")} / ${state.config.total / 2}</div><div class="l">${c(g, "assigned")} in progress</div></div>`).join("");
  const rows = sl.map((s) => {
    const label = { open: s.history.length ? "Open (reissued)" : "Open", assigned: s.exposureStartedAt ? "In progress · ad shown" : "In progress · ad not yet shown", completed: "Completed" }[s.status];
    return `<tr><td class="n">${s.index + 1}</td><td class="code">${esc(s.code || "")}</td><td>${s.treatment ? SHORT[s.treatment] : '<span class="muted">concealed</span>'}</td><td>${label}</td>
      <td>${s.assignedAt ? new Date(s.assignedAt).toLocaleString() : ""}</td><td>${s.completedAt ? new Date(s.completedAt).toLocaleString() : ""}</td>
      <td>${s.history.length ? s.history.map((h) => `<span class="code small muted">${esc(h.code)}</span>`).join(" ") : ""}</td>
      <td>${s.status === "assigned" ? `<button class="btn secondary small" data-reissue="${s.index}" style="padding:4px 10px">Void &amp; reissue</button>` : ""}</td></tr>`;
  }).join("");
  return `<div class="card"><h2>Recruitment status</h2>
    <div class="tiles">${tiles}<div class="tile"><div class="l">Places not yet assigned</div><div class="v">${open}</div><div class="l">of ${state.config.total}</div></div></div>
    <p class="small muted" style="margin-top:12px">Sequence generated ${new Date(state.config.createdAt).toLocaleString()} · ${esc(state.config.method)}. Treatments of unassigned positions are concealed until all positions are completed, to protect allocation concealment.</p>
    <details><summary>Allocation positions (${state.config.total})</summary>
      <p class="small muted">If a participant abandons the study, “Void &amp; reissue” cancels their code (any late submission is rejected) and returns that position — with the same treatment — to the front of the queue, so completed groups stay balanced. Use it only once you are sure the person has stopped.</p>
      <div class="scroll"><table><thead><tr><th class="n">#</th><th>Code</th><th>Treatment</th><th>Status</th><th>Assigned</th><th>Completed</th><th>Voided codes</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    </details></div>`;
}
function bindStatus() {
  app.querySelectorAll("[data-reissue]").forEach((b) => b.onclick = async () => {
    const i = Number(b.dataset.reissue);
    if (!confirm(`Void participant ${state.slots[i].code} at position ${i + 1} and reissue this position to the next participant?`)) return;
    try { await client.reissue(i); load(); } catch (e) { alert(e.message); }
  });
}

function primarySection() {
  const s = ratingStats(state).find((x) => x.item.role === "primary");
  const t = (g) => `<div class="tile"><div class="l"><span class="sw" style="background:${COLOR[g]}"></span>${SHORT[g]}</div><div class="v">${f2(s.by[g].mean)}</div>
    <div class="l">SD ${f2(s.by[g].sd)} · median ${s.by[g].median ?? "–"} · n = ${s.by[g].n}${s.by[g].declined ? ` · ${s.by[g].declined} declined` : ""}</div></div>`;
  return `<div class="card"><h2>Primary outcome: purchase intention <span class="tag">Primary</span></h2>
    <p class="small muted">Q4 · “${esc(s.item.text)}” · 1 = ${esc(s.item.low)}, 7 = ${esc(s.item.high)}</p>
    <div class="hero">${t("A")}${t("B")}<div class="tile"><div class="l">Raw mean difference (B − A)</div><div class="v">${signed(s.diff)}</div><div class="l">scale points · descriptive only</div></div></div></div>`;
}

function ratingsSection() {
  const stats = ratingStats(state);
  const rows = stats.map((s) => `<tr class="${s.item.role === "primary" ? "primary" : ""}"><td>Q${s.item.num}</td><td>${esc(s.item.short)}${s.item.role === "primary" ? " (primary)" : ""}</td>
    ${GROUPS.map((g) => `<td class="n">${s.by[g].n}</td><td class="n">${f2(s.by[g].mean)}</td><td class="n">${s.by[g].median ?? "–"}</td><td class="n">${f2(s.by[g].sd)}</td>`).join("")}
    <td class="n">${signed(s.diff)}</td><td class="n small">${GROUPS.map((g) => `${s.by[g].declined}${s.item.notFamiliar ? "/" + s.by[g].notFamiliar : ""}`).join(" · ")}</td></tr>`).join("");
  const cats = stats.map((s) => s.item.short);
  const values = Object.fromEntries(GROUPS.map((g) => [g, stats.map((s) => s.by[g].mean)]));
  const tips = Object.fromEntries(GROUPS.map((g) => [g, stats.map((s) => `${SHORT[g]} · ${s.item.short}: mean ${f2(s.by[g].mean)}, SD ${f2(s.by[g].sd)}, n = ${s.by[g].n}`)]));
  return `<div class="card"><h2>All rating questions by treatment</h2>
    <p class="small muted">Completed responses only. n = valid numeric responses; “Prefer not to answer” and Q6 “Not familiar enough to assess” are excluded from the statistics and counted separately — never scored as zero. SD is the sample SD (n − 1). Q4 is the primary outcome; all others are secondary/exploratory.</p>
    <div class="viz-root">${legend()}${groupedBars({ categories: cats, values, tips, min: 1, max: 7, ticks: [1, 2, 3, 4, 5, 6, 7], fmt: (t) => t, primaryIndex: stats.findIndex((s) => s.item.role === "primary") })}
    <p class="small muted">Mean rating (1–7 scale; bars start at the scale minimum of 1). Hover a bar for SD and n.</p></div>
    <div class="scroll" style="max-height:none"><table><thead><tr><th>Q</th><th>Measure</th>${GROUPS.map((g) => `<th class="n">${g} n</th><th class="n">${g} mean</th><th class="n">${g} median</th><th class="n">${g} SD</th>`).join("")}<th class="n">Diff (B−A)</th><th class="n">Declined${""} A · B<br><span class="muted">(Q6: declined/not familiar)</span></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function codeSelect(code, kind, value, rule) {
  const opts = kind === "brand" ? ["correct", "incorrect", "no_response"] : ["correct", "partial", "incorrect", "no_response"];
  return `<select data-code="${esc(code)}" data-kind="${kind}"><option value="">Use rule (${rule.replace("_", " ")})</option>${opts.map((o) => `<option value="${o}" ${value === o ? "selected" : ""}>${o.replace("_", " ")}</option>`).join("")}</select>`;
}
function recallSection() {
  const resp = completed(state).sort((a, b) => a.treatment.localeCompare(b.treatment) || a.slot - b.slot);
  const rows = resp.map((r) => {
    const c = finalCodes(r, state.codings);
    return `<tr><td class="code">${esc(r.code)}</td><td>${r.treatment}</td>
      <td>${esc(r.answers.q1_brand_recall) || '<span class="muted">(blank)</span>'}</td><td>${codeSelect(r.code, "brand", c.brandResearcher, c.brandRule)}</td>
      <td>${esc(r.answers.q2_product_recall) || '<span class="muted">(blank)</span>'}</td><td>${codeSelect(r.code, "product", c.productResearcher, c.productRule)}</td></tr>`;
  }).join("");
  const rc = recallStats(state);
  const sumRow = (k, label) => GROUPS.map((g) => {
    const x = rc[k][g];
    return `<tr><td>${label}</td><td>${SHORT[g]}</td><td class="n">${x.n}</td><td class="n">${x.counts.correct} (${pct(x.n ? x.counts.correct / x.n : null)})</td><td class="n">${k === "product" ? x.counts.partial : "–"}</td><td class="n">${x.counts.incorrect}</td><td class="n">${x.counts.no_response}</td><td class="n">${x.reviewed} / ${x.n}</td></tr>`;
  }).join("");
  const cats = ["Brand recall", "Product recall"];
  const values = Object.fromEntries(GROUPS.map((g) => [g, ["brand", "product"].map((k) => (rc[k][g].n ? rc[k][g].counts.correct / rc[k][g].n : null))]));
  const tips = Object.fromEntries(GROUPS.map((g) => [g, ["brand", "product"].map((k) => `${SHORT[g]} · ${k} recall correct: ${rc[k][g].counts.correct} of ${rc[k][g].n}`)]));
  return `<div class="card"><h2>Brand and product recall (Q1–Q2)</h2>
    <p class="small"><strong>Coding rules (applied automatically as suggestions):</strong><br>Brand — ${esc(RECALL_RULES.brand)}<br>Product — ${esc(RECALL_RULES.product)}</p>
    <p class="small muted">Review every answer and confirm or override the code. The final code is your code where set, otherwise the rule's suggestion; both are exported so the coding is transparent.</p>
    <div class="viz-root" style="max-width:520px">${legend()}${groupedBars({ categories: cats, values, tips, min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], fmt: (t) => Math.round(t * 100) + "%", height: 280, width: 520 })}
      <p class="small muted">Share coded fully correct.</p></div>
    <table><thead><tr><th>Measure</th><th>Group</th><th class="n">n</th><th class="n">Correct</th><th class="n">Partial</th><th class="n">Incorrect</th><th class="n">No response</th><th class="n">Researcher-reviewed</th></tr></thead><tbody>${sumRow("brand", "Brand")}${sumRow("product", "Product")}</tbody></table>
    <details style="margin-top:12px"><summary>Review and code answers (${resp.length})</summary>
    <div class="scroll"><table><thead><tr><th>Code</th><th>Grp</th><th>Q1 brand answer</th><th>Brand code</th><th>Q2 product answer</th><th>Product code</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="muted">No completed responses yet.</td></tr>'}</tbody></table></div></details></div>`;
}
function bindRecall() {
  app.querySelectorAll("select[data-code]").forEach((sel) => sel.onchange = async () => {
    sel.disabled = true;
    try { await client.coding({ code: sel.dataset.code, [sel.dataset.kind]: sel.value || null }); await load(); }
    catch (e) { alert(e.message); sel.disabled = false; }
  });
}

function q11Section() {
  const q = q11Stats(state);
  return `<div class="card"><h2>Q11 · Tried the product before</h2><table><thead><tr><th>Group</th><th class="n">n</th>${Q11_OPTIONS.map(([, l]) => `<th class="n">${l}</th>`).join("")}</tr></thead>
    <tbody>${GROUPS.map((g) => `<tr><td>${SHORT[g]}</td><td class="n">${q[g].n}</td>${Q11_OPTIONS.map(([k]) => `<td class="n">${q[g].counts[k]}</td>`).join("")}</tr>`).join("")}</tbody></table>
    <p class="small muted">Prior product experience may affect ratings; consider it when interpreting the results.</p></div>`;
}

function qualSection() {
  const resp = completed(state);
  const block = (g) => {
    const rs = resp.filter((r) => r.treatment === g);
    const withText = rs.filter((r) => r.answers.q12_stood_out);
    const wf = wordFrequencies(withText.map((r) => r.answers.q12_stood_out));
    return `<h3 style="margin:14px 0 6px"><span class="sw" style="background:${COLOR[g]}"></span>${SHORT[g]} — ${withText.length} written answers, ${rs.length - withText.length} left blank</h3>
      <p class="small muted">Most frequent words (number of answers containing each word; common words removed): ${wf.length ? wf.map(([w, n]) => `${esc(w)} (${n})`).join(", ") : "–"}</p>
      <div class="qual">${withText.map((r) => `<div class="item">${esc(r.answers.q12_stood_out)} <span class="code small muted">${esc(r.code)}</span></div>`).join("") || '<p class="muted small">None yet.</p>'}</div>`;
  };
  return `<div class="card"><h2>Q12 · What stood out most (verbatim)</h2>
    <p class="small muted">All responses are shown verbatim. Word counts are mechanical tallies, not themes — any thematic coding should be done by the researchers from the full text.</p>${block("A")}${block("B")}</div>`;
}

function rawSection() {
  const rows = rawRows(state);
  const cols = RAW_COLUMNS;
  return `<div class="card"><h2>Raw individual responses</h2><p class="small muted">${rows.length} records (completed, in-progress and voided). Same columns as the raw CSV export.</p>
    <div class="scroll"><table class="raw"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td title="${esc(r[c] ?? "")}">${esc(r[c] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>`;
}

function exportSection() {
  return `<div class="card"><h2>Export</h2><div class="row">
    <button class="btn" id="exRaw">Download raw dataset (CSV)</button><button class="btn" id="exSum">Download summary statistics (CSV)</button>
    <button class="btn secondary" id="exJson">Download full backup (JSON)</button></div>
    <p class="small muted" style="margin-top:10px">Raw CSV: one row per participant code, with treatment, status, exposure timing, every answer, and each rating's status (answered / declined / not_familiar / missing). Ratings that were declined are blank in the value column, never zero.</p></div>`;
}
function download(name, text, type = "text/csv;charset=utf-8") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
function bindExport() {
  document.getElementById("exRaw").onclick = () => download(`paperboat_ab_raw_${stamp()}.csv`, toCSV(RAW_COLUMNS, rawRows(state)));
  document.getElementById("exSum").onclick = () => download(`paperboat_ab_summary_${stamp()}.csv`, toCSV(SUMMARY_COLUMNS, summaryRows(state)));
  document.getElementById("exJson").onclick = () => download(`paperboat_ab_backup_${stamp()}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), mode, treatments: TREATMENTS, ...state }, null, 2), "application/json");
}

function dangerSection() {
  return `<div class="card"><h2>Reset study</h2><p class="small">Deletes the allocation sequence and <strong>all</strong> responses${mode === "shared" ? " from the server" : " from this device"}. Use after a test run, before real recruitment. Export first. Type <code>DELETE ALL DATA</code> to confirm.</p>
    <div class="row"><input type="text" class="plain" id="rc" placeholder="DELETE ALL DATA"><button class="btn danger" id="reset">Reset study</button></div></div>`;
}
function bindDanger() {
  document.getElementById("reset").onclick = async () => {
    try { await client.reset(document.getElementById("rc").value.trim()); load(); } catch (e) { alert(e.message); }
  };
}

boot();
