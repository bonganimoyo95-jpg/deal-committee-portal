// Investment committee portal. Plain ES module, no build step.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { computeMetrics } from "./finance.js";

const cfg = window.PORTAL_CONFIG || {};
const app = document.getElementById("app");
const nav = document.getElementById("nav");
const navAdmin = document.getElementById("navAdmin");
const signOutBtn = document.getElementById("signOut");

const DEFAULT_THRESHOLDS = { rate: 9, term: 10, ltv: 80, dscrMin: 1.5, pursue: 70, pass: 50, spread: 30 };
const STAGES = ["reviewing", "shortlisted", "LOI", "diligence", "passed", "closed"];
const CAPITAL = ["Under $25K", "$25K to $50K", "$50K to $100K", "Over $100K", "Prefer not to say"];
const GUARANTEE = ["None", "Limited", "Open to discussion"];
const INDUSTRIES = [
  "Recreational sports leagues", "Sports facilities and participation venues", "Sports technology",
  "Sports media and entertainment", "Software and SaaS", "Consumer packaged goods",
  "Membership businesses and live events", "Health and wellness", "Beauty and personal care",
  "Alcohol and beverages", "Personal development and education"
];
const FACTORS = [
  { k: "fin", label: "Financial quality", hint: "Records are complete and reconcile; add-backs are supportable" },
  { k: "mult", label: "Price vs earnings", hint: "The asking multiple is reasonable for the risk" },
  { k: "cash", label: "Cash flow and debt coverage", hint: "Coverage clears the minimum after replacement management" },
  { k: "trend", label: "Revenue trend", hint: "Stable or growing over the last three years" },
  { k: "conc", label: "Customer concentration", hint: "No single customer is a large share of revenue" },
  { k: "owner", label: "Owner dependence", hint: "The business runs without the owner's daily work" },
  { k: "sector", label: "Industry fit", hint: "Matches target sectors, or has a clear reason to consider it" },
  { k: "comp", label: "Competition and market", hint: "A defensible position and room to grow" },
  { k: "ops", label: "Operational complexity", hint: "Staffing and processes fit the partners' time" },
  { k: "lease", label: "Lease and key-staff risk", hint: "Lease terms and key people stay secure after closing" },
  { k: "handover", label: "Transition support", hint: "The seller will support handover and has a plan" },
  { k: "fit", label: "Partner fit", hint: "Matches the scorer's skills, hours and capital" }
];
const DEAL_FIELDS = [
  { k: "name", label: "Company name" },
  { k: "ref", label: "Listing reference" },
  { k: "location", label: "Location" },
  { k: "industry", label: "Industry" },
  { k: "years_operating", label: "Years operating", type: "number" },
  { k: "asking_price", label: "Asking price ($)", type: "number" },
  { k: "revenue", label: "Revenue, last year ($)", type: "number" },
  { k: "sde", label: "SDE ($)", type: "number" },
  { k: "ebitda", label: "Normalized EBITDA ($)", type: "number" },
  { k: "add_backs", label: "Add-backs inside SDE ($)", type: "number" },
  { k: "existing_debt", label: "Existing debt ($)", type: "number" },
  { k: "staff", label: "Staff (count)", type: "number" },
  { k: "customers", label: "Customers (count)", type: "number" },
  { k: "owner_hours", label: "Owner hours per week", type: "number" },
  { k: "seller_financing", label: "Seller financing" },
  { k: "reason_for_sale", label: "Reason for sale" },
  { k: "included_assets", label: "Included in the sale", wide: true },
  { k: "lease_notes", label: "Lease and key-staff notes", wide: true },
  { k: "contact_name", label: "Seller contact name (restricted)" },
  { k: "contact_email", label: "Seller contact email (restricted)", type: "email" },
  { k: "contact_phone", label: "Seller contact phone (restricted)" }
];
const CONTACT_KEYS = ["contact_name", "contact_email", "contact_phone"];

let supabase = null;
let session = null;
let member = null;
let thresholds = { ...DEFAULT_THRESHOLDS };
let queue = Promise.resolve();

/* ---------- Helpers ---------- */

const $ = (s, r = document) => r.querySelector(s);

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (v === true) { node.setAttribute(k, ""); continue; }
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

const isNum = v => v !== null && v !== undefined && v !== "" && !Number.isNaN(Number(v));
const money = v => (isNum(v) ? "$" + Math.round(Number(v)).toLocaleString("en-CA") : "—");
const fixed = (v, d = 2) => (isNum(v) ? Number(v).toFixed(d) : "—");
const fmtDate = v => (v ? new Date(v).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" }) : "");
const safeUrl = u => (typeof u === "string" && u.startsWith("https://") ? u : "#");

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("on"), 4000);
}
const fail = e => toast((e && e.message) || "Something went wrong. Try again.");
const view = (...nodes) => { document.getElementById("app").replaceChildren(...nodes); };
const page = (title, ...kids) => el("section", { class: "page" }, el("h1", { text: title }), ...kids);
const card = (title, ...kids) => el("div", { class: "card" }, title ? el("h2", { text: title }) : null, ...kids);

