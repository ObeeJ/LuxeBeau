// The free launch week, from the advert page to the home page. Needs an empty
// database and an API started without ADS_PAID_OPEN.
const { SITE, check, finish, launch, sleep, sql, Person, call, need, join, joinAdmin } = require("./people.cjs");
(async () => {
  const b = await launch(), T = Date.now().toString(36), errors = [];
  const [admin, ada, guest] = await Promise.all([joinAdmin(b, "Grace Staff", `st.${T}@example.test`), join(b, "Ada Seller", `ada.${T}@example.test`), Person.open(b, "guest")]);
  for (const p of [ada, guest]) { p.page.on("pageerror", e => errors.push(e.message.slice(0, 160))); await p.page.setViewportSize({ width: 390, height: 844 }); }
  need(await call(ada, "POST", "/me/seller-onboard", { cac_number: "RC123456" }), "apply");
  const soap = need(await call(ada, "POST", "/me/products", { name: "Black soap " + T, brand: "Ada", price: 500000, category: "Skincare", stock: 5 }), "product").product;
  const seen = (p, t) => p.page.getByText(t).filter({ visible: true }).first().waitFor({ timeout: 20000 }).then(() => true, () => false);
  await guest.page.goto(SITE + "/"); await guest.page.getByRole("link", { name: "Feature your brand" }).first().click(); await guest.page.waitForURL(/advertise/);
  check("the offer is plain: free, then ₦500 a week", await seen(guest, "10 of 10 places left") && /keep it going for ₦500 a week/.test(await guest.page.locator("main").innerText()) && !/₦5,000|₦15,000/.test(await guest.page.locator("main").innerText()));
  if (process.env.OUT) { await sleep(800); await guest.page.screenshot({ path: process.env.OUT + "/launch-m.png" }); }
  await guest.page.getByRole("link", { name: /Open a shop/ }).click(); await guest.page.waitForURL(/partnership\/seller/); check("a visitor is taken to open a shop", true);
  const form = async () => { await ada.page.goto(SITE + "/advertise"); await ada.page.getByRole("link", { name: /Claim my free week/ }).click(); await seen(ada, "Start my free week"); await ada.page.getByLabel("What to promote").selectOption("product"); await ada.page.getByLabel("Product id or slug").fill(soap.slug); await ada.page.getByLabel("Title", { exact: true }).fill("Soap " + T); await ada.page.getByLabel("Or paste an image link").fill("https://example.com/a.jpg"); await ada.page.getByRole("button", { name: "Start my free week" }).click(); };
  await form(); check("an unapproved seller is told why not", await seen(ada, /must be approved/));
  need(await call(admin, "POST", `/admin/users/${ada.user.id}/verify`, { cac_number: "RC123456" }), "approve");
  await form(); check("it goes live at once", await seen(ada, /You're on the home page/)); check("next is ₦500 a week, not another free one", await seen(ada, /Keep it up for ₦500 a week/) && await seen(ada, "Pay ₦500 with card") && !(await ada.page.getByRole("button", { name: /Start my free/ }).count()));
  if (process.env.OUT) { await sleep(800); await ada.page.screenshot({ path: process.env.OUT + "/launch-s.png", fullPage: true }); }
  const again = await call(ada, "POST", "/me/promotions", { type: "product", target_id: soap.slug, title: "x", image_url: "/a.webp", plan: "launch" }); check("the server refuses a second one", again.s === 409, again);
  const paid = await call(ada, "POST", "/me/promotions", { type: "product", target_id: soap.slug, title: "x", image_url: "/a.webp", plan: "7_days" }); check("the server refuses paid ads for now", paid.s === 409, paid);
  const views = () => Number(sql("select coalesce(sum(impressions_count),0) from featured_ads")), before = views();
  await guest.page.goto(SITE + "/"); check("shoppers see it", await seen(guest, "Soap " + T)); await sleep(500); check("one visit is one view", views() === before + 1, [before, views()]);
  await guest.page.getByRole("link", { name: /Shop Featured Product/ }).click(); await guest.page.waitForURL(/\/shop\//); check("it leads to the product", await seen(guest, soap.name)); await sleep(500); check("the tap is counted", sql("select sum(clicks_count) from featured_ads") === "1");
  // Renewing early: paid from the wallet, one unpaid ad at most, no days lost.
  sql(`update wallets set balance=balance+100000 where user_id='${ada.user.id}'`); await ada.page.reload(); await ada.page.getByRole("button", { name: /Pay with wallet/ }).click();
  check("the extra week is paid and queued", await seen(ada, /Your extra week starts when this one ends/) && await seen(ada, /Paid, starts next/));
  check("it follows on exactly, for ₦500", sql("select count(*) from featured_ads w join featured_ads f on f.plan='launch' and w.starts_at=f.expires_at and w.expires_at=f.expires_at+interval '7 days' where w.plan='weekly' and w.status='active' and w.amount_kobo=50000") === "1");
  check("the wallet paid ₦500, LuxeBeau got it", sql(`select balance from wallets where user_id='${ada.user.id}'`) === "50000" && sql("select sum(amount) from ledger_entries where type='ad'") === "50000");
  if (process.env.OUT) { await sleep(500); await ada.page.screenshot({ path: process.env.OUT + "/launch-r.png", fullPage: true }); }
  check("no page errors", !errors.length, errors); await b.close(); finish("Launch week");
})().catch(e => { console.error("CRASH", e.message.slice(0, 500)); finish("Launch week (stopped early)"); process.exit(2); });
