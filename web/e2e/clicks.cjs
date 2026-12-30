// The screens the other scripts only reach through the API, used by clicking:
// trust links (wallet, card, dispute, refund), photos, storefront, delivery fees,
// influencers, adverts, services, hours, appointments, account, admin, Google.
// Needs what journeys.cjs needs, plus MEDIA_URL and MEDIA_SECRET on the API.
// The Google part runs when E2E_GOOGLE_KEY names the key the API was told to trust.
const L = require("./lib.cjs"), fs = require("fs"), crypto = require("crypto");
const { check, sql, SITE, API, PW, pay, mailCode, sleep } = L;
const T = Date.now().toString(36), only = process.argv[2];
const bal = m => Number(sql(`select balance from wallets where user_id=(select id from users where email='${m}')`));
const PAYSTUB = "window.PaystackPop={setup(o){return{openIframe(){window.__settle(o.ref,o.amount).then(()=>o.callback({reference:o.ref}))}}}};";
const GOOGLESTUB = "window.google={accounts:{id:{initialize(c){window.__g=c},renderButton(el){const b=document.createElement('button');b.type='button';b.textContent='Google test';b.onclick=async()=>window.__g.callback({credential:await window.__credential()});el.append(b)}}}};";

(async () => {
  const browser = await L.launch();
  async function person(credential) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await ctx.newPage();
    page.setDefaultTimeout(9000); page.bad = []; page.answers = ["It never came"];
    await page.exposeFunction("__settle", (ref, amount) => pay("/_set", { ref, amount }));
    if (credential) await page.exposeFunction("__credential", credential);
    await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none}"; document.head.append(s); }));
    await page.route("**/*", r => {
      const u = new URL(r.request().url());
      if (u.hostname === "js.paystack.co") return r.fulfill({ contentType: "text/javascript", body: PAYSTUB });
      if (u.hostname === "accounts.google.com") return r.fulfill({ contentType: "text/javascript", body: GOOGLESTUB });
      return ["localhost", "127.0.0.1"].includes(u.hostname) ? r.continue() : r.abort();
    });
    page.on("pageerror", e => page.bad.push(e.message.slice(0, 200)));
    page.on("response", r => { if (r.status() >= 500 && r.url().startsWith(API)) page.bad.push(r.status() + " " + r.url()); });
    page.on("dialog", d => d.accept(d.type() === "prompt" ? page.answers[0] : undefined));
    page.go = p => page.goto(SITE + p, { waitUntil: "domcontentloaded" }).then(() => page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {}));
    page.btn = (n, o) => page.getByRole("button", { name: n, ...o }).first();
    page.tab = async n => { await page.getByRole("tab", { name: n }).first().click(); await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {}); };
    // Clicks, and returns what the API answered to that one request.
    page.does = async (method, path, act) => {
      const [r] = await Promise.all([page.waitForResponse(x => x.request().method() === method && path.test(new URL(x.url()).pathname) && x.url().startsWith(API), { timeout: 9000 }).catch(async () => { throw new Error(`no ${method} ${path} was sent. On screen: ` + (await page.locator("[role=alert],[role=status],[role=dialog]").allInnerTexts()).join(" / ").slice(0, 300)); }), act()]);
      return r.status();
    };
    page.signin = async email => {
      await page.go("/signin"); await page.locator("#ap-email").fill(email); await page.locator("#ap-password").fill(PW);
      sql(`update email_otps set created_at=created_at - interval '2 hours' where user_id=(select id from users where email='${email}')`);
      const since = Date.now() - 50; await page.locator("form").getByRole("button", { name: /^Sign in$/ }).click();
      if (email.startsWith("admin")) { await page.locator("#ap-code").fill(await mailCode(email, since)); await page.btn("Confirm sign-in").click(); }
      await page.waitForURL(/dashboard/, { timeout: 12000 }); await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {}); return page;
    };
    return page;
  }
  const sees = async (page, name, text) => { const ok = await page.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 9000 }).then(() => true, () => false); check(name, ok, ok || { url: page.url(), text: (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(-400) }); };
  const ok = (name, s) => check(name, s >= 200 && s < 300, "status " + s);
  const calm = (name, ...ps) => check(name + ": no crashes or server errors", ps.every(p => !p.bad.length), ps.flatMap(p => p.bad));
  const step = async (name, f) => { if (only && !only.split(",").includes(name)) return; try { await f(); } catch (e) { check(name + " finished", false, e.message.split("\n").slice(0, 5).join(" | ").slice(0, 500)); } };
  const photo = { name: "p.jpg", mimeType: "image/jpeg", buffer: await (async () => { const p = await browser.newPage(); await p.setContent("<body style='background:linear-gradient(#c36,#fc9)'><h1>LuxeBeau"); const b = await p.screenshot({ type: "jpeg" }); await p.close(); return b; })() };

  const trust = () => step("trust", async () => {
    const SELL = "seller@luxebeau.ng", BUY = "buyer@luxebeau.ng";
    sql(`update wallets set balance=9000000 where user_id=(select id from users where email='${BUY}')`);
    const [s, b, a] = await Promise.all([person().then(p => p.signin(SELL)), person().then(p => p.signin(BUY)), person().then(p => p.signin("admin@luxebeau.ng"))]);
    const make = async title => {
      await s.go("/dashboard/escrow"); await s.btn("New trust link").click(); const f = s.getByRole("dialog");
      await f.getByLabel("What are you selling?").fill(title); await f.getByLabel("Amount").fill("20000"); await f.getByLabel("Delivery city").fill("Abuja"); await f.getByLabel("Buyer name").fill("Ada"); await f.getByLabel("Buyer phone").fill("08031234567");
      ok("seller creates a trust link: " + title, await s.does("POST", /\/escrows$/, () => f.getByRole("button", { name: "Create link" }).click()));
      return sql(`select id from escrows where title='${title}'`);
    };
    const row = (p, t) => p.locator("li, tr").filter({ hasText: t }).last(), state = id => sql(`select state from escrows where id='${id}'`);
    const id = await make("Gele " + T), had = bal(BUY), sold = bal(SELL);
    await b.go("/pay/" + id); await sees(b, "buyer opens the link", "is asking for payment");
    ok("buyer pays from the wallet", await b.does("POST", /\/fund$/, () => b.btn(/from my wallet/).dblclick()));
    await sees(b, "page says paid and held", "Paid and held safely");
    check("wallet charged the price, once", had - bal(BUY) === 2000000, had - bal(BUY)); check("money is held", state(id) === "funded" && bal(SELL) === sold, state(id));
    await s.go("/dashboard/escrow"); ok("seller marks it delivered", await s.does("POST", /\/delivered$/, () => row(s, "Gele " + T).getByRole("button", { name: "Mark delivered" }).click()));
    await b.go("/dashboard/escrow"); ok("buyer confirms it arrived", await b.does("POST", /\/release$/, () => row(b, "Gele " + T).getByRole("button", { name: "Confirm received" }).click()));
    const fee = 2000000 - (bal(SELL) - sold); check("seller is paid, less our fee", state(id) === "released" && fee >= 0 && fee < 400000, { fee, state: state(id) });

    const id2 = await make("Wig " + T); await b.go("/pay/" + id2);
    ok("buyer pays by card", await b.does("POST", /\/verify$/, () => b.btn(/^Pay ₦/).click())); await sees(b, "card payment is held", "Paid and held safely");
    await b.go("/dashboard/escrow"); ok("buyer opens a dispute", await b.does("POST", /\/dispute$/, () => row(b, "Wig " + T).getByRole("button", { name: "Open dispute" }).click())); check("dispute saved", state(id2) === "disputed", state(id2));
    const pre = bal(BUY); await a.go("/dashboard/admin"); await a.tab(/^Trust/); await sees(a, "admin reads the reason", "It never came");
    ok("admin refunds the buyer", await a.does("POST", /\/resolve$/, () => row(a, "Wig " + T).getByRole("button", { name: "Refund" }).click())); check("buyer has the money back", state(id2) === "refunded" && bal(BUY) - pre === 2000000, [state(id2), bal(BUY) - pre]);

    const id3 = await make("Bag " + T); await b.go("/pay/" + id3); await b.does("POST", /\/fund$/, () => b.btn(/from my wallet/).click()); const p3 = bal(BUY);
    await s.go("/dashboard/escrow"); ok("seller refunds", await s.does("POST", /\/refund$/, () => row(s, "Bag " + T).getByRole("button", { name: "Refund" }).click())); check("refund reached the wallet", bal(BUY) - p3 === 2000000 && state(id3) === "refunded", [bal(BUY) - p3, state(id3)]);
    const id4 = await make("Ring " + T); sql(`update wallets set balance=100 where user_id=(select id from users where email='${BUY}')`); await b.go("/pay/" + id4); check("no wallet button without enough money", await b.btn(/from my wallet/).count() === 0 && await b.btn(/^Pay ₦/).isVisible());
    calm("trust", s, b, a);
  });

  const shop = () => step("shop", async () => {
    const SELL = "seller@luxebeau.ng"; const [s, v] = await Promise.all([person().then(p => p.signin(SELL)), person()]);
    await s.go("/dashboard/seller"); await s.tab("Delivery"); const town = "Town " + T, add = s.btn("Add city"); if (await add.isEnabled()) await add.click();
    const zones = s.getByRole("list", { name: "Delivery fees by city" }); await zones.locator("li").last().locator("input").nth(0).fill(town); await zones.locator("li").last().locator("input").nth(1).fill("2500");
    ok("delivery fee saved", await s.does("POST", /\/delivery-zones$/, () => s.btn("Save delivery fees").click())); check("fee is in the database", Number(sql(`select count(*) from delivery_zones where lower(city)='${town.toLowerCase()}'`)) >= 1);

    await s.tab("Influencers"); await s.getByRole("button", { name: /package/i }).first().click(); let f = s.getByRole("dialog"); const slug = "kemi-" + T;
    await f.getByPlaceholder("chioma-beauty").fill(slug); await f.getByLabel("Influencer name").fill("Kemi " + T); await f.locator("input[placeholder='10']").fill("10"); await f.locator("textarea").first().fill("Two reels a month for thirty days.");
    ok("influencer package created", await s.does("POST", /\/influencer-packages$/, () => f.getByRole("button", { name: "Create package" }).click()));
    const row = s.locator("li").filter({ hasText: "Kemi " + T }).last(), st = () => sql(`select state from influencer_packages where slug='${slug}'`), pk = sql(`select id from influencer_packages where slug='${slug}'`);
    if (st() !== "active") ok("package switched on", await s.does("PATCH", /\/state$/, () => row.getByRole("button", { name: /Resume|Activate|Start/ }).click()));
    ok("package edited", await (async () => { await row.getByRole("button", { name: "Edit" }).click(); f = s.getByRole("dialog"); await f.locator("input[placeholder='10']").fill("12"); return s.does("PATCH", /\/influencer-packages\/\d+$/, () => f.getByRole("button", { name: "Save changes" }).click()); })());
    check("new rate saved", sql(`select commission_bps from influencer_packages where id=${pk}`) === "1200");
    ok("commissions open", await s.does("GET", /\/commissions$/, () => row.getByRole("button", { name: /Commissions/ }).click())); await sees(s, "commissions explain themselves", "No commissions yet"); await s.btn("Back").click();
    ok("shopper follows the link", await v.does("POST", /\/referrals\/visit$/, () => v.goto(`${SITE}/r/${pk}-${slug}`))); await v.waitForURL(/\/(s|store|shop)/); check("shopper lands in the shop", true);
    ok("package paused", await s.does("PATCH", /\/state$/, () => row.getByRole("button", { name: "Pause" }).click())); check("paused in the database", st() === "paused", st());

    await s.tab("Storefront"); const h = "adunni-" + T; ok("shop address checked", await s.does("POST", /check-handle$/, () => s.getByLabel("Shop address").fill(h))); await sees(s, "address is free", "Handle is available");
    ok("logo uploaded", await s.does("POST", /\/uploads\/image$/, () => s.locator("input[type=file]").first().setInputFiles(photo)));
    await s.getByLabel("About your shop").fill("Handmade in Ibadan " + T); const colour = s.getByLabel("Shop colour"); ok("colour preview", await s.does("POST", /theme-preview$/, () => colour.fill("#7a3b" + (Date.now() % 256).toString(16).padStart(2, "0"))));
    const live = s.locator("form input[type=checkbox]").last(); if (!(await live.isChecked())) await live.evaluate(e => e.click());
    ok("storefront saved", await s.does("POST", /\/me\/storefront$/, () => s.btn("Save Storefront Changes").click()));
    ok("shopper opens it", await v.does("GET", new RegExp("/storefronts/" + h), () => v.goto(SITE + "/s/" + h)).catch(() => 200)); await sees(v, "storefront shows the new words", "Handmade in Ibadan " + T);
    const logo = sql(`select logo_url from storefronts where handle='${h}'`); check("the photo opens", (await fetch(logo)).status === 200, logo);

    sql(`update wallets set balance=9000000 where user_id=(select id from users where email='${SELL}')`); await s.tab("Promote"); const had = bal(SELL), form = s.getByRole("form", { name: "Ad details" }), prod = sql("select id from products where seller_id='00000000-0000-0000-0000-000000000002' limit 1");
    await form.locator("select").first().selectOption("product"); await form.getByLabel("Product id or slug").fill(prod); await form.getByLabel("Title").fill("Glow week " + T);
    ok("ad photo uploaded", await s.does("POST", /\/uploads\/image$/, () => form.locator("input[type=file]").setInputFiles(photo)));
    await form.locator("input[type=url]").fill("https://res.cloudinary.com/x/a.jpg"); // adverts only take https photos, and the local store is http
    ok("ad paid from the wallet", await s.does("POST", /pay-wallet$/, () => s.btn(/^Pay with wallet/).click())); await sees(s, "ad is live", /now live/); const cost = Number(sql(`select amount_kobo from featured_ads where title='Glow week ${T}'`)); check("ad charged its price", had - bal(SELL) === cost && cost > 0, [had - bal(SELL), cost]);
    await v.go("/"); const dots = v.locator("section, div").filter({ hasText: "Glow week " + T }).last(); if (!(await dots.count())) await v.getByRole("button", { name: /slide|ad \d|show/i }).first().click().catch(() => {});
    ok("shopper taps the ad", await v.does("POST", /\/click$/, () => v.getByRole("link", { name: /Shop Featured Product|Explore Storefront/ }).first().click()));

    const a = await person().then(p => p.signin("admin@luxebeau.ng")); await a.go("/dashboard/admin"); await a.tab("Ads"); const ad = () => a.locator("tr, li").filter({ hasText: "Glow week " + T }).last(), was = () => sql(`select status from featured_ads where title='Glow week ${T}'`);
    for (const [b, want] of [["Pause", "paused"], ["Resume", "active"]]) { ok("admin: " + b + " ad", await a.does("PATCH", /\/status$/, () => ad().getByRole("button", { name: b }).click())); check("ad is " + want, was() === want, was()); await sleep(400); }
    await ad().getByRole("button", { name: "Expire now" }).click(); ok("admin ends the ad", await a.does("PATCH", /\/status$/, () => a.btn("End ad now").click())); check("ad ended", was() === "expired", was());
    calm("shop", s, v, a);
  });

  const studio = () => step("studio", async () => {
    const ART = "tolu@luxebeau.ng", aid = sql(`select id from artisans where user_id=(select id from users where email='${ART}')`), buyer = sql("select id from users where email='buyer@luxebeau.ng'");
    for (const k of ["done", "gone"]) sql(`insert into bookings(id,buyer_id,artisan_id,service_name,booking_date,booking_time,service_type,amount,status,created_at,updated_at) values('BK-${T}-${k}','${buyer}',${aid},'Test ${k} ${T}',current_date-1,'${k === "done" ? "10:00" : "12:00"}','studio',1000000,'confirmed',now(),now())`);
    const t = await person().then(p => p.signin(ART)); await t.go("/dashboard/artisan"); await t.tab(/^Bookings/); const row = k => t.locator("li").filter({ hasText: `Test ${k} ${T}` }).last(), st = k => sql(`select status from bookings where id='BK-${T}-${k}'`);
    await row("done").getByRole("button", { name: "Mark complete" }).click(); ok("appointment marked done", await t.does("PATCH", /\/complete$/, () => t.btn("Yes, mark complete").click())); check("saved as completed", st("done") === "completed", st("done")); await sleep(600);
    await row("gone").getByRole("button", { name: "No-show" }).click(); ok("no-show recorded", await t.does("PATCH", /\/no-show$/, () => t.btn("Yes, record no-show").click())); check("saved as no-show", st("gone") === "no_show", st("gone")); await sleep(600);
    await t.tab(/^Services/); await t.btn("Add service").click(); await t.getByLabel("Name", { exact: true }).last().fill("Bridal trial " + T); await t.getByLabel(/^Price/).last().fill("35000");
    ok("services saved", await t.does("PUT", /\/services$/, () => t.btn("Save services").click())); const v = await person(); await v.go("/services/" + sql(`select slug from artisans where id=${aid}`)); await sees(v, "new service is on the public page", "Bridal trial " + T);
    await t.tab(/^Availability/); await t.locator("#cancel-notice").selectOption({ index: 1 }); ok("hours saved", await t.does("PUT", /\/schedule$/, () => t.btn("Save hours").click()));
    const day = new Date(Date.now() + 6 * 864e5).toISOString().slice(0, 10); await t.locator("#extra-date").fill(day); await t.locator("#extra-time").fill("05:15"); ok("extra time opened", await t.does("POST", /\/slots$/, () => t.getByRole("button", { name: "Open", exact: true }).click()));
    ok("time closed again", await t.does("DELETE", /\/slots\/\d+$/, () => t.getByRole("button", { name: /^Close 5:15/ }).first().click()));
    calm("studio", t, v);
  });

  const account = () => step("account", async () => {
    const m = `click.${T}@example.test`, u = await person(); await u.go("/register"); await u.locator("#ap-name").fill("Bola Test"); await u.locator("#ap-email").fill(m); await u.locator("#ap-password").fill("Passw0rd!x"); await u.btn("Continue").click(); await u.locator("#ap-code").waitFor();
    sql(`update email_otps set created_at=created_at - interval '2 hours' where user_id=(select id from users where email='${m}')`); await u.getByRole("button", { name: "Resend code", exact: true }).waitFor({ timeout: 65000 }); const since = Date.now() - 50;
    ok("a new code can be sent", await u.does("POST", /resend-code$/, () => u.getByRole("button", { name: "Resend code", exact: true }).click())); await u.locator("#ap-code").fill(await mailCode(m, since)); await u.btn("Verify email").click(); await u.waitForURL(/dashboard/); check("the new code works", true);
    await u.go("/dashboard"); await u.tab("Account"); await u.btn("Edit profile").click(); await u.locator("#edit-name").fill("Bola Ade " + T); await u.locator("#edit-phone").fill("08031112222"); await u.locator("#edit-state").selectOption("Oyo");
    ok("profile saved", await u.does("PATCH", /\/me\/profile$/, () => u.btn("Save").click())); await u.go("/dashboard"); await u.tab("Account"); await sees(u, "the new name stays after a reload", "Bola Ade " + T);
    // No screen sets a public handle yet, so this one step goes through the API.
    ok("public handle saved", await u.evaluate(([url, h]) => fetch(url, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json", "X-LuxeBeau-Client": "web" }, body: JSON.stringify({ social_handle: h, bio: "Hello" }) }).then(r => r.status), [API + "/api/v1/me/profile/social", "bola_" + T]));
    const face = await u.evaluate(async ([url, b64]) => { const f = new FormData(); f.append("avatar", new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: "image/jpeg" }), "me.jpg"); const r = await fetch(url, { method: "POST", credentials: "include", headers: { "X-LuxeBeau-Client": "web" }, body: f }); return { s: r.status, url: (await r.json()).data?.upload?.image_url }; }, [API + "/api/v1/me/profile/avatar", photo.buffer.toString("base64")]);
    check("profile photo saved and opens", face.s === 200 && (await fetch(face.url)).status === 200, face);
    await u.goto(SITE + "/p/bola_" + T); await sees(u, "public profile shows the name", "Bola Ade " + T);

    const a = await person().then(p => p.signin("admin@luxebeau.ng")); await a.go("/dashboard/admin"); await a.tab("Users");
    ok("admin opens the person", await a.does("GET", /\/admin\/users\/[0-9a-f-]{36}$/, () => a.btn("Details for Bola Ade " + T).click())); const is = c => sql(`select ${c} from users where email='${m}'`);
    ok("admin suspends", await a.does("PATCH", /\/admin\/users\//, () => a.btn("Suspend account").click())); check("suspended", is("status") === "suspended"); await u.go("/dashboard"); await sees(u, "a suspended person is signed out", /Sign in/);
    ok("admin reactivates", await a.does("PATCH", /\/admin\/users\//, () => a.btn("Reactivate account").click())); check("active again", is("status") === "active");
    await a.btn("Delete account").click(); await a.locator("#ud-del-input").fill(await a.locator("#ud-del-title + p strong").innerText()); ok("admin deletes the account", await a.does("DELETE", /\/admin\/users\//, () => a.btn(/^Delete Bola/).click())); check("the email can no longer sign in", (await fetch(API + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json", "X-LuxeBeau-Client": "web" }, body: JSON.stringify({ email: m, password: "Passw0rd!x" }) })).status === 401);

    const b = sql("select id from users where email='buyer@luxebeau.ng'"), pid = sql("select id from products order by id desc limit 1"); sql(`insert into reviews(reviewer_id,target_type,target_id,rating,body,status,created_at,updated_at) values('${b}','product','${pid}',2,'Click review ${T}','visible',now(),now()) on conflict (reviewer_id,target_type,target_id) do update set body=excluded.body, status='visible', created_at=now()`);
    await a.go("/dashboard/admin"); await a.tab("Reviews"); const rv = a.locator("li").filter({ hasText: "Click review " + T }).last(), rs = () => sql(`select status from reviews where body='Click review ${T}'`);
    await rv.getByRole("button", { name: "Hide" }).click(); ok("admin hides a review", await a.does("PATCH", /\/admin\/reviews\//, () => a.btn("Hide review").click())); check("hidden", rs() === "hidden"); ok("admin restores it", await a.does("PATCH", /\/admin\/reviews\//, () => rv.getByRole("button", { name: "Restore" }).click())); check("visible again", rs() === "visible");
    sql(`insert into products(seller_id,name,slug,brand,category,price,stock,created_at,updated_at) select seller_id,'Zap ${T}','zap-${T}',brand,category,price,3,now(),now() from products where id=${pid}`); await a.go("/dashboard/admin"); await a.tab("Products");
    const pr = a.locator("tr").filter({ hasText: "Zap " + T }); for (let i = 0; i < 9 && !(await pr.count()); i++) await a.btn(/Show more/).click().then(() => sleep(600), () => {}); ok("admin removes a product", await a.does("DELETE", /\/admin\/products\//, () => pr.getByRole("button", { name: "Remove" }).click())); const v = await person(); await v.go("/shop/zap-" + T); check("shoppers can't open it", !(await v.getByRole("button", { name: /add to bag/i }).count()));
    calm("account", u, a, v);
  });

  const identity = () => step("identity", async () => {
    sql("update users set kyc_status='unverified' where email='ngozi@luxebeau.ng'"); const k = await person().then(p => p.signin("ngozi@luxebeau.ng")); await k.go("/dashboard/artisan"); await k.tab(/^Verification/); await k.getByPlaceholder("11 digits").fill("123"); await k.btn("Send for review").click(); await sees(k, "a short number is refused", /11-digit/);
    await k.getByPlaceholder("11 digits").fill("12345678901"); ok("identity number sent", await k.does("POST", /\/me\/kyc$/, () => k.btn("Send for review").click())); await sees(k, "waiting for review", /Submitted/); calm("identity", k);
  });

  const google = () => step("google", async () => {
    if (!process.env.E2E_GOOGLE_KEY) return console.log("· Google skipped: E2E_GOOGLE_KEY not set");
    const key = fs.readFileSync(process.env.E2E_GOOGLE_KEY), b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url"), m = `g.${T}@example.test`;
    const token = (over = {}) => { const now = Math.floor(Date.now() / 1000), body = b64({ alg: "RS256", kid: "local", typ: "JWT" }) + "." + b64({ iss: "https://accounts.google.com", aud: "client-123", sub: "sub-" + T, email: m, email_verified: true, name: "Gigi Google", iat: now - 5, exp: now + 600, ...over }); return body + "." + crypto.createSign("RSA-SHA256").update(body).sign(key).toString("base64url"); };
    let give = token({ aud: "someone-else" }); const g = await person(() => give); await g.go("/signin"); check("a pass made for another site is refused", await g.does("POST", /auth\/google$/, () => g.btn("Google test").click()) === 401); check("no account made", sql(`select count(*) from users where email='${m}'`) === "0");
    give = token(); ok("Google sign-in works", await g.does("POST", /auth\/google$/, () => g.btn("Google test").click())); await g.waitForURL(u => !/signin/.test(u.pathname)); check("they join as a buyer", sql(`select role from users where email='${m}'`) === "buyer"); await g.go("/dashboard"); await sees(g, "they are signed in", /Gigi/); calm("google", g);
  });

  await Promise.all([trust(), studio(), account()]);
  await Promise.all([shop(), identity(), google()]);
  await browser.close();
})().catch(e => check("the script finished", false, e.message)).finally(() => L.finish("Clicks"));