function viewMessage(title, body) {
  view(page(title, el("div", { class: "card" }, el("p", { text: body }))));
}

/* ---------- Money and scoring ---------- */

// Calculations live in assets/finance.js (M6). Invalid terms fall back to empty figures.
function metrics(d) {
  const r = computeMetrics({ price: d.asking_price, sde: d.sde }, thresholds);
  if (!r.ok) return { multiple: null, loan: null, equity: null, annualDebt: null, dscr: null, meetsDscr: null };
  return r;
}

function scoreTotal(factors) {
  let sw = 0, ss = 0;
  for (const f of FACTORS) {
    const x = factors && factors[f.k];
    if (x && x.s) { const w = Number(x.w) || 0; ss += w * x.s; sw += w; }
  }
  return sw > 0 ? Math.round(ss / sw * 20) : null;
}

function recommend(avg, flagged) {
  if (avg == null) return { label: "No scores yet", cls: "" };
  if (flagged) return { label: "Pass: dealbreaker flagged", cls: "bad" };
  if (avg >= thresholds.pursue) return { label: "Pursue", cls: "good" };
  if (avg <= thresholds.pass) return { label: "Pass", cls: "bad" };
  return { label: "Discuss", cls: "warn" };
}

async function loadThresholds() {
  const { data } = await supabase.from("settings").select("value").eq("key", "thresholds").maybeSingle();
  thresholds = { ...DEFAULT_THRESHOLDS, ...((data && data.value) || {}) };
}

/* ---------- Routing and auth ---------- */

function queueRoute() {
  queue = queue.then(route).catch(fail);
}

// When a sign-in is refused (for example, an uninvited Google account), Supabase returns
// to this page with an error description. Show it once, then clean the address bar.
function reportAuthError() {
  const params = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const desc = params.get("error_description") || hash.get("error_description");
  if (!desc) return;
  const text = desc.replace(/\+/g, " ");
  const invited = /not been invited/i.test(text);
  toast(invited
    ? "This account isn't on the invite list. Ask a committee admin to invite it."
    : "Sign-in was not completed. Try again.");
  history.replaceState(null, "", location.pathname);
}

function boot() {
  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("YOUR-PROJECT")) {
    view(card("Setup needed", el("p", { text: "Add your Supabase URL and anon key in assets/config.js. The README has the steps." })));
    return;
  }
  supabase = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  supabase.auth.onAuthStateChange((_event, s) => {
    session = s;
    queueRoute();
  });
  window.addEventListener("hashchange", queueRoute);
  signOutBtn.addEventListener("click", () => supabase.auth.signOut());
  reportAuthError();
  (async () => {
    const { data } = await supabase.auth.getSession();
    session = data.session;
    queueRoute();
  })();
}

async function route() {
  signOutBtn.hidden = !session;
  nav.hidden = true;
  navAdmin.hidden = true;
  if (!session) return viewSignIn();

  const { data, error } = await supabase.from("members").select("*").eq("id", session.user.id).maybeSingle();
  if (error) throw error;
  member = data;

  if (!member) return viewMessage("Not invited", "This account is not on the invite list. Ask a committee admin to invite your email, then sign in again.");
  if (member.status === "suspended") return viewMessage("Access suspended", "Your access has been suspended. Contact a committee admin.");
  if (!member.profile_completed_at) return viewProfile();
  if (member.status !== "approved") return viewMessage("Awaiting approval", "Thanks. Your profile is complete, and an admin will approve your access soon.");

  nav.hidden = false;
  navAdmin.hidden = !member.is_admin;
  await loadThresholds();

  const [name, arg] = (location.hash || "#pipeline").slice(1).split("/");
  if (name === "deal" && arg) return viewDeal(arg);
  if (name === "add") return viewAdd();
  if (name === "profile") return viewProfile();
  if (name === "admin" && member.is_admin) return viewAdmin();
  return viewPipeline();
}

