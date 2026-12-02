import { RATING_ITEMS, Q11_OPTIONS } from "./core.mjs";
import { detectMode, makeClient } from "./client.mjs";

// ---- Editable study text (kept brand-neutral until after the recall questions) ----
const TEXT = {
  title: "Advertising Response Study",
  researchers: "We are MBA students conducting an independent academic research project on how people respond to advertising. We are not representatives of, or affiliated with, the company whose product appears in this study.",
  contact: "", // optional, e.g. "Questions? Contact the research team at …"
};

const PKEY = "abstudy_participant_v1";
const app = document.getElementById("app");
let client = null;
let st = loadState();
let justFinished = false;

function loadState() { try { return JSON.parse(localStorage.getItem(PKEY)) || null; } catch { return null; } }
function save() { localStorage.setItem(PKEY, JSON.stringify(st)); }
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ACTIVE = ["ready", "exposure", "recall", "ratings", "final"];

// Keep the browser Back button inside the current step; the advertisement is never re-rendered.
history.pushState({ s: 1 }, "", location.href);
addEventListener("popstate", () => history.pushState({ s: 1 }, "", location.href));
addEventListener("beforeunload", (e) => { if (st && ACTIVE.includes(st.stage)) { e.preventDefault(); e.returnValue = ""; } });

function screen(html) { app.innerHTML = html; window.scrollTo(0, 0); }

function researcherLink() {
  return `<p style="margin-top:28px"><button class="linklike" id="rsr">Researcher: prepare this device for the next participant</button></p>`;
}
function bindResearcherLink() {
  const b = document.getElementById("rsr");
  if (!b) return;
  b.onclick = async () => {
    const k = prompt("Researcher key / passcode:");
    if (!k) return;
    try {
      if (await client.verifyKey(k)) { localStorage.removeItem(PKEY); location.reload(); }
      else alert("Incorrect key.");
    } catch (e) { alert(e.message); }
  };
}

function errorScreen(title, msg, retry = true) {
  screen(`<div class="card"><h1>${esc(title)}</h1><p>${esc(msg)}</p>${retry ? '<button class="btn" id="retry">Try again</button>' : ""}${researcherLink()}</div>`);
  if (retry) document.getElementById("retry").onclick = () => location.reload();
  bindResearcherLink();
}

async function boot() {
  const mode = await detectMode();
  if (st && st.mode === "shared" && mode !== "shared" && st.stage !== "done") {
    return errorScreen("Connection problem", "We can't reach the study server right now. Your progress is saved on this device — please check your connection and try again.");
  }
  client = makeClient(st && st.mode ? st.mode : mode);
  route();
}

async function route() {
  if (!st) return renderConsent();
  switch (st.stage) {
    case "ready": return renderReady();
    case "exposure":                     // page was reloaded/closed during exposure: never show the ad again
      st.exposure = { ...st.exposure, interrupted: true, measuredMs: null };
      st.stage = "recall"; st.timing.recallStart = Date.now(); save();
      return renderRecall();
    case "recall": return renderRecall();
    case "ratings": return renderRatings();
    case "final": return renderFinal();
    case "done": return renderDone();
    default: localStorage.removeItem(PKEY); st = null; return renderConsent();
  }
}

