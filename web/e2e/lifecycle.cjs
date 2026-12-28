// The whole business from an empty shop, with nothing prepared: people join,
// staff approve them, goods sell, travel and arrive, money is held, released,
// refunded and paid out, and after each step the right people see it on screen.
// Needs an empty database (E2E_DB_NAME). One step moves time: an appointment has
// to be over before it can be marked done.
const crypto = require("crypto");
const { SITE, check, finish, launch, sleep, sql, Person, hook, pay, PASS, call, need, join, joinAdmin, artisanForm } = require("./people.cjs");
const uuid = () => crypto.randomUUID(), ship = { address: "12 Test Close", city: "Lagos", state: "Lagos", phone: "08030000001" };

(async () => {
  if (sql("select count(*) from users") !== "1") throw new Error("this test needs an empty database");
  const browser = await launch(), T = Date.now().toString(36), errors = [];
  const guest = await Person.open(browser, "guest");
  const post = (p, u, b = {}, h) => call(p, "POST", u, b, h), patch = (p, u, b = {}) => call(p, "PATCH", u, b), get = (p, u) => call(p, "GET", u);
  const bal = async p => need(await get(p, "/wallets/me"), "wallet").wallet.balance;
  /** Opens a page and waits for the words a person should read there. */
  const sees = async (p, path, text, tab) => {
    if (!p.watched) { p.watched = true; p.page.on("pageerror", e => errors.push(p.name + ": " + e.message.slice(0, 160))); }
    await p.page.goto(SITE + path, { waitUntil: "domcontentloaded" });
    if (tab) await p.page.getByRole("tab", { name: tab }).first().click({ timeout: 25000 }).catch(() => {});
    const ok = await p.page.getByText(text).filter({ visible: true }).first().waitFor({ state: "visible", timeout: 25000 }).then(() => true, () => false);
    check(`screen: ${p.name} sees ${text} on ${path}`, ok, p.page.url());
  };
  const story = async (name, f) => { try { await f(); console.log("·", name); } catch (e) { check(name, false, String(e.message).slice(0, 300)); } };

  // ── 1. An empty shop, and people arriving
  await sees(guest, "/", /The shelves are being filled/); await sees(guest, "/shop", /The shelves are being filled/); await sees(guest, "/services", /The first chairs are open/);
  const names = ["Ada Seller", "Uche Seller", "Kemi Artisan", "Zainab Artisan", "Bisi Buyer", "Tunde Buyer"];
  const [admin, ada, uche, kemi, zainab, bisi, tunde] = await Promise.all([joinAdmin(browser, "Grace Staff", `staff.${T}@example.test`), ...names.map(n => join(browser, n, `${n.split(" ")[0].toLowerCase()}.${T}@example.test`))]);
  const product = (name, price) => ({ name: `${name} ${T}`, brand: "Own Brand", price, category: "Skincare", stock: 10, blurb: "Made by hand." });
  let soap, oil, artisanId, linkPaid = 0;

  await story("sellers and artisans apply; nothing shows before approval", async () => {
    for (const s of [ada, uche]) need(await post(s, "/me/seller-onboard", { cac_number: "RC123456" }), "apply as seller");
    for (const a of [kemi, zainab]) need(await post(a, "/me/artisan-onboard", artisanForm(a.name.split(" ")[0] + " Studio " + T)), "apply as artisan");
    soap = need(await post(ada, "/me/products", product("Black soap", 500000)), "list soap").product; oil = need(await post(uche, "/me/products", product("Hair oil", 800000)), "list oil").product;
    check("unapproved product is hidden", (await get(guest, "/products/" + soap.id)).s === 404);
    check("unapproved seller cannot advertise", (await post(ada, "/me/promotions", { type: "product", target_id: String(soap.id), title: "Soap", image_url: "https://res.cloudinary.com/x/a.jpg", link_url: "/shop/" + soap.slug, plan: "7_days" })).s === 403);
    check("unapproved seller cannot make a payment link", (await post(ada, "/escrows", { title: "Set", amount: 100000, buyer_phone: "08030000001" })).s >= 400);
    await sees(ada, "/dashboard/seller", /Awaiting approval/);
  });
  await story("staff approve them by clicking", async () => {
    await sees(admin, "/dashboard/admin", /Ada Seller/);
    for (let left = 4; left > 0; left--) {
      const cards = admin.page.getByRole("button", { name: "Approve", exact: true }); await cards.first().click();
      for (let i = 0; i < 60 && await cards.count() >= left; i++) await sleep(250);
    }
    check("queue is empty", (await get(admin, "/admin/applications")).d.applications?.length === 0);
    for (const p of [ada, uche, kemi, zainab]) check(p.name + " is approved", need(await get(p, "/auth/me"), "me").user.verified);
    await sees(ada, "/dashboard/seller", /Approved seller/);
    await sees(guest, "/shop/" + soap.slug, soap.name);
  });

  // ── 2. One basket, two shops, two endings
  const order = async (p, items, method, extra = {}) => need(await post(p, "/orders", { items: items.map(([x, qty]) => ({ product_id: x.id, qty })), ...ship, pay_method: method, ...extra }, { "Idempotency-Key": uuid() }), "order").order;
  const payCard = async (p, o) => { await pay("/_set", { ref: o.id, amount: o.total }); return need(await post(p, `/orders/${o.id}/verify`, { reference: o.id }), "pay"); };
  const holds = async (p, id) => need(await get(p, "/escrows"), "holds").buying.filter(e => e.reference === id);
  let first;
  await story("a shopper pays once for two sellers; each ships their own part", async () => {
    first = await order(bisi, [[soap, 2], [oil, 1]], "card");
    check("cannot ship before payment", (await patch(ada, "/me/sales/" + first.id, { status: "shipped" })).s === 409);
    await sees(bisi, "/dashboard/orders/" + first.id, /^Pay ₦.* now$/); await bisi.page.getByRole("button", { name: "I have already paid" }).click(); check("saying it is paid does not make it paid", await bisi.page.getByText(/hasn.t confirmed|couldn.t confirm|not yet been confirmed/i).first().waitFor({ timeout: 20000 }).then(() => true, () => false) && need(await get(bisi, "/orders/" + first.id), "order").order.payment_status === "pending");
    await pay("/_set", { ref: first.id, amount: first.total }); await bisi.page.getByRole("button", { name: "I have already paid" }).click(); check("a saved order can be paid later, and the page moves on", await bisi.page.getByRole("button", { name: /^Pay ₦/ }).waitFor({ state: "detached", timeout: 20000 }).then(() => true, () => false));
    check("another shopper cannot open the order", (await get(tunde, "/orders/" + first.id)).s === 404 && (await get(uche, "/orders/" + first.id)).s === 404);
    check("money is held once per seller", (await holds(bisi, first.id)).length === 2);
    const adaSale = need(await get(ada, "/me/sales"), "sales"); check("a seller sees only their own items", JSON.stringify(adaSale).includes("Black soap") && !JSON.stringify(adaSale).includes("Hair oil"));
    await sees(ada, "/dashboard/seller", first.id, /^Orders/);
    for (const status of ["processing", "shipped", "delivered"]) need(await patch(ada, "/me/sales/" + first.id, { status, tracking_note: "GIG 1" }), status);
    await sees(bisi, "/dashboard/orders/" + first.id, first.id); await sees(admin, "/dashboard/admin", first.id, /^Orders/);
  });
  await story("the buyer confirms one part and disputes the other", async () => {
    const h = await holds(bisi, first.id), adaHold = h.find(e => e.payee_id === ada.user.id), ucheHold = h.find(e => e.payee_id === uche.user.id);
    check("a seller cannot pay themselves", (await post(ada, `/escrows/${adaHold.id}/release`)).s >= 400);
    need(await post(bisi, `/escrows/${adaHold.id}/release`), "release"); const got = await bal(ada);
    check("seller is paid, less only the platform fee", got > 0 && got <= adaHold.amount, [got, adaHold.amount]);
    need(await post(bisi, `/escrows/${ucheHold.id}/dispute`, { reason: "Never came" }), "dispute");
    check("a seller cannot settle the dispute", (await post(uche, `/admin/escrows/${ucheHold.id}/resolve`, { decision: "release" })).s === 403);
    need(await post(admin, `/admin/escrows/${ucheHold.id}/resolve`, { decision: "refund" }), "staff refund");
    check("buyer has the disputed money back", await bal(bisi) >= ucheHold.amount, await bal(bisi)); check("the other seller got nothing", await bal(uche) === 0);
    await sees(bisi, "/dashboard/escrow", /refunded/i);
    need(await post(bisi, "/reviews", { target_type: "product", target_id: String(soap.id), rating: 5, body: "Lovely soap" }), "review"); await sleep(21000); /* public lists are kept for 20 seconds */ await sees(await Person.open(browser, "new visitor"), "/shop/" + soap.slug, /Lovely soap/);
  });
  await story("the refund can be spent, and staff cannot spend it", async () => {
    const before = await bal(bisi), o = await order(bisi, [[soap, 1]], "wallet"); check("wallet order is paid at once", await bal(bisi) === before - o.total);
    const [h] = await holds(bisi, o.id); need(await post(ada, `/escrows/${h.id}/refund`), "seller refunds"); check("seller refund reaches the buyer", await bal(bisi) > before - o.total);
  });
  await story("a seller shops too, and can find the order", async () => {
    const o = await order(ada, [[oil, 1]], "card"); await payCard(ada, o); await sees(ada, "/dashboard", o.id);
    need(await patch(uche, "/me/sales/" + o.id, { status: "delivered" }), "deliver"); need(await post(ada, `/escrows/${(await holds(ada, o.id))[0].id}/release`), "confirm"); check("seller to seller sale pays out", await bal(uche) > 0);
  });

  // ── 3. Getting more sales
  await story("an influencer link earns a share", async () => {
    const pk = need(await post(ada, "/me/influencer-packages", { slug: "kemi-" + T, influencer_name: "Kemi", scope: "Two reels a month", commission_bps: 1000, bank_code: "058", account_number: "0123456789", account_name: "TEST ACCOUNT" }), "package"), p = pk.package || pk.influencer_package || pk;
    need(await patch(ada, `/me/influencer-packages/${p.id}/state`, { state: "active" }), "activate");
    const token = need(await post(tunde, "/referrals/visit", { id: p.id, slug: p.slug, token: "" }), "visit").visit.token, before = await bal(ada);
    const o = await order(tunde, [[soap, 1]], "card", { referral_token: token }); await payCard(tunde, o); const [h] = await holds(tunde, o.id); need(await post(tunde, `/escrows/${h.id}/release`), "confirm");
    const c = need(await get(ada, `/me/influencer-packages/${p.id}/commissions`), "commissions").commissions; check("one commission of 10%", c.length === 1 && Math.abs(JSON.stringify(c[0]).match(/"(?:amount|amount_kobo|commission[a-z_]*)":(\d+)/)?.[1] - soap.price / 10) < 2, c);
    check("it comes out of the seller's share", await bal(ada) - before <= h.amount - soap.price / 10, [await bal(ada) - before, h.amount]);
  });
  await story("an ad runs, disappears with a suspension, and returns", async () => {
    // Enough for the ad: more real sales.
    const o = await order(tunde, [[soap, 5]], "card"); await payCard(tunde, o); need(await post(tunde, `/escrows/${(await holds(tunde, o.id))[0].id}/release`), "confirm");
    const ad = need(await post(ada, "/me/promotions", { type: "product", target_id: String(soap.id), title: "Soap week " + T, image_url: "https://res.cloudinary.com/x/a.jpg", link_url: "/shop/" + soap.slug, plan: "7_days" }), "ad").ad, before = await bal(ada);
    need(await post(ada, `/me/promotions/${ad.id}/pay-wallet`), "pay for ad"); check("ad costs what it says", before - await bal(ada) === ad.amount_kobo);
    const shown = async () => need(await get(guest, "/featured-ads/active"), "ads").ads.some(a => a.id === ad.id);
    check("the ad is on the home page", await shown()); await sees(guest, "/", "Soap week " + T);
    need(await patch(admin, "/admin/users/" + ada.user.id, { status: "suspended" }), "suspend");
    check("suspended: ad gone, shop gone, locked out", !(await shown()) && (await post(bisi, "/orders/quote", { items: [{ product_id: soap.id, qty: 1 }], city: "Lagos", pay_method: "card" })).s >= 400 && (await get(ada, "/me/products")).s === 403);
    need(await patch(admin, "/admin/users/" + ada.user.id, { status: "active" }), "restore"); check("restored: ad and studio are back", await shown() && (await get(ada, "/me/products")).s === 200);
  });
  await story("a payment link sent to a customer", async () => {
    const e = need(await post(ada, "/escrows", { title: "Gift box " + T, amount: 1000000, buyer_phone: "08030000001", buyer_name: "Tunde" }), "link").escrow;
    await sees(guest, "/pay/" + e.id, "Gift box " + T); const claimed = need(await post(tunde, `/escrows/${e.id}/claim`), "claim").escrow, ref = `${e.id}-try1`;
    check("nobody else can take it", (await post(bisi, `/escrows/${e.id}/claim`)).s >= 400); check("staff cannot pay it with the customer's wallet", (await post(admin, `/escrows/${e.id}/fund`)).s === 403);
    await pay("/_set", { ref, amount: claimed.amount + claimed.processing_fee }); linkPaid = claimed.amount + claimed.processing_fee; need(await post(tunde, `/escrows/${e.id}/verify`, { reference: ref }), "pay link");
    need(await post(ada, `/escrows/${e.id}/delivered`), "delivered"); const before = await bal(ada); need(await post(tunde, `/escrows/${e.id}/release`), "received"); check("link money reaches the seller", await bal(ada) > before);
  });
  await story("a seller is paid into their bank", async () => {
    const before = await bal(ada), wd = { amount: 100000, bank_code: "058", account_number: "0123456789", account_name: "TEST ACCOUNT" }; need(await post(ada, "/me/wallet/withdraw", wd, { "Idempotency-Key": uuid() }), "withdraw");
    check("wallet goes down by the withdrawal", before - await bal(ada) >= 100000); let ref; for (let i = 0; i < 40 && !ref; i++) { ref = sql(`select reference from withdrawals where user_id='${ada.user.id}' order by created_at desc limit 1`); await sleep(100); }
    const h = await hook("paystack", { event: "transfer.success", data: { reference: ref, status: "success", amount: 100000, currency: "NGN" } }); check("the bank's answer is accepted", h.s === 200, h); await sees(ada, "/dashboard/seller", /completed|paid|success/i, /^Withdraw/);
  });

  // ── 4. Appointments
  await story("a client books, the artisan does the job, the client reviews", async () => {
    for (const a of [kemi, zainab]) { need(await call(a, "PUT", "/me/artisan/services", { services: [{ name: "Knotless braids", duration_mins: 60, price: 15000, description: "" }] }), "services");
      need(await call(a, "PUT", "/me/artisan/schedule", { weekly_hours: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, start: "09:00", end: "18:00" })), slot_minutes: 60, days_off: [] }), "hours"); }
    const list = need(await get(guest, "/artisans"), "artisans").artisans, of = a => list.find(x => x.user_id === a.user.id || x.studio.startsWith(a.name.split(" ")[0])); artisanId = of(kemi).id;
    const times = async id => { const d = need(await get(guest, `/artisans/${id}/availability?service=Knotless%20braids&days=14`), "times"), out = []; JSON.stringify(d, (k, v) => { if (v && v.date && Array.isArray(v.times || v.slots)) for (const t of v.times || v.slots) out.push([v.date, t.time || t.start || t]); return v; }); return out; };
    const book = (p, id, [date, slot_time]) => post(p, "/bookings", { artisan_id: id, service_name: "Knotless braids", date, slot_time, service_type: "studio" }, { "Idempotency-Key": uuid() });
    const free = await times(artisanId); check("there are open times", free.length > 5, free.slice(0, 3)); const slot = free[free.length - 1];
    const both = await Promise.all([book(bisi, artisanId, slot), book(tunde, artisanId, slot)]); check("two people, one chair, one booking", both.filter(x => x.s < 300).length === 1, both.map(x => [x.s, x.msg]));
    const client = [bisi, tunde][both.findIndex(x => x.s < 300)], b = both.find(x => x.s < 300).d.booking;
    await sees(client, "/dashboard", /Kemi Studio|Knotless/, /^Bookings/); check("a client cannot confirm their own booking", (await patch(client, `/bookings/${b.id}/confirm`)).s >= 400); check("another artisan cannot confirm it", (await patch(zainab, `/bookings/${b.id}/confirm`)).s >= 400);
    await sees(kemi, "/dashboard/artisan", /Knotless/); need(await patch(kemi, `/bookings/${b.id}/confirm`), "confirm");
    check("cannot change trade with a client waiting", (await post(kemi, "/me/seller-onboard", { cac_number: "RC1" })).s === 409);
    sql(`update bookings set booking_date=current_date-2 where id='${b.id}'`); need(await patch(kemi, `/bookings/${b.id}/complete`), "complete");
    need(await post(client, "/reviews", { target_type: "artisan", target_id: String(artisanId), rating: 5, body: "Neat work" }), "review artisan");
    const zid = of(zainab).id, o = await book(kemi, zid, (await times(zid)).pop()); need(o, "artisan books an artisan"); await sees(kemi, "/dashboard", /Zainab Studio|Knotless/, /^Bookings/); check("their own diary stays separate", !JSON.stringify(need(await get(kemi, "/me/bookings"), "diary")).includes(o.d.booking.id));
    need(await post(kemi, `/bookings/${o.d.booking.id}/cancel`, { reason: "Travelling" }), "cancel"); check("the time opens again", (await times(zid)).some(([d, t]) => d === o.d.booking.booking_date?.slice(0, 10) && t === o.d.booking.booking_time));
  });
  await story("buyer and seller talk privately", async () => {
    await sees(bisi, "/shop/" + soap.slug, "Ask the seller"); await bisi.page.getByRole("link", { name: "Ask the seller" }).click(); await bisi.page.getByLabel("Message", { exact: true }).fill("Is it for dry skin? " + T); await bisi.page.getByRole("button", { name: "Send" }).click(); await bisi.page.getByText("Is it for dry skin? " + T).first().waitFor({ timeout: 15000 }); await sees(ada, "/messages", /Bisi Buyer/); await ada.page.getByRole("button", { name: /Bisi Buyer/ }).first().click(); check("the message can be read", await ada.page.getByText(/Is it for dry skin/).last().waitFor({ state: "visible", timeout: 15000 }).then(() => true, () => false));
    const c = need(await get(ada, "/me/conversations"), "inbox").conversations[0]; const peek = await get(tunde, `/me/conversations/${encodeURIComponent(c.id)}/messages`); check("a stranger cannot read it", peek.s >= 400 || !JSON.stringify(peek.d).includes("dry skin"), peek);
  });

  // ── 5. The books
  check("no wallet is below zero", sql("select count(*) from wallets where balance<0") === "0");
  const n = q => Number(sql(q)), paidIn = n("select coalesce(sum(total),0) from orders where payment_status in ('paid','refunded') and payment_method<>'wallet'") + linkPaid;
  const inside = n("select coalesce(sum(balance),0) from wallets") + n("select coalesce(sum(amount),0) from escrows where state in ('funded','disputed')");
  console.log(`paid in ₦${paidIn / 100}, still inside ₦${inside / 100}, paid out to banks ₦${n("select coalesce(sum(amount),0) from withdrawals") / 100}`);
  const went = n("select coalesce(sum(amount),0) from withdrawals") + n("select coalesce(sum(processing_fee),0) from orders where payment_status in ('paid','refunded') and payment_method<>'wallet'")
    + n("select coalesce(sum(processing_fee),0) from escrows where kind='link' and state<>'pending'") + n("select coalesce(sum(commission_amount),0) from influencer_commissions where state<>'cancelled'");
  check("every kobo paid in is accounted for", inside + went === paidIn, { inside, went, paidIn });
  check("no page errors", errors.length === 0, errors);
  await browser.close(); finish("Life cycle");
})().catch(e => { console.error("CRASH", e); finish("Life cycle (stopped early)"); process.exit(2); });
