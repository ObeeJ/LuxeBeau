// Every API endpoint, called from a browser page on the site: the happy path,
// who is refused, and the money cases (paid twice, wrong amount, two at once).
const L = require("./lib.cjs"); const { check, sql, sleep, hook, pay, Person, hits, API, PW, mailCode } = L;
const uuid = () => crypto.randomUUID(); const T = Date.now().toString(36);
const bal = id => Number(sql(`select coalesce((select balance from wallets where user_id='${id}'),0)`));
const stock = id => Number(sql(`select stock from products where id=${id}`));
const ship = { address: "12 Test Close", city: "Lagos", state: "Lagos", phone: "08030000001" };

(async () => {
  sql("delete from bookings"); sql("delete from booking_slots"); sql("update artisans set slots_through=null"); // earlier runs fill the diary
  const browser = await L.launch();
  const open = n => Person.open(browser, n);
  const [guest, buyer, seller, admin, artisan, newbie] = await Promise.all(["guest", "buyer", "seller", "admin", "artisan", "newbie"].map(open));
  for (const [p, e] of [[buyer, "buyer"], [seller, "seller"], [admin, "admin"], [artisan, "amaka"]]) await p.login(e + "@luxebeau.ng");
  let r;
  const PLAT = "00000000-0000-0000-0000-000000000000";

  // ── health
  for (const p of ["/healthz", "/readyz", "/"]) { hits.add("GET ROOT" + p); const x = await fetch(API + p); check("health " + p, x.status === 200, x.status); }

  // ── accounts
  const mail1 = `new.${T}@example.test`; let since = Date.now() - 50;
  const reg = async (p, m, b) => { let x; for (let i = 0; i < 4; i++) { x = await p.call("POST", m, b); if (x.s !== 429) break; await sleep(1100); } return x; };
  r = await reg(newbie, "/auth/register", { name: "New Person", email: mail1, password: "Passw0rd!x" }); check("register", r.s === 200 || r.s === 201, r);
  r = await reg(newbie, "/auth/login", { email: mail1, password: "Passw0rd!x" }); check("unverified cannot sign in", r.code === "EMAIL_NOT_VERIFIED", r);
  r = await reg(newbie, "/auth/verify-email", { email: mail1, code: "000000" }); check("wrong code refused", r.s >= 400 && r.s < 500, r);
  r = await reg(newbie, "/auth/resend-code", { email: mail1 }); check("resend code answers", r.s === 202 || r.s === 429, r);
  const rUnknown = await reg(newbie, "/auth/resend-code", { email: `ghost.${T}@example.test` }); check("resend code does not reveal accounts", rUnknown.s === r.s && rUnknown.code === r.code, [r, rUnknown]);
  await sleep(300); r = await reg(newbie, "/auth/verify-email", { email: mail1, code: await mailCode(mail1, since) }); check("verify email signs in", r.s === 200 && r.d.user.email === mail1, r); newbie.user = r.d?.user;
  r = await newbie.patch("/me/profile", { name: "New Person", phone: "08012345678", jurisdiction: "Lagos", role: "admin", verified: true });
  check("profile update", r.s === 200, r); check("cannot make yourself admin", r.d?.user?.role === "buyer" && !r.d.user.verified, r);
  r = await reg(newbie, "/auth/google", { credential: "not-a-token" }); check("bad google token refused", r.s >= 400 && r.s <= 503 && r.s !== 500, r);
  r = await newbie.post("/auth/refresh"); check("refresh", r.s === 200, r);
  // password reset ends other sessions, answers the same for unknown emails
  const other = await open("other"); await reg(other, "/auth/login", { email: mail1, password: "Passw0rd!x" });
  since = Date.now() - 50;
  const f1 = await reg(newbie, "/auth/forgot-password", { email: mail1 }), f2 = await reg(newbie, "/auth/forgot-password", { email: `ghost.${T}@example.test` });
  check("forgot password does not reveal accounts", f1.s === f2.s && f1.msg === f2.msg, [f1, f2]);
  const g1 = await reg(newbie, "/auth/forgot-password", { email: mail1 }), g2 = await reg(newbie, "/auth/forgot-password", { email: `ghost.${T}@example.test` });
  check("asking twice does not reveal accounts", g1.s === g2.s && g1.code === g2.code, [g1, g2]);
  r = await reg(newbie, "/auth/reset-password", { email: mail1, code: await mailCode(mail1, since), password: "N3wPassw0rd!" }); check("reset password", r.s === 200, r);
  r = await other.post("/auth/refresh"); check("reset ends other sessions", r.s === 401, r);
  r = await guest.get("/auth/me"); check("guest has no session", r.s === 401, r);
  r = await buyer.get("/auth/me"); check("session", r.s === 200 && r.d.user.email === "buyer@luxebeau.ng", r);
  r = await guest.call("POST", "/auth/logout", undefined, {}); check("logout as guest is harmless", r.s < 500, r);
  check("no cross-site post without header", (await fetch(API + "/api/v1/auth/logout", { method: "POST" })).status === 403);

  // ── public
  r = await guest.get("/products?limit=50"); check("products", r.s === 200 && r.d.products.length > 3, r.s); 
  const mine = r.d.products.filter(p => p.seller_id === seller.user.id && p.stock > 5); const [P, P2] = mine;
  r = await guest.get("/products/" + P.id); check("product", r.s === 200, r);
  for (const bad of ["999999", "abc", "1%27--"]) { r = await guest.get("/products/" + bad); check("missing product " + bad, r.s === 404 || r.s === 400, r); }
  r = await guest.get("/products?search=" + encodeURIComponent("%';--")); check("odd search is safe", r.s === 200, r);
  r = await guest.get("/artisans"); check("artisans", r.s === 200, r.s); const A = r.d.artisans.find(a => a.user_id === artisan.user.id || a.slug === "amaka-eze");
  check("artisan contact details stay private", !/luxebeau\.ng|0803/.test(JSON.stringify(r.d)), "email or phone in public list");
  r = await guest.get("/artisans/" + A.id); check("artisan", r.s === 200, r.s); check("artisan page keeps contact private", !/luxebeau\.ng|0803/.test(JSON.stringify(r.d)));
  const svc = (r.d.artisan || r.d).services[0].name;
  r = await guest.get(`/artisans/${A.id}/availability?service=${encodeURIComponent(svc)}&days=14`); check("availability", r.s === 200, r);
  const flat = (r.d.days || []).flatMap(d => (d.times || []).map(t => [d.date, t]));
  check("there are bookable times", flat.length > 6, r.d);
  r = await guest.get(`/reviews?target_type=product&target_id=${P.id}`); check("reviews", r.s === 200, r);
  r = await guest.get("/reviews"); check("reviews need a target", r.s === 400, r);
  r = await guest.get("/featured-ads/active"); check("active ads", r.s === 200, r);
  r = await guest.get("/featured-ads/pricing"); check("ad pricing", r.s === 200, r);

  // ── who is refused
  for (const [p, m, u] of [[guest, "GET", "/me/orders"], [guest, "POST", "/orders"], [guest, "GET", "/wallets/me"]]) { r = await p.call(m, u, m === "POST" ? {} : undefined); check("guest refused " + u, r.s === 401, r); }
  const AD = ["applications", "users", "products", "orders", "bookings", "escrows", "influencer/packages", "influencer-commissions", "reviews", "revenue", "promotions"];
  for (const u of AD) { r = await buyer.get("/admin/" + u); check("buyer refused admin " + u, r.s === 403, r); r = await seller.get("/admin/" + u); check("seller refused admin " + u, r.s === 403, r); r = await admin.get("/admin/" + u); check("admin " + u, r.s === 200, r); }
  for (const u of ["/me/products", "/me/sales", "/me/delivery-zones", "/me/influencer-packages", "/me/promotions", "/me/wallet/withdrawals", "/me/storefront"]) { r = await buyer.get(u); check("buyer refused " + u, r.s === 403, r); }

  // ── selling
  const prod = { name: "E2E Balm " + T, brand: "Adunni Organics", category: "Skincare", price: 500000, stock: 5, blurb: "x", details: ["a"], seller_id: buyer.user.id };
  r = await seller.post("/me/products", prod); check("create product", r.s === 201 || r.s === 200, r); const N = r.d?.product;
  check("cannot create for someone else", N?.seller_id === seller.user.id, N);
  r = await seller.post("/me/products", prod); check("same name twice still gets its own page", r.s < 300 && r.d.product.slug !== N.slug, r); const N2 = r.d?.product;
  for (const [n, b] of [["negative price", { price: -5 }], ["huge name", { name: "x".repeat(400) }], ["negative stock", { stock: -1 }], ["absurd price", { price: 9e17 }]]) { r = await seller.post("/me/products", { ...prod, ...b }); check("product refuses " + n, r.s === 400 && !/SQLSTATE|Key:|ERROR/.test(r.msg), r); }
  r = await seller.post("/me/products", { ...prod, name: "Bad img " + T, image_url: "javascript:alert(1)" }); check("product refuses a script as photo", r.s === 400, r);
  r = await seller.get("/me/products"); check("my products", r.s === 200, r.s);
  r = await seller.patch("/me/products/" + N.id, { ...prod, price: 600000 }); check("edit product", r.s === 200 && r.d.product.price === 600000, r);
  r = await seller.patch("/me/products/999999", prod); check("edit missing product", r.s === 404, r);
  sql(`update users set role='seller' where id='${newbie.user.id}'`); await newbie.login(mail1, "N3wPassw0rd!");
  r = await newbie.patch("/me/products/" + N.id, prod); check("cannot edit another seller's product", r.s === 404 || r.s === 403, r);
  r = await newbie.del("/me/products/" + N.id); check("cannot delete another seller's product", (r.s === 404 || r.s === 403) && sql(`select count(*) from products where id=${N.id}`) === "1", r);
  r = await seller.post("/me/delivery-zones", { zones: [{ city: "Lagos", fee_kobo: 150000 }, { city: "", fee_kobo: 300000 }] }); check("save delivery zones", r.s === 200, r);
  r = await seller.post("/me/delivery-zones", { zones: [{ city: "Lagos", fee_kobo: -1 }] }); check("negative delivery refused", r.s === 400, r);
  r = await seller.get("/me/delivery-zones"); check("delivery zones", r.s === 200 && r.d.zones.length === 2, r);

  // ── orders and money
  const items = [{ product_id: N.id, qty: 2 }];
  r = await buyer.post("/orders/quote", { items, city: "Lagos", pay_method: "card" }); check("quote", r.s === 200, r); const quote = r.d?.quote || r.d;
  const mk = (pm, it = items, key = uuid(), p = buyer) => p.post("/orders", { items: it, ...ship, pay_method: pm }, { "Idempotency-Key": key });
  const key = uuid(), s0 = stock(N.id);
  r = await mk("card", items, key); check("card order (from a browser, with its repeat-guard header)", r.s === 201 || r.s === 200, r);
  if (r.s === 0) { console.log("orders blocked in the browser; stopping order checks"); }
  const O1 = r.d?.order; check("charged what was quoted", O1?.total === quote.total, [O1?.total, quote]);
  r = await mk("card", items, key); check("same order sent twice makes one order", r.d?.order?.id === O1.id, r); check("stock taken once", stock(N.id) === s0 - 2, [s0, stock(N.id)]);
  r = await mk("card", [{ product_id: N.id, qty: 90 }]); check("cannot buy more than there is", r.s >= 400 && r.s < 500, r);
  r = await buyer.get("/orders/" + O1.id); check("my order", r.s === 200, r); r = await newbie.get("/orders/" + O1.id); check("others cannot see my order", r.s === 403 || r.s === 404, r); r = await buyer.get("/me/orders"); check("my orders", r.s === 200, r.s);
  const verify = (o, ref, p = buyer) => p.post(`/orders/${o.id}/verify`, { reference: ref });
  const paid = o => sql(`select payment_status from orders where id='${o.id}'`);
  r = await verify(O1, O1.id); check("not paid yet is not paid", r.s >= 400 && paid(O1) === "pending", r);
  await pay("/_set", { ref: O1.id, amount: O1.total - 100 }); r = await verify(O1, O1.id); check("short payment refused", paid(O1) !== "paid", r);
  await pay("/_set", { ref: O1.id, amount: O1.total }); r = await verify(O1, O1.id); check("real payment confirmed", r.s === 200 && paid(O1) === "paid", r);
  r = await mk("card"); const O2 = r.d.order; r = await verify(O2, O1.id); check("one payment cannot pay for two orders", paid(O2) !== "paid", r);
  const ps = o => ({ event: "charge.success", data: { reference: o.id, status: "success", amount: o.total, currency: "NGN" } });
  r = await hook("paystack", ps(O2), { "x-paystack-signature": "bad" }); check("forged webhook refused", r.s === 401 && paid(O2) === "pending", r);
  const holds = o => Number(sql(`select count(*) from escrows where reference='${o.id}' and kind='order'`));
  await Promise.all([1, 2, 3].map(() => hook("paystack", ps(O2)))); check("webhook delivered three times pays once", paid(O2) === "paid" && holds(O2) === 1, holds(O2));
  sql(`update products set stock=50 where id=${N.id}`);
  for (const [pv, pm, body] of [["flutterwave", "flutterwave", o => ({ event: "charge.completed", data: { tx_ref: o.id, status: "successful", amount: o.total / 100, currency: "NGN" } })], ["monnify", "monnify", o => ({ eventType: "SUCCESSFUL_TRANSACTION", eventData: { paymentReference: o.id, paymentStatus: "PAID", amountPaid: o.total / 100, currency: "NGN" } })], ["crypto", "crypto", o => ({ reference: o.id, tx_hash: "0x1", status: "confirmed", amount_kobo: o.total, currency: "NGN" })]]) {
    r = await mk(pm); const o = r.d?.order; check(pm + " order", !!o, r); if (!o) continue; r = await hook(pv, body(o), { x: "y" }); check(pv + " forged refused", r.s === 401, r); r = await hook(pv, body(o)); check(pv + " webhook pays", paid(o) === "paid", [r, paid(o)]);
  }
  r = await mk("card"); const OF = r.d.order; const sf = stock(N.id); await hook("paystack", { event: "charge.failed", data: { reference: OF.id, status: "failed", amount: OF.total, currency: "NGN" } }); check("failed payment recorded", paid(OF) === "failed", paid(OF));
  // wallet
  sql(`insert into wallets(user_id,balance,created_at,updated_at) values('${buyer.user.id}',0,now(),now()) on conflict do nothing`);
  sql(`update wallets set balance=0 where user_id='${buyer.user.id}'`); let st = stock(N.id);
  r = await mk("wallet"); check("empty wallet refused, stock kept", r.s >= 400 && r.s < 500 && stock(N.id) === st, r);
  const cost = Number(sql(`select total from orders where id='${O1.id}'`)); sql(`update wallets set balance=${cost} where user_id='${buyer.user.id}'`);
  const two = await Promise.all([mk("wallet"), mk("wallet")]); check("two wallet orders at once spend the money once", two.filter(x => x.s < 300).length === 1 && bal(buyer.user.id) >= 0, two.map(x => [x.s, x.msg]));
  const OW = two.find(x => x.s < 300).d.order;
  sql(`update wallets set balance=50000000 where user_id='${buyer.user.id}'`);
  r = await seller.get("/me/sales"); check("sales", r.s === 200, r.s);
  r = await newbie.patch("/me/sales/" + OW.id, { status: "shipped" }); check("others cannot ship my sale", r.s >= 400, r);
  for (const x of ["processing", "shipped", "delivered"]) { r = await seller.patch("/me/sales/" + OW.id, { status: x, tracking_note: "GIG 1" }); check("sale " + x, r.s === 200, r); }
  r = await buyer.get("/escrows"); check("my protected payments", r.s === 200 && r.d.buying.length > 0, r.s); const H = r.d.buying.find(e => e.reference === OW.id), H2 = r.d.buying.find(e => e.reference === O2.id), H1 = r.d.buying.find(e => e.reference === O1.id);
  r = await buyer.get("/escrows/" + H.id); check("one protected payment", r.s === 200, r); r = await newbie.get("/escrows/" + H.id); check("others cannot see it", r.s === 404, r);
  r = await newbie.post(`/escrows/${H.id}/release`); check("others cannot release it", r.s >= 400, r); r = await seller.post(`/escrows/${H.id}/release`); check("seller cannot release to self", r.s >= 400, r);
  let sb = bal(seller.user.id); const rel = await Promise.all([1, 2, 3].map(() => buyer.post(`/escrows/${H.id}/release`))); const gain = bal(seller.user.id) - sb;
  check("released once even if tapped three times", rel.filter(x => x.s === 200).length === 1 && gain > 0 && gain <= H.amount + 300000, [rel.map(x => x.s), gain, H.amount]);
  r = await buyer.post(`/escrows/${H2.id}/refund`); check("buyer cannot refund self", r.s >= 400, r);
  r = await buyer.post(`/escrows/${H2.id}/dispute`, { reason: "Never came" }); check("dispute", r.s === 200, r);
  let bb = bal(buyer.user.id), ss = stock(N.id); r = await admin.post(`/admin/escrows/${H2.id}/resolve`, { decision: "refund" }); check("admin refunds", r.s === 200, r); check("refund reaches the buyer", bal(buyer.user.id) > bb, [bb, bal(buyer.user.id)]); check("refunded, unshipped goods go back on sale", stock(N.id) === ss + 2, [ss, stock(N.id)]);
  r = await admin.post(`/admin/escrows/${H2.id}/resolve`, { decision: "release" }); check("cannot also release a refund", r.s >= 400, r);
  r = await seller.patch("/me/sales/" + O2.id, { status: "shipped" }); check("cannot ship a refunded order", r.s >= 400, r);
  r = await seller.post(`/escrows/${H1.id}/refund`); check("seller refunds", r.s === 200, r);
  // escrow links
  r = await seller.post("/escrows", { title: "Custom set", amount: 1000000, buyer_phone: "08030000001", buyer_name: "Ada" }); check("create payment link", r.s < 300, r); check("no database text shown", !/SQLSTATE|ERROR:/.test(r.msg || ""), r);
  const EL = r.d?.escrow;
  r = await seller.post("/escrows", { title: "x", amount: 1000000, buyer_phone: "0803", rail: "held" }); check("cannot pick an internal payment type", r.s === 400 || r.d?.escrow?.settlement_rail === "wallet", r);
  r = await seller.post("/escrows/" + (EL?.id || H.id) + "/fund"); check("seller cannot fund own link", r.s >= 400, r);

  // ── reviews
  r = await buyer.get("/me/reviewable"); check("reviewable", r.s === 200, r);
  r = await newbie.post("/reviews", { target_type: "product", target_id: String(N.id), rating: 5, body: "fake" }); check("cannot review what you did not buy", r.s === 403 || r.s === 400, r);
  r = await buyer.post("/reviews", { target_type: "product", target_id: String(N.id), rating: 4, body: "Lovely <b>" }); check("review", r.s < 300, r); r = await buyer.post("/reviews", { target_type: "product", target_id: String(N.id), rating: 1, body: "again" }); check("one review each", r.s === 409, r);
  r = await admin.get("/admin/reviews"); const RV = r.d.reviews[0]; r = await admin.patch("/admin/reviews/" + RV.id, { status: "hidden" }); check("hide review", r.s === 200, r);

  // ── bookings
  const bk = ([d, t], p = buyer) => p.post("/bookings", { artisan_id: A.id, service_name: svc, date: d, slot_time: t, service_type: "studio" }, { "Idempotency-Key": uuid() });
  const [s1] = flat; const nx = flat.filter(x => x[0] !== s1[0]); sql(`insert into wallets(user_id,balance,created_at,updated_at) values('${newbie.user.id}',50000000,now(),now()) on conflict(user_id) do update set balance=50000000`);
  const both = await Promise.all([bk(s1), bk(s1, newbie)]); check("one chair, two people: one booking", both.filter(x => x.s < 300).length === 1, both.map(x => [x.s, x.msg]));
  const win = both.findIndex(x => x.s < 300), who = [buyer, newbie][win], B1 = both[win]?.d.booking;
  r = await guest.get("/artisans/" + A.id); 
  r = await buyer.post("/bookings", { artisan_id: A.id, service_name: svc, date: "2020-01-01", slot_time: "10:00", service_type: "studio" }); check("no booking in the past", r.s >= 400 && r.s < 500, r);
  r = await artisan.get("/me/bookings"); check("artisan bookings", r.s === 200, r.s);
  r = await who.patch(`/bookings/${B1.id}/confirm`); check("client cannot confirm", r.s >= 400, r); r = await artisan.patch(`/bookings/${B1.id}/confirm`); check("confirm booking", r.s === 200, r);
  r = await artisan.patch(`/bookings/${B1.id}/complete`); check("cannot complete before it happens", r.s >= 400 && r.s < 500, r);
  const past = d => sql(`update bookings set booking_date=${`'${new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)}'`} where id='${d}'`);
  past(B1.id); r = await artisan.patch(`/bookings/${B1.id}/complete`); check("complete booking", r.s === 200, r);
  r = await bk(nx[0]); const B2 = r.d?.booking; check("second booking", !!B2, r); let b0 = bal(buyer.user.id); r = await newbie.post(`/bookings/${B2.id}/cancel`, { reason: "x" }); check("others cannot cancel", r.s >= 400, r); r = await buyer.post(`/bookings/${B2.id}/cancel`, { reason: "Sick" }); check("cancel booking", r.s === 200, r); check("early cancel refunds", bal(buyer.user.id) >= b0, [b0, bal(buyer.user.id)]);
  r = await bk(nx.find(x => x[0] !== nx[0][0])); const B3 = r.d?.booking; check("third booking", !!B3, r); await artisan.patch(`/bookings/${B3.id}/confirm`); past(B3.id); r = await artisan.patch(`/bookings/${B3.id}/no-show`); check("no-show", r.s === 200, r);
  // studio
  r = await artisan.get("/me/artisan"); check("my studio", r.s === 200, r);
  r = await artisan.get("/me/artisan/schedule"); check("schedule", r.s === 200, r); const sch = r.d;
  r = await artisan.put("/me/artisan/schedule", { weekly_hours: sch.weekly_hours, slot_minutes: sch.slot_minutes, days_off: sch.days_off || [] }); check("save schedule", r.s === 200, r);
  r = await artisan.put("/me/artisan/schedule", { weekly_hours: [{ weekday: 9, start: "20:00", end: "08:00" }], slot_minutes: 60, days_off: [] }); check("nonsense hours refused", r.s === 400, r);
  r = await artisan.get("/me/artisan/slots?days=14"); check("slots", r.s === 200, r);
  const sd = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10); r = await artisan.post("/me/artisan/slots", { date: sd, time: "06:10" }); check("add slot", r.s < 300, r); if (r.d?.slot) { const id = r.d.slot.id; r = await artisan.del("/me/artisan/slots/" + id); check("remove slot", r.s === 200, r); }
  r = await guest.get("/artisans/" + A.id); const sv = (r.d.artisan || r.d).services;
  r = await artisan.put("/me/artisan/services", { services: sv.map(x => ({ ...x, price: x.price / 100 })) }); check("save services", r.s === 200, r); r = await artisan.put("/me/artisan/services", { services: [{ name: "Free", duration_mins: -5, price: -1 }] }); check("bad services refused", r.s === 400, r);

  // ── messages
  r = await buyer.post("/me/messages", { recipient_id: seller.user.id, body: "Hello <script>" }); check("send message", r.s < 300, r);
  r = await seller.get("/me/conversations"); check("inbox", r.s === 200 && r.d.conversations.length > 0, r); const C = r.d.conversations[0];
  r = await seller.get(`/me/conversations/${encodeURIComponent(C.id)}/messages`); check("read thread", r.s === 200, r); r = await newbie.get(`/me/conversations/${encodeURIComponent(C.id)}/messages`); check("others cannot read thread", r.s === 403 || r.s === 404, r); r = await seller.post(`/me/conversations/${encodeURIComponent(C.id)}/read`); check("mark read", r.s === 200, r);
  r = await buyer.post("/me/messages", { recipient_id: buyer.user.id, body: "me" }); check("cannot message self", r.s === 400, r);
  hits.add("GET /me/messages/stream"); const live = seller.page.evaluate(async u => { const es = new EventSource(u, { withCredentials: true }); return new Promise(res => { const done = x => { es.close(); res(x); }; es.onmessage = e => done(e.data); for (const n of ["message", "conversation", "new_message", "update"]) es.addEventListener(n, e => done(n)); setTimeout(() => done(null), 6000); }); }, API + "/api/v1/me/messages/stream"); await sleep(900); await buyer.post("/me/messages", { recipient_id: seller.user.id, body: "ping" }); check("message arrives live", await live, "nothing arrived");

  // ── profile, ID, uploads
  r = await seller.patch("/me/profile/social", { bio: "Hi", social_handle: "adunni_" + T.slice(-5), website: "https://example.com" }); check("save public profile", r.s === 200, r); r = await seller.patch("/me/profile/social", { bio: "Hi", social_handle: "adunni_" + T.slice(-5), website: "javascript:alert(1)" }); check("script website refused", r.s === 400, r);
  r = await seller.get("/me/profile/social"); check("my public profile", r.s === 200, r); r = await guest.get("/profiles/adunni_" + T.slice(-5)); check("public profile, no contact details", r.s === 200 && !/@luxebeau/.test(JSON.stringify(r.d)), r);
  r = await seller.get("/me/kyc/kinds"); check("ID kinds", r.s === 200, r); r = await newbie.post("/me/kyc", { type: r.d.kinds[0].type || r.d.kinds[0], value: "12345678901" }); check("ID check without a provider never says verified", r.d?.kyc_status !== "verified", r);
  r = await seller.post("/me/uploads/image"); check("upload with no photo is refused (503 when storage is off)", r.s === 400 || r.s === 503, r); r = await buyer.post("/me/profile/avatar"); check("avatar the same", r.s === 400 || r.s === 503, r);

  // ── withdrawals
  r = await seller.get("/wallets/me"); check("wallet", r.s === 200, r); r = await seller.post("/me/wallet/resolve-account", { bank_code: "058", account_number: "0123456789" }); check("bank account lookup", r.s === 200, r); r = await seller.post("/me/wallet/resolve-account", { bank_code: "058", account_number: "0000000000" }); check("missing bank account", r.s >= 400 && r.s < 500, r);
  const wd = { amount: 100000, bank_code: "058", account_number: "0123456789", account_name: "TEST ACCOUNT" };
  sql(`update users set kyc_status='unverified' where id='${seller.user.id}'`); r = await seller.post("/me/wallet/withdraw", wd, { "Idempotency-Key": uuid() }); check("no payout before ID check", r.s >= 400 && r.s < 500, r);
  sql(`update users set kyc_status='verified' where id='${seller.user.id}'`); sql(`update wallets set balance=150000 where user_id='${seller.user.id}'`); const wk = uuid(); const w2 = await Promise.all([seller.post("/me/wallet/withdraw", wd, { "Idempotency-Key": wk }), seller.post("/me/wallet/withdraw", wd, { "Idempotency-Key": uuid() })]); check("two payouts at once cannot overdraw", w2.filter(x => x.s < 300).length === 1 && bal(seller.user.id) >= 0, [w2, bal(seller.user.id)]);
  r = await seller.get("/me/wallet/withdrawals"); check("withdrawals", r.s === 200, r);
  const ref = Object.keys(await pay("/_transfers")).pop(); const wb = bal(seller.user.id); for (let i = 0; i < 2; i++) await hook("paystack", { event: "transfer.failed", data: { reference: ref, status: "failed", amount: 100000, currency: "NGN" } }); check("failed payout comes back once", bal(seller.user.id) - wb >= 100000 && bal(seller.user.id) - wb < 200000, [wb, bal(seller.user.id)]);

  // ── ads
  const ad = { type: "product", target_id: String(P.id), title: "Boost", image_url: "https://res.cloudinary.com/x/a.jpg", link_url: "/shop/" + P.slug, plan: "7_days" };
  r = await seller.post("/me/promotions", ad); check("create ad", r.s < 300, r); const AD1 = r.d?.ad; r = await seller.post("/me/promotions", { ...ad, link_url: "javascript:alert(1)" }); check("ad refuses a script link", r.s === 400, r); r = await seller.post("/me/promotions", { ...ad, link_url: "https://evil.example/x" }); check("ad refuses an outside link", r.s === 400, r);
  sql(`update wallets set balance=600000 where user_id='${seller.user.id}'`); const pw = await Promise.all([1, 2].map(() => seller.post(`/me/promotions/${AD1.id}/pay-wallet`))); check("ad charged once", bal(seller.user.id) === 100000, [pw, bal(seller.user.id)]);
  r = await seller.get("/me/promotions"); check("my ads", r.s === 200, r.s); r = await guest.post(`/featured-ads/${AD1.id}/click`); check("ad click", r.s === 200, r); r = await guest.post("/featured-ads/nope/click"); check("bad ad click", r.s < 500, r); r = await admin.patch(`/admin/promotions/${AD1.id}/status`, { status: "paused" }); check("pause ad", r.s === 200, r);

  // ── storefront
  const h = "shop-" + T.slice(-6); sql(`delete from storefront_handle_histories where old_handle like 'shop-%' or new_handle like 'shop-%'`); sql(`delete from storefronts where handle like 'shop-%'`); // an address can only change every 90 days, so each run starts without one
  r = await seller.post("/me/storefront/check-handle", { handle: h }); check("name free (seller)", r.s === 200, r); r = await guest.post("/storefronts/check-handle", { handle: h }); check("name free (guest)", r.s === 200, r); r = await seller.post("/me/storefront/theme-preview", { base_hex: "#9B7EDE" }); check("colours", r.s === 200, r); r = await guest.post("/storefronts/theme-preview", { base_hex: "zzz" }); check("bad colour refused", r.s === 400, r);
  r = await seller.post("/me/storefront", { handle: h, template_id: "editorial", base_hex: "#9B7EDE", theme_variant: "true", bio: "Hi", live: true }); check("save storefront", r.s < 300, r); r = await seller.get("/me/storefront"); check("my storefront", r.s === 200, r.s); r = await guest.get("/storefronts/" + h); check("public storefront", r.s === 200, r); check("storefront keeps contact private", !/@luxebeau\.ng|0803/.test(JSON.stringify(r.d)), "email/phone exposed"); r = await newbie.post("/me/storefront", { handle: h, template_id: "editorial", base_hex: "#9B7EDE", theme_variant: "true", live: true }); check("name already taken", r.s >= 400 && r.s < 500, r);

  // ── influencers
  r = await seller.post("/me/influencer-packages", { slug: "inf-" + T, influencer_name: "Kemi", scope: "Two reels a month", commission_bps: 1000 }); check("influencer package", r.s < 300, r); const IP = r.d?.package || r.d?.influencer_package || r.d; const ip = "/me/influencer-packages/" + IP?.id;
  r = await seller.get(ip); check("one package", r.s === 200, r); r = await newbie.get(ip); check("others cannot see package", r.s === 403 || r.s === 404, r); r = await seller.patch(ip, { slug: "inf-" + T, influencer_name: "Kemi A", scope: "Two reels a month", commission_bps: 1200 }); check("edit package", r.s === 200, r); r = await seller.patch(ip + "/state", { state: "active" }); check("activate package", r.s === 200, r); r = await seller.get(ip + "/commissions"); check("commissions", r.s === 200, r);

  // ── joining and admin
  const m2 = `join.${T}@example.test`; const joiner = await open("joiner"); since = Date.now() - 50; await reg(joiner, "/auth/register", { name: "Joy Ade", email: m2, password: "Passw0rd!x" }); await reg(joiner, "/auth/verify-email", { email: m2, code: await mailCode(m2, since) });
  r = await joiner.post("/me/artisan-onboard", { specialty: "Nails", craft: "Nails", studio: "Joy Nails", price_from: 500000, location: "Lekki", city: "Lagos", area: "Lekki", service_mode: "studio", image_url: "javascript:x" }); check("artisan photo must be a real link", r.s === 400, r);
  r = await joiner.post("/me/artisan-onboard", { specialty: "Nails", craft: "Nails", studio: "Joy Nails", price_from: 500000, location: "Lekki", city: "Lagos", area: "Lekki", service_mode: "studio" }); check("join as artisan", r.s < 300, r);
  const s2 = await open("s2"), m3 = `sell.${T}@example.test`; since = Date.now() - 50; await reg(s2, "/auth/register", { name: "Sel Ler", email: m3, password: "Passw0rd!x" }); r = await reg(s2, "/auth/verify-email", { email: m3, code: await mailCode(m3, since) }); const S2 = r.d.user; r = await s2.post("/me/seller-onboard", { cac_number: "RC123456" }); check("join as seller", r.s < 300, r); await s2.login(m3, "Passw0rd!x");
  r = await s2.post("/me/products", { ...prod, name: "Pending " + T }); const PP = r.d?.product; if (PP) { sql("select 1"); r = await guest.get("/products/" + PP.id); check("unapproved seller's product is not on sale", r.s === 404 || r.s === 403, r); }
  r = await admin.get("/admin/users/" + S2.id); check("one user", r.s === 200, r); r = await admin.post(`/admin/users/${S2.id}/verify`, { cac_number: "RC123456" }); check("approve seller", r.s === 200, r); const quoteS2 = () => buyer.post("/orders/quote", { items: [{ product_id: PP.id, qty: 1 }], city: "Lagos", pay_method: "card" }); r = await quoteS2(); check("approved seller's product can be bought", r.s === 200, r);
  r = await admin.patch("/admin/users/" + S2.id, { status: "suspended" }); check("suspend", r.s === 200, r); r = await quoteS2(); check("suspended seller's product cannot be bought", r.s >= 400 && r.s < 500, r); r = await guest.get("/products?limit=50&search=" + encodeURIComponent("Pending " + T)); check("suspended seller's product is not listed", r.s === 200 && r.d.products.length === 0, r.d); r = await s2.get("/me/products"); check("suspended is locked out at once", r.s === 401 || r.s === 403, r);
  r = await admin.del("/admin/users/" + S2.id); check("delete an empty account", r.s === 200, r); r = await admin.del("/admin/users/" + buyer.user.id); check("cannot delete someone with money or orders", r.s === 409 || r.s === 400, r); r = await admin.del("/admin/users/" + admin.user.id); check("admin cannot delete self", r.s >= 400, r); r = await admin.patch("/admin/users/" + admin.user.id, { role: "buyer" }); check("admin cannot demote self", r.s >= 400, r);
  if (N2) { r = await admin.del("/admin/products/" + N2.id); check("admin removes product", r.s === 200, r); } r = await seller.del("/me/products/" + N.id); check("seller removes a product people bought", r.s === 200 || r.s === 409, r); r = await buyer.get("/orders/" + O1.id); check("old order still opens", r.s === 200, r);
  r = await buyer.post("/auth/logout"); check("logout", r.s === 200, r); r = await buyer.get("/auth/me"); check("signed out", r.s === 401, r);
  check("money never negative", sql("select count(*) from wallets where balance<0") === "0");

  // ── did we really call everything?
  const src = require("fs").readFileSync(__dirname + "/../../api-go/cmd/api/main.go", "utf8"); const pre = { v1: "", protected: "", adminGroup: "/admin", sellerGroup: "/me", artisanGroup: "/me/artisan", sfGroup: "/me/storefront", hooks: "/webhooks", r: "ROOT" };
  const routes = [...src.matchAll(/\b(v1|protected|adminGroup|sellerGroup|artisanGroup|sfGroup|hooks|r)\.(GET|POST|PATCH|PUT|DELETE)\("([^"]*)"/g)].map(m => [m[2], pre[m[1]] + m[3]]);
  const missed = routes.filter(([m, p]) => { const re = new RegExp("^" + m + " " + p.replace(/:\w+/g, "[^/]+") + "$"); return ![...hits].some(h => re.test(h)) && !/referrals|trust-links|claim|escrows\/:id\/(verify|delivered)/.test(p); }); // those five are in lifecycle.cjs check(`all ${routes.length} endpoints called`, missed.length === 0, missed.map(x => x.join(" ")));
  await browser.close(); L.finish("API");
})().catch(e => { console.error("CRASH", e); L.finish("API (stopped early)"); process.exit(2); });