// ---------------- consent ----------------
async function renderConsent() {
  let h;
  try { h = await client.health(); } catch (e) { return errorScreen("Connection problem", e.message); }
  if (!h.studyOpen) {
    return client.mode === "local"
      ? errorScreen("Study not available on this device", "This study is not accepting responses on this device. Please speak to the researcher.", false)
      : errorScreen("Study not open yet", "This study is not accepting responses yet. Please check back later.", true);
  }
  screen(`
  <div class="card">
    <h1>${esc(TEXT.title)}</h1>
    <p class="muted">Participant information and consent</p>
    <p>${esc(TEXT.researchers)}</p>
    <h2>What you will do</h2>
    <ul class="plain">
      <li>View one advertisement for 20 seconds. It will disappear automatically and cannot be viewed again.</li>
      <li>Answer 12 short questions about it. This takes about 3–5 minutes.</li>
    </ul>
    <h2>Your participation</h2>
    <ul class="plain">
      <li>Participation is voluntary. You can stop at any time before submitting; your answers are only saved when you press <strong>Submit</strong>.</li>
      <li>Participation is anonymous. We do not collect your name, email address, phone number, student ID or any other identifying information. You will receive a random participant code instead.</li>
      <li>Responses are used only for academic analysis and reported in aggregate.</li>
      <li>Please complete the study in one sitting on this device, and please don't discuss it with others who may take part.</li>
    </ul>
    ${TEXT.contact ? `<p class="small muted">${esc(TEXT.contact)}</p>` : ""}
    <label class="check"><input type="checkbox" id="c1"><span>I am 18 years of age or older.</span></label>
    <label class="check"><input type="checkbox" id="c2"><span>I have read the information above and agree to take part.</span></label>
    <p id="msg" class="error"></p>
    <button class="btn" id="begin" disabled>Begin</button>
  </div>`);
  const c1 = document.getElementById("c1"), c2 = document.getElementById("c2"), b = document.getElementById("begin");
  const upd = () => { b.disabled = !(c1.checked && c2.checked); };
  c1.onchange = upd; c2.onchange = upd;
  b.onclick = async () => {
    b.disabled = true; b.textContent = "Starting…";
    try {
      const a = await client.assign();
      st = { mode: client.mode, code: a.code, token: a.token, stimulus: a.stimulus, exposureMs: a.exposureMs,
        stage: "ready", answers: {}, exposure: {}, timing: {}, consentedAt: new Date().toISOString() };
      save();
      renderReady();
    } catch (e) {
      if (e.code === "full") return errorScreen("Study full", "Thank you for your interest — all participant places have now been filled.", false);
      if (e.code === "not_open") return errorScreen("Study not open yet", e.message);
      document.getElementById("msg").textContent = e.message;
      b.disabled = false; b.textContent = "Begin";
    }
  };
}

// ---------------- exposure ----------------
function renderReady() {
  screen(`
  <div class="card">
    <div class="stepper">Step 1 of 4</div>
    <h1>Advertisement</h1>
    <p>On the next screen, an advertisement will be shown for <strong>20 seconds</strong>. Please look at it as you normally would.</p>
    <p>It will disappear automatically, and you will not be able to view it again. You will then answer questions about it.</p>
    <p id="msg" class="error"></p>
    <button class="btn" id="show" disabled>Preparing…</button>
  </div>`);
  const b = document.getElementById("show");
  const img = new Image();
  img.alt = "Advertisement";
  img.draggable = false;
  img.decoding = "sync";
  img.src = st.stimulus;
  img.decode().then(() => {
    b.disabled = false; b.textContent = "Show advertisement";
    b.onclick = () => runExposure(img);
  }).catch(() => {
    document.getElementById("msg").textContent = "The advertisement could not be loaded. Please check your connection.";
    b.textContent = "Retry"; b.disabled = false; b.onclick = () => renderReady();
  });
}

async function runExposure(img) {
  st.stage = "exposure"; st.exposure = { startedClientAt: new Date().toISOString() }; save();
  app.innerHTML = "";
  const ov = document.createElement("div");
  ov.className = "exposure";
  ov.innerHTML = `<div class="ad-frame" id="adframe"></div><div class="exp-bar"><div id="bar"></div></div>`;
  ov.addEventListener("contextmenu", (e) => e.preventDefault());
  document.body.appendChild(ov);
  document.getElementById("adframe").appendChild(img);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));   // image is painted

  const t0 = performance.now();
  st.exposure.startedClientAt = new Date().toISOString(); save();
  client.event({ code: st.code, token: st.token, type: "exposure_start" }).catch(() => {});
  const bar = document.getElementById("bar");
  bar.style.transition = `width ${st.exposureMs}ms linear`;
  requestAnimationFrame(() => { bar.style.width = "100%"; });

  let hiddenMs = 0, hiddenAt = document.hidden ? t0 : null;
  const onVis = () => {
    if (document.hidden) hiddenAt = performance.now();
    else if (hiddenAt != null) { hiddenMs += performance.now() - hiddenAt; hiddenAt = null; }
  };
  document.addEventListener("visibilitychange", onVis);

  await new Promise((r) => setTimeout(r, st.exposureMs));
  const t1 = performance.now();
  ov.remove();
  img.removeAttribute("src");
  document.removeEventListener("visibilitychange", onVis);
  if (hiddenAt != null) hiddenMs += t1 - hiddenAt;

  st.exposure = { ...st.exposure, endedClientAt: new Date().toISOString(), measuredMs: Math.round(t1 - t0), tabHiddenMs: Math.round(hiddenMs), interrupted: false };
  st.stage = "recall"; st.timing.recallStart = Date.now(); save();
  renderRecall();
}

