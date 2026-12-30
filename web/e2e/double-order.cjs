// The internet drops just after "Place order" reaches us. The buyer sees an error
// and presses again. They must end up with one order, not two.
const { SITE, PW, check, finish, launch, sql } = require("./lib.cjs");
const orders = () => Number(sql("select count(*) from orders where buyer_id=(select id from users where email='buyer@luxebeau.ng')"));
const stock = () => Number(sql("select stock from products where slug='ose-dudu-honey-cleansing-bar'"));

(async () => {
  const b = await launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none}"; document.head.append(s); }));
  const page = await ctx.newPage();
  await page.route("**/js.paystack.co/**", r => r.abort());
  const go = p => page.goto(SITE + p, { waitUntil: "domcontentloaded" }).then(() => page.waitForLoadState("networkidle", { timeout: 7000 }).catch(() => {}));
  await go("/signin");
  await page.locator("#ap-email").fill("buyer@luxebeau.ng");
  await page.locator("#ap-password").fill(PW);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/dashboard/, { timeout: 25000 });
  sql("update products set stock=greatest(stock,30) where slug='ose-dudu-honey-cleansing-bar'");

  await go("/shop/ose-dudu-honey-cleansing-bar");
  await page.getByRole("button", { name: /add to bag/i }).first().click();
  await go("/cart");
  await page.getByRole("button", { name: "Checkout" }).first().click();
  for (const [k, v] of [["name", "Shola Test"], ["phone", "08031234567"], ["address", "12 Admiralty Way, near the bank"], ["city", "Lagos"]]) await page.locator("#" + k).fill(v);

  const before = orders(), had = stock();
  let calls = 0;
  await page.route("**/api/v1/orders", async r => {
    if (r.request().method() !== "POST") return r.continue();
    if (++calls > 1) return r.continue();
    await r.fetch(); // our server receives it and makes the order...
    await r.abort("connectionreset"); // ...but the answer never reaches the buyer
  });
  const place = page.getByRole("button", { name: /Place order · ₦/ });
  await place.click();
  check("the buyer is told it didn't go through", await page.getByText(/connection|try again/i).first().waitFor({ timeout: 9000 }).then(() => true, () => false));
  check("the first press really did make an order", orders() === before + 1, `${orders() - before}`);
  await place.click();
  const h1 = page.getByRole("heading", { name: /LB-/ });
  check("pressing again shows the order", await h1.waitFor({ timeout: 12000 }).then(() => true, () => false));
  check("both presses reached the server", calls === 2, String(calls));
  check("there is one order, not two", orders() === before + 1, `${orders() - before} orders`);
  check("stock was taken once", stock() === had - 1, `${had - stock()} taken`);
  await b.close();
})().catch(e => check("the test finished", false, e.message)).finally(() => finish("One order, not two"));