function viewSignIn() {
  const email = el("input", { type: "email", autocomplete: "email", placeholder: "you@example.com" });
  const send = el("button", { type: "button", class: "primary", text: "Email me a sign-in link" });
  const google = el("button", { type: "button", text: "Continue with Google" });
  const here = location.href.split("#")[0];

  send.addEventListener("click", async () => {
    const v = email.value.trim();
    if (!v.includes("@")) return toast("Enter your email address.");
    send.disabled = true;
    const { error } = await supabase.auth.signInWithOtp({ email: v, options: { emailRedirectTo: here } });
    send.disabled = false;
    if (error) return toast("Could not send the link. Check that this email has been invited.");
    toast("Check your inbox for the sign-in link.");
  });

  google.addEventListener("click", async () => {
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: here } });
    if (error) {
      const msg = (error.message || "").toLowerCase();
      const notEnabled = msg.includes("provider") || msg.includes("unsupported") || msg.includes("disabled");
      toast(notEnabled
        ? "Google sign-in isn't turned on yet. Use the email link for now."
        : "Google sign-in could not start. Try the email link.");
    }
  });

  view(el("section", { class: "card narrow" },
    el("h1", { text: "Sign in" }),
    el("p", { class: "muted", text: "Access is by invitation. Use the email address your invite was sent to." }),
    el("label", { class: "field" }, el("span", { text: "Email" }), email),
    el("div", { class: "row", style: "margin-top:12px" }, send),
    el("p", { class: "muted small", style: "margin:14px 0 8px", text: "or" }),
    el("div", { class: "row" }, google)
  ));
}

/* ---------- Profile ---------- */

function viewProfile() {
  const m = member || {};
  const inputs = {};
  const text = (k, label, type = "text") => {
    const i = el("input", { type });
    i.value = m[k] == null ? "" : String(m[k]);
    inputs[k] = i;
    return el("label", { class: "field" }, el("span", { text: label }), i);
  };
  const area = (k, label) => {
    const t = el("textarea", { rows: "3" });
    t.value = m[k] || "";
    inputs[k] = t;
    return el("label", { class: "field wide" }, el("span", { text: label }), t);
  };
  const select = (k, label, options) => {
    const s = el("select", {}, el("option", { value: "", text: "Choose" }), ...options.map(o => el("option", { value: o, text: o })));
    s.value = m[k] && options.includes(m[k]) ? m[k] : "";
    inputs[k] = s;
    return el("label", { class: "field" }, el("span", { text: label }), s);
  };

  const have = new Set(m.target_industries || []);
  const boxes = INDUSTRIES.map(name => {
    const c = el("input", { type: "checkbox" });
    c.checked = have.has(name);
    return { name, c, label: el("label", { class: "check" }, c, el("span", { text: name })) };
  });

  const saveBtn = el("button", { type: "button", class: "primary", text: "Save profile" });
  saveBtn.addEventListener("click", async () => {
    const v = k => inputs[k].value.trim();
    const industries = boxes.filter(b => b.c.checked).map(b => b.name);
    if (!v("full_name") || !v("title") || !v("hours_per_week") || !inputs.capital_range.value || !industries.length) {
      return toast("Complete the required fields: name, title, hours, capital range and at least one industry.");
    }
    const payload = {
      full_name: v("full_name"),
      title: v("title"),
      organisation: v("organisation") || null,
      skills: v("skills") || null,
      hours_per_week: Number(v("hours_per_week")),
      capital_range: inputs.capital_range.value,
      guarantee_comfort: inputs.guarantee_comfort.value || null,
      target_industries: industries,
      bio: v("bio") || null,
      profile_completed_at: m.profile_completed_at || new Date().toISOString()
    };
    saveBtn.disabled = true;
    const { error } = await supabase.from("members").update(payload).eq("id", session.user.id);
    saveBtn.disabled = false;
    if (error) return fail(error);
    toast("Profile saved.");
    queueRoute();
  });

  const banner = !m.profile_completed_at
    ? el("div", { class: "banner", text: "Complete your profile to request access to the portal." })
    : null;

  view(page("Your profile", banner, el("div", { class: "card" },
    el("div", { class: "form-grid" },
      text("full_name", "Full name *"),
      text("title", "Your role or title *"),
      text("organisation", "Organisation"),
      text("hours_per_week", "Hours per week you can commit *", "number"),
      select("capital_range", "Capital you can invest *", CAPITAL),
      select("guarantee_comfort", "Personal guarantee comfort", GUARANTEE),
      text("skills", "Skills you bring"),
      area("bio", "Short bio")
    ),
    el("h3", { text: "Industries you're interested in *" }),
    el("div", { class: "form-grid" }, ...boxes.map(b => b.label)),
    el("div", { class: "row", style: "margin-top:16px" }, saveBtn)
  )));
}

/* ---------- Pipeline and news ---------- */

function newsCard(n) {
  return el("article", { class: "card news" },
    el("a", { href: safeUrl(n.url), target: "_blank", rel: "noopener noreferrer", text: n.title }),
    el("div", { class: "muted small", text: [n.source, fmtDate(n.published_at)].filter(Boolean).join(" · ") }),
    n.summary ? el("p", { text: n.summary }) : null,
    el("div", { class: "tags" }, ...(n.tags || []).map(t => el("span", { class: "tag", text: t })))
  );
}