// ---------------- questions ----------------
function renderRecall() {
  const a = st.answers;
  screen(`
  <div class="card">
    <div class="stepper">Step 2 of 4 · Questions 1–2 of 12</div>
    <p class="muted">Please answer from memory. If you are not sure, give your best guess, or leave the box blank if you don't know.</p>
    <div class="q"><label class="qlabel" for="q1"><span class="num">1.</span> Which brand was being advertised?</label>
      <input type="text" id="q1" maxlength="300" autocomplete="off" spellcheck="false" value="${esc(a.q1_brand_recall)}"></div>
    <div class="q"><label class="qlabel" for="q2"><span class="num">2.</span> Which product was being advertised?</label>
      <input type="text" id="q2" maxlength="300" autocomplete="off" spellcheck="false" value="${esc(a.q2_product_recall)}"></div>
    <p class="small muted">You won't be able to return to these two questions after continuing.</p>
    <button class="btn" id="next">Continue</button>
  </div>`);
  const q1 = document.getElementById("q1"), q2 = document.getElementById("q2");
  q1.oninput = () => { a.q1_brand_recall = q1.value; save(); };
  q2.oninput = () => { a.q2_product_recall = q2.value; save(); };
  document.getElementById("next").onclick = () => {
    a.q1_brand_recall = q1.value; a.q2_product_recall = q2.value;
    st.timing.recallPageMs = Date.now() - (st.timing.recallStart || Date.now());
    st.stage = "ratings"; st.timing.ratingsStart = Date.now(); save();
    renderRatings();
  };
}

function scaleHTML(it, val) {
  const opts = [1, 2, 3, 4, 5, 6, 7].map((n) =>
    `<label><input type="radio" name="${it.id}" value="${n}" ${val === n ? "checked" : ""}>${n}</label>`).join("");
  const extras = [];
  if (it.notFamiliar) extras.push(`<label><input type="radio" name="${it.id}" value="not_familiar" ${val === "not_familiar" ? "checked" : ""}>Not familiar enough to assess</label>`);
  extras.push(`<label><input type="radio" name="${it.id}" value="declined" ${val === "declined" ? "checked" : ""}>Prefer not to answer</label>`);
  return `<fieldset class="q" id="f_${it.id}"><legend><span class="num">${it.num}.</span> ${esc(it.text)}</legend>
    <div class="scale" role="radiogroup">${opts}</div>
    <div class="anchors"><span>1 = ${esc(it.low)}</span><span>7 = ${esc(it.high)}</span></div>
    <div class="extra">${extras.join("")}</div></fieldset>`;
}
const parseVal = (v) => (/^[1-7]$/.test(v) ? Number(v) : v);

