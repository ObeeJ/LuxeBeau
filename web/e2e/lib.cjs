// Shared helpers for the end-to-end checks. They only ever talk to a local
// API, a throwaway database and a fake Paystack; see README.md.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { execFileSync } = require("child_process");
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");

const SITE = process.env.E2E_SITE || "http://localhost:3100";
const API = process.env.E2E_API || "http://localhost:8090";
const PAY = process.env.E2E_PAY || "http://127.0.0.1:8099";
const MAIL = process.env.E2E_MAIL_DIR;
const PW = process.env.E2E_PASSWORD;
for (const u of [SITE, API, PAY]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(u).hostname)) throw new Error("refusing to test a non-local address: " + u);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const hits = new Set();
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
  if (!ok) console.log("FAIL", name, detail === undefined ? "" : JSON.stringify(detail).slice(0, 300));
}
function finish(label) {
  const bad = results.filter(r => !r.ok);
  console.log(`\n${label}: ${results.length - bad.length} passed, ${bad.length} failed`);
  process.exitCode = bad.length ? 1 : 0;
}
const sql = q => execFileSync("docker", ["exec", process.env.E2E_DB || "luxebeau-e2e-pg", "psql", "-U", "postgres", "-d", process.env.E2E_DB_NAME || "luxe_e2e", "-Atc", q]).toString().trim();
const launch = () => chromium.launch(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {});

/** Latest 6-digit code emailed to an address, newer than `since`. */
async function mailCode(email, since) {
  const tag = email.replace(/[^a-zA-Z0-9]+/g, "_");
  for (let i = 0; i < 300; i++) {
    const f = fs.readdirSync(MAIL).filter(n => n.includes("-" + tag + "-") && n.endsWith(".eml") && fs.statSync(path.join(MAIL, n)).mtimeMs >= since).sort().pop();
    if (f) {
      const m = fs.readFileSync(path.join(MAIL, f), "utf8").match(/^Subject: (\d{6}) /m);
      if (m) return m[1];
    }
    await sleep(100);
  }
  throw new Error("no code for " + email);
}

/** A person with their own browser session. Calls run inside a page on the site. */
class Person {
  constructor(name, page) { this.name = name; this.page = page; }
  static async open(browser, name) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(SITE + "/terms", { waitUntil: "domcontentloaded" });
    return new Person(name, page);
  }
  async call(method, p, body, headers = {}) {
    hits.add(method + " " + p.split("?")[0]);
    return this.page.evaluate(async ([url, method, body, headers]) => {
      try {
        const r = await fetch(url, { method, credentials: "include",
          headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), "X-LuxeBeau-Client": "web", ...headers },
          body: body === undefined ? undefined : JSON.stringify(body) });
        const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
        return { s: r.status, d: j && "data" in j ? j.data : j, code: j?.error?.code, msg: j?.error?.message };
      } catch (e) { return { s: 0, msg: String(e) }; }
    }, [API + "/api/v1" + p, method, body, headers]);
  }
  /** What the sign-in form also does: tells the site someone is signed in on this browser. */
  remember() { return this.page.evaluate(() => localStorage.setItem("lb_session_hint", "1")); }
  get(p) { return this.call("GET", p); }
  post(p, b, h) { return this.call("POST", p, b, h); }
  patch(p, b) { return this.call("PATCH", p, b); }
  put(p, b) { return this.call("PUT", p, b); }
  del(p) { return this.call("DELETE", p); }
  async login(email, password = PW) {
    sql("update email_otps set created_at = created_at - interval '2 hours'"); // back-to-back runs: skip the one-minute wait between codes
    const since = Date.now() - 50;
    let r = await this.post("/auth/login", { email, password });
    for (let i = 0; r.s === 429 && i < 8; i++) { await sleep(1100); r = await this.post("/auth/login", { email, password }); }
    if (r.code === "SECOND_FACTOR_REQUIRED") r = await this.post("/auth/verify-login", { email, code: await mailCode(email, since) });
    if (r.s !== 200) throw new Error(`login ${email}: ${r.s} ${r.msg}`);
    this.user = r.d.user; await this.remember(); return this;
  }
}

const hmac = (secret, raw) => crypto.createHmac("sha512", secret).update(raw).digest("hex");
async function hook(provider, body, headers) {
  hits.add("POST /webhooks/" + provider);
  const raw = JSON.stringify(body);
  const sign = { paystack: { "x-paystack-signature": hmac("e2e-paystack", raw) }, monnify: { "monnify-signature": hmac("e2e-monnify", raw) },
    flutterwave: { "verif-hash": "e2e-flutter" }, crypto: { "x-webhook-secret": "e2e-crypto" } }[provider];
  const r = await fetch(`${API}/api/v1/webhooks/${provider}`, { method: "POST", headers: { "content-type": "application/json", ...(headers || sign) }, body: raw });
  return { s: r.status, d: await r.json().catch(() => null) };
}
const pay = (p, b) => fetch(PAY + p, b ? { method: "POST", body: JSON.stringify(b) } : {}).then(r => r.json());

module.exports = { SITE, API, PW, sleep, check, finish, hits, results, sql, launch, mailCode, Person, hook, pay };