async function viewPipeline() {
  view(el("p", { class: "muted", text: "Loading pipeline…" }));
  const [pipe, news] = await Promise.all([
    supabase.rpc("get_pipeline"),
    supabase.from("news_items").select("*").order("published_at", { ascending: false, nullsFirst: false }).limit(12)
  ]);
  if (pipe.error) throw pipe.error;

  const deals = (pipe.data || []).slice().sort((a, b) => {
    if (a.revealed !== b.revealed) return a.revealed ? -1 : 1;
    if (a.revealed) return (b.avg_score || 0) - (a.avg_score || 0);
    return String(a.name).localeCompare(String(b.name));
  });

  const head = el("thead", {}, el("tr", {},
    ...["Deal", "Asking", "SDE", "Multiple", "Stage", "Committee", "Investor score"].map(h => el("th", { text: h }))
  ));

  const rows = deals.map(d => {
    const m = metrics({ asking_price: d.asking_price, sde: d.sde });
    const rec = d.revealed ? recommend(d.avg_score, d.flagged) : null;
    return el("tr", {},
      el("td", {},
        el("a", { href: `#deal/${d.id}`, text: d.name }),
        d.name_confidence && d.name_confidence !== "high" ? el("span", { class: "tag warn", text: "confirm name" }) : null,
        d.financials_placeholder ? el("span", { class: "tag ph", text: "placeholder financials" }) : null,
        el("div", { class: "muted small", text: [d.location, d.industry].filter(Boolean).join(" · ") })
      ),
      el("td", { text: money(d.asking_price) }),
      el("td", { text: money(d.sde) }),
      el("td", { text: m.multiple == null ? "—" : fixed(m.multiple) + "x" }),
      el("td", { text: d.stage || "" }),
      el("td", { text: d.approved ? `${d.submitted} of ${d.approved} scored` : "—" }),
      el("td", {}, d.revealed
        ? [el("span", { class: "score", text: String(Math.round(d.avg_score)) }), " ", el("span", { class: "tag " + rec.cls, text: rec.label })]
        : el("span", { class: "muted", text: "Hidden until all submit" }))
    );
  });

  const newsItems = news.data || [];
  view(page("Pipeline",
    el("div", { class: "row between" },
      el("span", { class: "muted", text: `${deals.length} deal${deals.length === 1 ? "" : "s"} in review` }),
      el("a", { class: "button primary", href: "#add", text: "Add deal" })
    ),
    deals.length
      ? el("div", { class: "card scroll" }, el("table", { class: "grid" }, head, el("tbody", {}, ...rows)))
      : el("div", { class: "card empty", text: "No deals yet. Add the first one." }),
    el("h2", { text: "Industry and portfolio news" }),
    el("p", { class: "muted small", text: "Refreshed each weekday morning from the feeds in scripts/news-queries.json. Summaries are based on headlines." }),
    newsItems.length
      ? el("div", { class: "news-list" }, ...newsItems.map(newsCard))
      : el("div", { class: "card empty", text: news.error ? "News could not be loaded." : "No news yet." })
  ));
}

/* ---------- Deal forms ---------- */

function buildDealForm(container, values = {}) {
  container.replaceChildren(...DEAL_FIELDS.map(f => {
    const input = f.wide
      ? el("textarea", { rows: "2" })
      : el("input", { type: f.type || "text", step: f.type === "number" ? "any" : null });
    input.dataset.k = f.k;
    input.value = values[f.k] == null ? "" : String(values[f.k]);
    return el("label", { class: "field" + (f.wide ? " wide" : "") }, el("span", { text: f.label }), input);
  }));
  const ph = el("input", { type: "checkbox" });
  ph.dataset.k = "financials_placeholder";
  ph.checked = values.financials_placeholder !== false;
  container.append(el("label", { class: "check" }, ph, el("span", { text: "Financials are placeholders" })));
}

function fillDealForm(container, values) {
  container.querySelectorAll("[data-k]").forEach(i => {
    const v = values[i.dataset.k];
    if (v == null || i.type === "checkbox") return;
    i.value = String(v);
  });
}

function readDealForm(container) {
  const deal = {};
  const contact = {};
  container.querySelectorAll("[data-k]").forEach(i => {
    const k = i.dataset.k;
    let v;
    if (i.type === "checkbox") v = i.checked;
    else if (i.type === "number") v = i.value.trim() === "" ? null : Number(i.value);
    else v = i.value.trim() || null;
    if (CONTACT_KEYS.includes(k)) contact[k] = v;
    else deal[k] = v;
  });
  return { deal, contact };
}