function renderRatings() {
  const a = st.answers;
  screen(`
  <div class="card">
    <div class="stepper">Step 3 of 4 · Questions 3–10 of 12</div>
    <p class="muted">Choose the number that best reflects your view. Please answer every question; you may choose “Prefer not to answer”.</p>
    ${RATING_ITEMS.map((it) => scaleHTML(it, a[it.id])).join("")}
    <p id="msg" class="error"></p>
    <button class="btn" id="next">Continue</button>
  </div>`);
  app.querySelectorAll("input[type=radio]").forEach((r) => r.addEventListener("change", () => {
    a[r.name] = parseVal(r.value); save();
    document.getElementById("f_" + r.name).classList.remove("missing");
    const left = RATING_ITEMS.filter((it) => a[it.id] === undefined && document.getElementById("f_" + it.id).classList.contains("missing"));
    document.getElementById("msg").textContent = left.length ? `Please answer question${left.length > 1 ? "s" : ""} ${left.map((m) => m.num).join(", ")}.` : "";
  }));
  document.getElementById("next").onclick = () => {
    const missing = RATING_ITEMS.filter((it) => a[it.id] === undefined);
    missing.forEach((it) => document.getElementById("f_" + it.id).classList.add("missing"));
    if (missing.length) {
      document.getElementById("msg").textContent = `Please answer question${missing.length > 1 ? "s" : ""} ${missing.map((m) => m.num).join(", ")}.`;
      document.getElementById("f_" + missing[0].id).scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    st.timing.ratingsPageMs = Date.now() - (st.timing.ratingsStart || Date.now());
    st.stage = "final"; st.timing.finalStart = Date.now(); save();
    renderFinal();
  };
}

function renderFinal() {
  const a = st.answers;
  screen(`
  <div class="card">
    <div class="stepper">Step 4 of 4 · Questions 11–12 of 12</div>
    <fieldset class="q" id="f_q11"><legend><span class="num">11.</span> Had you tried Paper Boat Zero Sparkling Coffee before participating in this experiment?</legend>
      <div class="choices">${Q11_OPTIONS.map(([k, l]) => `<label><input type="radio" name="q11" value="${k}" ${a.q11_tried_before === k ? "checked" : ""}>${esc(l)}</label>`).join("")}</div>
    </fieldset>
    <div class="q"><label class="qlabel" for="q12"><span class="num">12.</span> What stood out most to you about the advertisement?</label>
      <textarea id="q12" maxlength="2000">${esc(a.q12_stood_out)}</textarea>
      <p class="small muted">Optional.</p></div>
    <p id="msg" class="error"></p>
    <button class="btn" id="submit">Submit</button>
  </div>`);
  app.querySelectorAll("input[name=q11]").forEach((r) => r.addEventListener("change", () => { a.q11_tried_before = r.value; save(); document.getElementById("f_q11").classList.remove("missing"); }));
  const q12 = document.getElementById("q12");
  q12.oninput = () => { a.q12_stood_out = q12.value; save(); };
  const btn = document.getElementById("submit");
  btn.onclick = async () => {
    a.q12_stood_out = q12.value;
    const msg = document.getElementById("msg");
    if (!a.q11_tried_before) { document.getElementById("f_q11").classList.add("missing"); msg.textContent = "Please answer question 11."; return; }
    btn.disabled = true; btn.textContent = "Submitting…"; msg.textContent = "";
    st.timing.finalPageMs = Date.now() - (st.timing.finalStart || Date.now()); save();
    try {
      await client.submit({ code: st.code, token: st.token, answers: a, exposure: st.exposure,
        timing: { recallPageMs: st.timing.recallPageMs, ratingsPageMs: st.timing.ratingsPageMs, finalPageMs: st.timing.finalPageMs } });
      finish();
    } catch (e) {
      if (e.code === "duplicate") return finish();
      if (e.code === "session_void" || e.code === "unknown_session") {
        st.stage = "done"; st.voided = true; save();
        return errorScreen("Session closed", "This session was closed by the researcher, so this response could not be recorded. Please speak to the researcher.", false);
      }
      msg.textContent = e.message + " Your answers are saved on this device.";
      btn.disabled = false; btn.textContent = "Try submitting again";
    }
  };
}

function finish() {
  st.stage = "done"; st.completedAt = new Date().toISOString();
  st.answers = {}; delete st.token; save();          // keep only the code on this device
  justFinished = true;
  renderDone();
}

function renderDone() {
  if (st.voided) return errorScreen("Session closed", "This session was closed by the researcher. Please speak to the researcher.", false);
  screen(`
  <div class="card">
    <h1>${justFinished ? "Thank you — your response has been recorded" : "You have already taken part"}</h1>
    <p>${justFinished ? "Thank you for taking part in this study." : "Our records show this device has already completed the study, so it can't be taken again."}</p>
    <p>Your anonymous participant code: <span class="code">${esc(st.code)}</span><br>
      <span class="small muted">If you later wish to withdraw your response, give this code to the researchers.</span></p>
    <h2>About this study</h2>
    <p>The researchers are MBA students conducting an independent academic project. They are not representatives of Paper Boat or its parent company.</p>
    <p>To keep the results valid, please don't discuss the advertisement or the questions with anyone who may take part.</p>
    ${researcherLink()}
  </div>`);
  bindResearcherLink();
}

boot();
