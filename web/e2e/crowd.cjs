// Launch-day rehearsal: 9 customers, 9 sellers, 9 artisans and 9 admins, each in
// their own browser session, all acting at the same time and often in conflict.
const L = require("./lib.cjs"); const { check, sql, sleep, pay, Person, SITE, API, mailCode } = L;
const T = Date.now().toString(36), N = 9, PASS = "Passw0rd!x", uuid = () => crypto.randomUUID();
const all = f => Promise.all([...Array(N).keys()].map(f)); const t0 = Date.now(); const lap = s => console.log(`  ${((Date.now() - t0) / 1000).toFixed(0)}s ${s}`);
const bal = id => Number(sql(`select coalesce((select balance from wallets where user_id='${id}'),0)`));
const bad = [], slow = [];
const STUB = `window.PaystackPop={setup(o){return{openIframe(){window.__settle(o.ref,o.amount).then(()=>o.callback({reference:o.ref}))}}}};`;

(async () => {
  const browsers = await Promise.all([1, 2, 3, 4].map(() => L.launch())); let nth = 0;
  async function make(role, i) {
    const ctx = await browsers[nth++ % 4].newContext({ reducedMotion: "reduce", viewport: i % 2 ? { width: 390, height: 844 } : { width: 1280, height: 850 }, extraHTTPHeaders: { "CF-Connecting-IP": `10.9.${"bsax".indexOf(role[0] === "a" && role[1] === "d" ? "x" : role[0])}.${i + 1}` } });
    const page = await ctx.newPage(); page.setDefaultTimeout(60000);
    await page.exposeFunction("__settle", (ref, amount) => pay("/_set", { ref, amount }));
    await ctx.route("**/*", r => { const u = new URL(r.request().url()); if (u.hostname === "js.paystack.co") return r.fulfill({ contentType: "text/javascript", body: STUB }); return ["localhost", "127.0.0.1"].includes(u.hostname) ? r.continue() : r.abort(); });
    page.on("pageerror", e => bad.push(`${role}${i} page: ${e.message.slice(0, 160)}`));
    page.on("response", r => { if (r.url().startsWith(API) && r.status() >= 500 && !/uploads|avatar/.test(r.url())) bad.push(`${role}${i} ${r.status()} ${r.request().method()} ${r.url().slice(API.length)}`); });
    page.on("requestfinished", r => { if (r.url().startsWith(API) && !/stream/.test(r.url())) { const t = r.timing().responseEnd; if (t > 0) slow.push(t); } });
    await page.goto(SITE + "/terms", { waitUntil: "domcontentloaded" });
    const p = new Person(role + i, page); p.email = `crowd.${role}${i}.${T}@example.test`; p.i = i;
    const since = Date.now() - 50; let r = await p.post("/auth/register", { name: `${role[0].toUpperCase() + role.slice(1)} ${i} ${T}`, email: p.email, password: PASS }); if (r.s >= 300) throw new Error("register " + p.name + " " + JSON.stringify(r));
    r = await p.post("/auth/verify-email", { email: p.email, code: await mailCode(p.email, since) }); if (r.s !== 200) throw new Error("verify " + p.name + " " + JSON.stringify(r)); p.user = r.d.user;
    if (role === "seller") r = await p.post("/me/seller-onboard", { cac_number: "RC10" + (1000 + i) });
    if (role === "artisan") r = await p.post("/me/artisan-onboard", { specialty: "Nails", craft: "Gel nails", studio: `Studio ${i} ${T}`, price_from: 500000, location: "4 Admiralty Way", city: "Lagos", area: "Lekki", service_mode: "studio" });
    if (r.s >= 300) throw new Error("onboard " + p.name + " " + JSON.stringify(r));
    return p;
  }
  const [buyers, sellers, artisans, admins] = await Promise.all(["buyer", "seller", "artisan", "admin"].map(role => all(i => make(role, i)))); const everyone = [...buyers, ...sellers, ...artisans, ...admins];
  check("36 people joined at the same time", everyone.length === 36); lap("36 people registered with emailed codes");
  sql(`update users set role='admin', verified=true where email like 'crowd.admin%.${T}@example.test'`);
  sql(`update email_otps set created_at=created_at - interval '2 hours' where user_id in (select id from users where email like 'crowd.admin%.${T}@example.test')`);

  // everyone signs in through the real form at once
  await Promise.all(everyone.map(async p => { await p.page.context().clearCookies(); await p.page.goto(SITE + "/signin", { waitUntil: "networkidle" }).catch(() => {}); const since = Date.now() - 50; await p.page.locator("#ap-email").fill(p.email); await p.page.locator("#ap-password").fill(PASS); await p.page.locator("form").getByRole("button", { name: /^Sign in$/ }).click(); if (p.name.startsWith("admin")) { await p.page.locator("#ap-code").fill(await mailCode(p.email, since)); await p.page.getByRole("button", { name: "Confirm sign-in" }).click(); } await p.page.waitForURL(/dashboard/).catch(() => {}); check(p.name + " signs in through the form", /dashboard/.test(p.page.url()), [p.page.url(), (await p.page.locator("form").first().innerText().catch(() => "no form")).replace(/\s+/g, " ")]); }));
  await Promise.all(buyers.map(async p => { p.ui = p.page; p.page = await p.ui.context().newPage(); await p.page.goto(SITE + "/terms", { waitUntil: "domcontentloaded" }); })); // a second tab for background calls
  lap("everyone signed in through the form");

  // nine admins approve the same eighteen applicants at once
  const ap = (await Promise.all(admins.flatMap(a => [...sellers, ...artisans].map(p => a.post(`/admin/users/${p.user.id}/verify`, { cac_number: "RC1234567" }))))).map(r => r.s);
  check("all 18 applicants approved", sql(`select count(*) from users where verified and role in ('seller','artisan') and email like 'crowd.%.${T}@example.test'`) === "18", ap.filter(s => s >= 300).slice(0, 5));

  // sellers list products by clicking; artisans open their books; admins and customers look around
  const hours = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, start: "09:00", end: "18:00" }));
  await Promise.all([
    ...sellers.map(async p => { const s = p.page; await s.goto(SITE + "/dashboard/seller", { waitUntil: "domcontentloaded" }); await s.getByRole("button", { name: "Add product" }).first().click(); const f = s.getByRole("dialog"); await f.getByLabel("Product name").fill(`Crowd Cream ${p.i} ${T}`); await f.getByLabel("Brand").fill("Crowd"); await f.getByLabel("Price (₦)").fill("5000"); await f.getByLabel("Stock").fill(p.i ? "20" : "3"); await f.getByRole("button", { name: "Add product" }).click(); await f.waitFor({ state: "detached" }).catch(() => {}); const row = sql(`select id||'|'||slug from products where seller_id='${p.user.id}'`); check(p.name + " lists a product by clicking", !!row); [p.pid, p.slug] = row.split("|"); }),
    ...artisans.map(async p => { let r = await p.put("/me/artisan/services", { services: [{ name: "Gel set", duration_mins: 60, price: 8000 }] }); check(p.name + " sets services", r.s === 200, r); r = await p.put("/me/artisan/schedule", { weekly_hours: hours, slot_minutes: 60, days_off: [] }); check(p.name + " sets hours", r.s === 200, r); r = await p.get("/me/artisan"); p.aid = (r.d.artisan || r.d).id; await p.page.goto(SITE + "/dashboard/artisan", { waitUntil: "domcontentloaded" }); for (const t of [/Availability/, /Earnings/]) await p.page.getByRole("tab", { name: t }).first().click(); }),
    ...admins.map(async p => { await p.page.goto(SITE + "/dashboard/admin", { waitUntil: "domcontentloaded" }); for (const t of [/Users/, /Orders/, /Bookings/, /Products/, /Revenue/, /Reviews/]) { await p.page.getByRole("tab", { name: t }).first().click(); await sleep(150); } }),
    ...buyers.map(async p => { for (const u of ["/shop", "/services"]) await p.ui.goto(SITE + u, { waitUntil: "domcontentloaded" }); }),
  ]); lap("products listed, books open");

  // the rush: click-through checkout, last-three-items race, one-chair race, own bookings, chat
  const ship = { address: "12 Test Close", city: "Lagos", state: "Lagos", phone: "08030000001" };
  const order = (p, pid, key = uuid()) => p.post("/orders", { items: [{ product_id: Number(pid), qty: 1 }], ...ship, pay_method: "card" }, { "Idempotency-Key": key });
  const settle = async (p, o) => { await pay("/_set", { ref: o.id, amount: o.total }); return p.post(`/orders/${o.id}/verify`, { reference: o.id }); };
  const av = await buyers[0].get(`/artisans/${artisans[0].aid}/availability?service=Gel%20set&days=10`); const slots = (av.d?.days || []).flatMap(d => (d.times || []).map(t => [d.date, t])); check("customers can see free times", slots.length > 5, av);
  const day = slots[slots.length - 1] || []; const book = (p, aid, [date, slot_time]) => p.post("/bookings", { artisan_id: aid, service_name: "Gel set", date, slot_time, service_type: "studio" }, { "Idempotency-Key": uuid() });
  const [race, chair] = await Promise.all([
    all(i => order(buyers[i], sellers[0].pid)), all(i => book(buyers[i], artisans[0].aid, day)),
    all(async i => { if (!i) return; const b = buyers[i].ui; await b.goto(SITE + "/shop/" + sellers[i].slug, { waitUntil: "domcontentloaded" }); await b.getByRole("button", { name: /add to bag/i }).first().click(); await b.goto(SITE + "/cart", { waitUntil: "domcontentloaded" }); await b.getByRole("button", { name: "Checkout" }).first().click(); for (const [k, v] of [["name", "Crowd Buyer"], ["phone", "08031234567"], ["address", "12 Admiralty Way"], ["city", "Lagos"]]) await b.locator("#" + k).fill(v); await b.getByRole("button", { name: /Place order · ₦/ }).click(); const ok = await b.getByText(/Payment confirmed/).first().waitFor().then(() => true, () => false); buyers[i].oid = sql(`select id from orders where buyer_id='${buyers[i].user.id}' and payment_status='paid' order by created_at desc limit 1`); check(buyers[i].name + " buys by clicking", ok && !!buyers[i].oid, (await b.locator("main").innerText()).slice(0, 220)); }),
    all(async i => { const r = await buyers[i].post("/me/messages", { recipient_id: sellers[i].user.id, body: "Is this in stock?" }); const x = await sellers[i].post("/me/messages", { recipient_id: buyers[i].user.id, body: "Yes!" }); check(`customer ${i} and seller chat`, r.s < 300 && x.s < 300, [r, x]); }),
  ]); lap("rush over");
  check("3 items, 9 customers: exactly 3 orders", race.filter(r => r.s < 300).length === 3 && sql(`select stock from products where id=${sellers[0].pid}`) === "0", race.map(r => [r.s, r.msg]));
  check("1 chair, 9 customers: exactly 1 booking", chair.filter(r => r.s < 300).length === 1, chair.map(r => [r.s, r.msg]));
  await Promise.all(race.map(async (r, i) => { if (r.s < 300) { const v = await settle(buyers[i], r.d.order); check("racer " + i + " pays", v.s === 200, v); } }));

  // each customer also books their own artisan; the artisan answers while the customer may cancel
  await all(async i => { if (!i) return; const r = await book(buyers[i], artisans[i].aid, day); check(`customer ${i} books artisan ${i}`, r.s < 300, r); const id = r.d?.booking?.id; if (!id) return; const [c, x] = await Promise.all([artisans[i].patch(`/bookings/${id}/confirm`), i % 3 ? null : buyers[i].post(`/bookings/${id}/cancel`, { reason: "changed plans" })]); const st = sql(`select status from bookings where id='${id}'`); check(`booking ${i} ends in one clear state`, i % 3 ? st === "confirmed" : st === "cancelled" || (st === "confirmed" && x.s >= 400), [st, c.s, x?.s]); });

  // nosy neighbours, while sellers ship
  await Promise.all([
    all(async i => { if (!i) return; for (const status of ["processing", "shipped", "delivered"]) { const r = await sellers[i].patch("/me/sales/" + buyers[i].oid, { status }); check(`seller ${i} ${status}`, r.s === 200, r); } }),
    all(async i => { const j = i === N - 1 ? 1 : i + 1; const a = await buyers[i].get("/orders/" + buyers[j].oid), b = await sellers[i].patch("/me/products/" + sellers[j].pid, { name: "Stolen", brand: "x", category: "Skincare", price: 100, stock: 1 }), c = await buyers[i].get("/admin/users"), d = await artisans[i].get("/me/products"), e = await sellers[i].patch("/me/sales/" + buyers[j].oid, { status: "shipped" }); check(`nobody ${i} reaches into someone else's things`, [a, b, c, d, e].every(r => [403, 404].includes(r.s)), [a, b, c, d, e].map(r => r.s)); }),
  ]);

  // conflicts over the same money
  const esc = i => JSON.parse(sql(`select json_build_object('id',id,'amount',amount) from escrows where reference='${buyers[i].oid}'`)); const state = id => sql(`select state from escrows where id='${id}'`);
  await all(async i => { if (!i || i === 8) return; const E = esc(i), s0 = bal(sellers[i].user.id), b0 = bal(buyers[i].user.id); const rel = () => buyers[i].post(`/escrows/${E.id}/release`); const rs = await Promise.all(i % 2 ? [rel(), rel(), rel(), sellers[i].post(`/escrows/${E.id}/refund`)] : [rel(), rel(), buyers[i].post(`/escrows/${E.id}/dispute`, { reason: "Not sure" })]); const st = state(E.id), sg = bal(sellers[i].user.id) - s0, bg = bal(buyers[i].user.id) - b0; check(`order ${i}: the money goes to one side, once`, st === "released" ? sg > 0 && sg <= E.amount * 1.5 && bg === 0 : st === "refunded" ? bg > 0 && sg === 0 : st === "disputed" && !sg && !bg, [st, E.amount, sg, bg, rs.map(r => r.s)]); });
  const D = esc(8); await buyers[8].post(`/escrows/${D.id}/dispute`, { reason: "Never came" }); const s8 = bal(sellers[8].user.id), b8 = bal(buyers[8].user.id); const rule = await all(i => admins[i].post(`/admin/escrows/${D.id}/resolve`, { decision: i % 2 ? "release" : "refund" })); const g = [bal(sellers[8].user.id) - s8, bal(buyers[8].user.id) - b8]; check("9 admins rule on one dispute: one ruling counts", rule.filter(r => r.s === 200).length === 1 && g.filter(x => x > 0).length === 1, [rule.map(r => r.s), g]);
  lap("disputes settled");

  // cash out nine times at once, reviews
  const rich = sellers.filter(s => bal(s.user.id) >= 200000)[0]; if (rich) { sql(`update users set kyc_status='verified' where id='${rich.user.id}'`); const have = bal(rich.user.id), amount = Math.floor(have * 0.6 / 100) * 100; const w = await all(() => rich.post("/me/wallet/withdraw", { amount, bank_code: "058", account_number: "0123456789", account_name: "TEST ACCOUNT" }, { "Idempotency-Key": uuid() })); check("9 withdrawals at once: only one the money covers", w.filter(r => r.s < 300).length === 1 && bal(rich.user.id) === have - amount, [have, amount, bal(rich.user.id), w.map(r => [r.s, r.msg])]); } else check("a seller had money to withdraw", false);
  await all(async i => { if (!i) return; const r = await buyers[i].post("/reviews", { target_type: "product", target_id: String(sellers[i].pid), rating: 5, body: "Great" }); const st = state(esc(i).id); check(`customer ${i} review follows the order's outcome`, st === "released" ? r.s < 300 : r.s < 500, [st, r]); });

  // everyone signed in still sees their own dashboard
  await Promise.all(everyone.map(async p => { const me = await p.get("/auth/me"); check(p.name + " is still themselves", me.d?.user?.email === p.email, me); }));
  check("no wallet below zero", sql("select count(*) from wallets where balance<0") === "0"); check("no stock below zero", sql("select count(*) from products where stock<0") === "0");
  const who = `buyer_id in (select id from users where email like 'crowd.%.${T}@example.test')`; check("every paid order holds its money exactly once", sql(`select count(*) from orders o where ${who} and payment_status='paid' and (select count(*) from escrows e where e.reference=o.id)<>1`) === "0"); check("no unpaid order holds money", sql(`select count(*) from orders o where ${who} and payment_status<>'paid' and exists(select 1 from escrows e where e.reference=o.id)`) === "0");
  check("no server errors or page crashes", bad.length === 0, [...new Set(bad)].slice(0, 8)); slow.sort((a, b) => a - b); console.log(`  API calls: ${slow.length}, typical ${slow[slow.length >> 1]?.toFixed(0)} ms, slowest 5% over ${slow[Math.floor(slow.length * 0.95)]?.toFixed(0)} ms`); console.log("CROWD " + T); lap("done");
  await Promise.all(browsers.map(b => b.close())); L.finish("Crowd of 36");
})().catch(e => { console.error("CRASH", e.message.slice(0, 600)); L.finish("Crowd (stopped early)"); process.exit(2); });