function nameNote(d) {
  if (!d.name) return "No company name could be found. Please enter it below.";
  const how = {
    explicit: "stated in the listing",
    website: "from the website",
    email_domain: "from the email domain",
    email_handle: "from the email address",
    inferred: "inferred"
  }[d.name_source] || "inferred";
  const evidence = d.name_evidence ? ` Evidence: "${d.name_evidence}".` : "";
  return `Company name "${d.name}" (${how}, ${d.name_confidence || "unknown"} confidence).${evidence} Check it before saving.`;
}

async function createDeal(deal, contact, provenance) {
  const row = { ...deal, ...provenance, created_by: session.user.id };
  const { data, error } = await supabase.from("deals").insert(row).select("id").single();
  if (error) throw error;
  if (Object.values(contact).some(Boolean)) {
    const { error: cErr } = await supabase.from("deal_contacts").upsert({ deal_id: data.id, ...contact });
    if (cErr) throw cErr;
  }
  return data.id;
}

function viewAdd() {
  const paste = el("textarea", { rows: "8", placeholder: "Paste the full listing text, including any contact details or signatures." });
  const status = el("p", { class: "muted", role: "status" });
  const readBtn = el("button", { type: "button", text: "Read listing" });
  const formHost = el("div", { class: "form-grid" });
  buildDealForm(formHost);
  let extracted = null;

  readBtn.addEventListener("click", async () => {
    const text = paste.value.trim();
    if (text.length < 40) return toast("Paste the full listing text first.");
    readBtn.disabled = true;
    status.textContent = "Reading the listing…";
    try {
      const { data, error } = await supabase.functions.invoke("extract-deal", { body: { text } });
      if (error || !data || data.error) {
        throw new Error((data && data.error) || "Could not read the listing. Try again or type the details.");
      }
      extracted = data;
      fillDealForm(formHost, data);
      status.textContent = nameNote(data);
    } catch (e) {
      extracted = null;
      status.textContent = e.message;
    } finally {
      readBtn.disabled = false;
    }
  });

  const saveBtn = el("button", { type: "button", class: "primary", text: "Save deal" });
  saveBtn.addEventListener("click", async () => {
    const { deal, contact } = readDealForm(formHost);
    if (!deal.name) return toast("Enter a company name first.");
    saveBtn.disabled = true;
    try {
      const provenance = extracted
        ? { name_source: extracted.name_source, name_confidence: extracted.name_confidence, name_evidence: extracted.name_evidence }
        : { name_source: "manual", name_confidence: "high", name_evidence: null };
      const id = await createDeal(deal, contact, provenance);
      toast("Deal saved.");
      location.hash = "#deal/" + id;
    } catch (e) {
      fail(e);
    } finally {
      saveBtn.disabled = false;
    }
  });

  view(page("Add a deal",
    card("Listing text", el("label", { class: "field" }, el("span", { text: "Paste the listing" }), paste),
      el("div", { class: "row", style: "margin-top:12px" }, readBtn), status),
    card("Deal details", formHost, el("div", { class: "row", style: "margin-top:12px" }, saveBtn))
  ));
}

/* ---------- Scorecard ---------- */

function buildScoreForm(dealId, existing) {
  const ex = existing || {};
  const factors = ex.factors || {};
  const selects = {};
  const weights = {};

  const rows = FACTORS.map(f => {
    const cur = factors[f.k] || {};
    const sel = el("select", { "aria-label": f.label },
      el("option", { value: "", text: "Score" }),
      ...[1, 2, 3, 4, 5].map(n => el("option", { value: String(n), text: String(n) })));
    sel.value = cur.s ? String(cur.s) : "";
    const w = el("input", { type: "number", min: "0", step: "0.5", "aria-label": f.label + " weight" });
    w.value = cur.w != null ? String(cur.w) : "1";
    selects[f.k] = sel;
    weights[f.k] = w;
    return el("div", { class: "factor" },
      el("div", {}, el("strong", { text: f.label }), el("span", { class: "hint", text: f.hint })),
      sel,
      el("label", { class: "wt" }, "Weight", w));
  });

  const dbox = el("input", { type: "checkbox" });
  dbox.checked = !!ex.dealbreaker;
  const note = el("input", { type: "text" });
  note.value = ex.dealbreaker_note || "";
  const rat = el("textarea", { rows: "3" });
  rat.value = ex.rationale || "";

  const payload = () => {
    const out = {};
    for (const f of FACTORS) {
      out[f.k] = { s: Number(selects[f.k].value) || null, w: Math.max(0, Number(weights[f.k].value) || 0) };
    }
    return {
      factors: out,
      dealbreaker: dbox.checked,
      dealbreaker_note: note.value.trim() || null,
      rationale: rat.value.trim() || null
    };
  };

  const save = async submit => {
    const p = payload();
    if (submit) {
      const missing = FACTORS.filter(f => !p.factors[f.k].s);
      if (missing.length) return toast(`Score every factor first (${missing.length} left).`);
      if (!p.rationale) return toast("Add a short rationale before submitting.");
    }
    const row = {
      deal_id: dealId,
      member_id: session.user.id,
      ...p,
      submitted_at: submit ? new Date().toISOString() : null,
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("scores").upsert(row);
    if (error) throw error;
    toast(submit ? "Scores submitted and locked." : "Draft saved.");
    if (submit) queueRoute();
  };

  const draftBtn = el("button", { type: "button", text: "Save draft" });
  const submitBtn = el("button", { type: "button", class: "primary", text: "Submit scores (locks)" });
  let armed = false;

  draftBtn.addEventListener("click", async () => {
    try { await save(false); } catch (e) { fail(e); }
  });
  submitBtn.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      submitBtn.textContent = "Click again to lock";
      setTimeout(() => { armed = false; submitBtn.textContent = "Submit scores (locks)"; }, 6000);
      return;
    }
    armed = false;
    submitBtn.disabled = true;
    try { await save(true); } catch (e) { fail(e); } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit scores (locks)";
    }
  });

  return el("div", {},
    el("p", { class: "muted", text: "Score each factor from 1 (weak) to 5 (strong). Your scores stay private until every committee member has submitted." }),
    ...rows,
    el("label", { class: "check" }, dbox, el("span", { text: "I see a dealbreaker" })),
    el("label", { class: "field" }, el("span", { text: "Dealbreaker, in a few words" }), note),
    el("label", { class: "field", style: "margin-top:10px" }, el("span", { text: "Rationale (required to submit)" }), rat),
    el("div", { class: "row", style: "margin-top:14px" }, draftBtn, submitBtn)
  );
}

function revealTable(scores, people) {
  const subs = people
    .map(p => ({ p, s: scores.find(x => x.member_id === p.id && x.submitted_at) }))
    .filter(x => x.s);
  const totals = subs.map(x => scoreTotal(x.s.factors) || 0);
  const avg = totals.reduce((a, b) => a + b, 0) / totals.length;
  const spread = Math.max(...totals) - Math.min(...totals);
  const flagged = subs.some(x => x.s.dealbreaker);
  const rec = recommend(avg, flagged);

  const head = el("tr", {}, el("th", { text: "Factor" }), ...subs.map(x => el("th", { text: x.p.full_name || "Member" })));
  const body = FACTORS.map(f => el("tr", {},
    el("td", { text: f.label }),
    ...subs.map(x => {
      const c = x.s.factors && x.s.factors[f.k];
      return el("td", { text: c ? `${c.s}${Number(c.w) !== 1 ? ` (weight ${c.w})` : ""}` : "—" });
    })));
  body.push(el("tr", { class: "total" }, el("td", { text: "Weighted score" }),
    ...subs.map((x, i) => el("td", { text: String(totals[i]) }))));
  body.push(el("tr", {}, el("td", { text: "Dealbreaker flagged" }),
    ...subs.map(x => el("td", { text: x.s.dealbreaker ? "Yes: " + (x.s.dealbreaker_note || "no note") : "No" }))));

  return el("div", {},
    el("div", { class: "scroll" }, el("table", { class: "grid" }, el("thead", {}, head), el("tbody", {}, ...body))),
    el("p", { class: "summary" },
      "Average ", el("strong", { text: String(Math.round(avg)) }),
      ". Spread ", el("strong", { text: String(spread) }), " points",
      spread >= thresholds.spread ? ". That is a wide disagreement, worth discussing" : "",
      ". Recommendation: ", el("span", { class: "tag " + rec.cls, text: rec.label })),
    el("h3", { text: "Rationales" }),
    ...subs.map(x => el("div", { class: "rat" }, el("strong", { text: x.p.full_name || "Member" }), el("p", { text: x.s.rationale || "" })))
  );
}

/* ---------- Deal detail ---------- */

async function viewDeal(id) {
  view(el("p", { class: "muted", text: "Loading deal…" }));
  const [dq, cq, sq, mq] = await Promise.all([
    supabase.from("deals").select("*").eq("id", id).maybeSingle(),
    supabase.from("deal_contacts").select("*").eq("deal_id", id).maybeSingle(),
    supabase.from("scores").select("*").eq("deal_id", id),
    supabase.from("members").select("id, full_name").eq("status", "approved")
  ]);
  if (dq.error) throw dq.error;
  if (!dq.data) return viewMessage("Deal not found", "It may have been removed.");

  const deal = dq.data;
  const contact = cq.data || {};
  const scores = sq.data || [];
  const people = mq.data || [];
  const mine = scores.find(s => s.member_id === session.user.id);
  const submitted = scores.filter(s => s.submitted_at);
  const revealed = people.length > 0 && people.every(p => submitted.some(s => s.member_id === p.id));
  const waiting = people.filter(p => !submitted.some(s => s.member_id === p.id)).map(p => p.full_name || "Member");
  const m = metrics(deal);

  const stageSel = el("select", { "aria-label": "Stage" }, ...STAGES.map(s => el("option", { value: s, text: s })));
  stageSel.value = deal.stage || "reviewing";
  stageSel.addEventListener("change", async () => {
    const { error } = await supabase.from("deals").update({ stage: stageSel.value, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) fail(error);
    else toast("Stage updated.");
  });

  const nameBadge = deal.name_confidence && deal.name_confidence !== "high"
    ? el("p", { class: "small" },
        el("span", { class: "tag warn", text: "Name to confirm" }),
        el("span", { class: "muted", text: `Inferred ${deal.name_source ? "from " + deal.name_source.replace("_", " ") : ""}${deal.name_evidence ? ': "' + deal.name_evidence + '"' : ""}` }))
    : null;

  const facts = [
    ["Location", deal.location], ["Industry", deal.industry], ["Years operating", deal.years_operating],
    ["Asking price", money(deal.asking_price)], ["Revenue", money(deal.revenue)], ["SDE", money(deal.sde)],
    ["Normalized EBITDA", money(deal.ebitda)], ["Add-backs", money(deal.add_backs)], ["Existing debt", money(deal.existing_debt)],
    ["Staff", deal.staff], ["Customers", deal.customers], ["Owner hours per week", deal.owner_hours],
    ["Seller financing", deal.seller_financing], ["Reason for sale", deal.reason_for_sale],
    ["Included in the sale", deal.included_assets], ["Lease and key staff", deal.lease_notes]
  ];
  const factList = el("dl", { class: "facts" },
    ...facts.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v == null || v === "" ? "Not in listing" : String(v) })]));

  // Edit form, hidden until requested.
  const editHost = el("div", { class: "form-grid", hidden: true });
  buildDealForm(editHost, { ...deal, ...contact });
  const saveEdit = el("button", { type: "button", class: "primary", text: "Save changes" });
  saveEdit.addEventListener("click", async () => {
    const { deal: d2, contact: c2 } = readDealForm(editHost);
    try {
      const { error } = await supabase.from("deals").update({ ...d2, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      if (Object.values(c2).some(Boolean)) {
        const { error: cErr } = await supabase.from("deal_contacts").upsert({ deal_id: id, ...c2 });
        if (cErr) throw cErr;
      }
      toast("Details saved.");
      queueRoute();
    } catch (e) { fail(e); }
  });
  editHost.append(el("div", { class: "row", style: "margin-top:12px" }, saveEdit));
  const editBtn = el("button", { type: "button", text: "Edit details" });
  editBtn.addEventListener("click", () => {
    editHost.hidden = !editHost.hidden;
    factList.hidden = !editHost.hidden;
    editBtn.textContent = editHost.hidden ? "Edit details" : "Cancel editing";
  });

  const contactCard = card("Seller contact (restricted)",
    el("dl", { class: "facts" },
      el("dt", { text: "Name" }), el("dd", { text: contact.contact_name || "Not in listing" }),
      el("dt", { text: "Email" }), el("dd", { text: contact.contact_email || "Not in listing" }),
      el("dt", { text: "Phone" }), el("dd", { text: contact.contact_phone || "Not in listing" })),
    el("p", { class: "muted small", text: "Visible to approved committee members only." }));

  const snapshot = card("Financial snapshot",
    el("div", { class: "metrics" },
      ...[
        ["Asking price", money(deal.asking_price)],
        ["SDE", money(deal.sde)],
        ["Multiple", m.multiple == null ? "—" : fixed(m.multiple) + "x"],
        ["Loan (" + thresholds.ltv + "%)", money(m.loan)],
        ["Equity needed", money(m.equity)],
        ["Annual debt service", money(m.annualDebt)],
        ["Debt coverage", m.dscr == null ? "—" : fixed(m.dscr) + "x (min " + fixed(thresholds.dscrMin) + "x)"]
      ].map(([k, v]) => el("div", { class: "metric" }, el("span", { class: "small muted", text: k }), el("strong", { text: v })))),
    el("p", { class: "muted small", style: "margin-top:12px",
      text: `Loan terms come from settings (${thresholds.rate}% over ${thresholds.term} years). Coverage uses SDE; cash after replacement management is not modelled yet.` }));

  const scorecard = mine && mine.submitted_at
    ? card("Your scorecard",
        el("p", { text: "Your scores are submitted and locked." }),
        el("p", { class: "muted", text: `Weighted score: ${scoreTotal(mine.factors) ?? "—"}` }))
    : card("Your scorecard", buildScoreForm(id, mine));

  const scoreStatus = revealed
    ? revealTable(scores, people)
    : el("div", {},
        el("p", { text: `${submitted.length} of ${people.length} submitted.` }),
        el("p", { class: "muted", text: waiting.length ? `Still to score: ${waiting.join(", ")}. Scores stay hidden until everyone has submitted.` : "" }));

  view(
    el("div", { class: "row between" },
      el("div", {},
        el("a", { href: "#pipeline", text: "← Pipeline" }),
        el("h1", { text: deal.name, style: "margin-top:6px" }),
        nameBadge),
      el("label", { class: "field" }, el("span", { text: "Stage" }), stageSel)),
    deal.financials_placeholder ? el("div", { class: "banner", text: "Placeholder financials. Figures are stand-ins until the seller's financials arrive." }) : null,
    el("div", { class: "cols" }, snapshot, contactCard),
    card("Facts",
      factList,
      editHost,
      el("div", { class: "row" }, editBtn)),
    scorecard,
    card("Investor scores", scoreStatus)
  );
}

/* ---------- Admin ---------- */

async function viewAdmin() {
  view(el("p", { class: "muted", text: "Loading admin…" }));
  const [mem, inv] = await Promise.all([
    supabase.from("members").select("id, email, full_name, status, is_admin, profile_completed_at").order("created_at"),
    supabase.from("invites").select("email, created_at").order("created_at", { ascending: false })
  ]);
  if (mem.error) throw mem.error;

  const inviteEmail = el("input", { type: "email", placeholder: "name@example.com" });
  const inviteBtn = el("button", { type: "button", class: "primary", text: "Add to invite list" });
  inviteBtn.addEventListener("click", async () => {
    const e = inviteEmail.value.trim().toLowerCase();
    if (!e.includes("@")) return toast("Enter a valid email.");
    const { error } = await supabase.from("invites").insert({ email: e, invited_by: session.user.id });
    if (error) return fail(error);
    toast("Added. They can now sign in with this email.");
    viewAdmin();
  });

  const setStatus = async (memberId, status) => {
    const { error } = await supabase.from("members").update({ status }).eq("id", memberId);
    if (error) return fail(error);
    toast("Updated.");
    viewAdmin();
  };

  const memberRows = (mem.data || []).map(m => {
    const actions = [];
    if (m.status === "pending" && m.profile_completed_at) {
      const b = el("button", { type: "button", class: "primary", text: "Approve" });
      b.addEventListener("click", () => setStatus(m.id, "approved"));
      actions.push(b);
    }
    if (m.status === "approved" && !m.is_admin) {
      const b = el("button", { type: "button", text: "Suspend" });
      b.addEventListener("click", () => setStatus(m.id, "suspended"));
      actions.push(b);
    }
    if (m.status === "suspended") {
      const b = el("button", { type: "button", text: "Reinstate" });
      b.addEventListener("click", () => setStatus(m.id, "approved"));
      actions.push(b);
    }
    return el("tr", {},
      el("td", { text: m.full_name || "—" }),
      el("td", { text: m.email }),
      el("td", { text: m.is_admin ? "Admin" : m.status }),
      el("td", { text: m.profile_completed_at ? "Complete" : "Incomplete" }),
      el("td", {}, ...actions));
  });

  const thresholdInputs = {};
  const thresholdGrid = el("div", { class: "form-grid" }, ...Object.keys(DEFAULT_THRESHOLDS).map(k => {
    const i = el("input", { type: "number", step: "any" });
    i.value = String(thresholds[k]);
    thresholdInputs[k] = i;
    return el("label", { class: "field" }, el("span", { text: k }), i);
  }));
  const saveThresholds = el("button", { type: "button", class: "primary", text: "Save thresholds" });
  saveThresholds.addEventListener("click", async () => {
    const out = {};
    for (const k of Object.keys(DEFAULT_THRESHOLDS)) {
      const n = Number(thresholdInputs[k].value);
      out[k] = Number.isFinite(n) ? n : DEFAULT_THRESHOLDS[k];
    }
    const { error } = await supabase.from("settings").upsert({ key: "thresholds", value: out });
    if (error) return fail(error);
    await loadThresholds();
    toast("Thresholds saved.");
  });

  view(page("Admin",
    card("Members",
      el("div", { class: "scroll" }, el("table", { class: "grid" },
        el("thead", {}, el("tr", {}, ...["Name", "Email", "Status", "Profile", ""].map(h => el("th", { text: h })))),
        el("tbody", {}, ...memberRows)))),
    card("Invite list",
      el("div", { class: "row" }, inviteEmail, inviteBtn),
      el("p", { class: "muted small", style: "margin-top:10px", text: `${(inv.data || []).length} invited. Only these emails can create an account.` })),
    card("Decision thresholds", thresholdGrid, el("div", { class: "row", style: "margin-top:12px" }, saveThresholds))
  ));
}

/* ---------- Start ---------- */

boot();
