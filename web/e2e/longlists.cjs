// Long lists load a part at a time, but nothing may go missing: the totals are the
// real totals, "Show more" reaches the last row, and earnings add up every job.
const { SITE, PW, check, finish, launch, sql, mailCode } = require("./lib.cjs");
const mail = r => ({ artisan: "tolu" }[r] || r) + "@luxebeau.ng";
const id = r => `(select id from users where email='${mail(r)}')`;
const count = q => Number(sql(`select count(*) from ${q}`));

async function signIn(page, role) {
  // Only staff get a code. Ageing old ones skips the one-minute wait between codes.
  if (role === "admin") sql("update email_otps set created_at = created_at - interval '2 hours'");
  const since = Date.now() - 50;
  await page.locator("#ap-email").fill(mail(role));
  await page.locator("#ap-password").fill(PW);
  const code = page.locator("#ap-code");
  // A press before the page is ready does nothing. Try again, as a person would.
  for (let i = 0; i < 6; i++) {
    await page.locator('form button[type="submit"]').click();
    const next = await Promise.any([page.waitForURL(/\/dashboard/, { timeout: 5000 }), code.waitFor({ timeout: 5000 })]).then(() => true, () => false);
    if (next) break;
  }
  if (await code.isVisible().catch(() => false)) {
    await code.fill(await mailCode(mail(role), since));
    await page.locator('form button[type="submit"]').click();
  }
  await page.waitForURL(/\/dashboard/, { timeout: 25000 });
}

function clear() {
  sql("delete from order_items where order_id like 'LL-%'");
  sql("delete from orders where id like 'LL-%'");
  sql("delete from bookings where service_name='Long list test'");
  sql("delete from users where email like 'longlist%'");
}
function fill() {
  clear();
  sql(`insert into orders(id,buyer_id,subtotal,delivery_fee,total,payment_method,payment_status,shipping_status,address,city,state,phone,created_at,updated_at)
    select 'LL-'||g,${id("buyer")},100000,0,100000,'card','paid','pending','1 Test','Lagos','Lagos','0800',now()-g*interval '1 hour',now() from generate_series(1,70) g`);
  sql(`insert into order_items(order_id,product_id,qty,price) select 'LL-'||g,(select min(id) from products where seller_id=${id("seller")}),1,100000 from generate_series(1,70) g`);
  sql(`insert into bookings(id,buyer_id,artisan_id,service_name,booking_date,booking_time,service_type,address,amount,status,created_at,updated_at)
    select gen_random_uuid(),${id("buyer")},(select id from artisans where user_id=${id("artisan")}),'Long list test',now()::date-1,'10:00','studio','',100000,'completed',now()-g*interval '1 minute',now() from generate_series(1,120) g`);
  // The oldest of all, and still waiting for an answer.
  sql(`insert into bookings(id,buyer_id,artisan_id,service_name,booking_date,booking_time,service_type,address,amount,status,created_at,updated_at)
    select gen_random_uuid(),${id("buyer")},(select id from artisans where user_id=${id("artisan")}),'Long list test',now()::date+9,'10:00','studio','',100000,'pending',now()-interval '300 days',now()`);
  sql(`insert into users(id,name,email,role,status,created_at,updated_at) select gen_random_uuid(),'Long List '||g,'longlist'||g||'@example.test','buyer','active',now(),now() from generate_series(1,60) g`);
}

(async () => {
  fill();
  const b = await launch();
  const start = async role => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none}"; document.head.append(s); }));
    const page = await ctx.newPage(), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("response", r => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto(SITE + "/signin", { waitUntil: "domcontentloaded" });
    await signIn(page, role);
    return { ctx, page, errors };
  };
  const go = (page, path) => page.goto(SITE + path, { waitUntil: "domcontentloaded" });
  const tab = (page, name) => page.getByRole("tab", { name }).click();
  const seen = (loc, ms = 15000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
  const fmt = n => n.toLocaleString("en-NG");
  /** Presses "Show more" until it is gone, then counts the rows. */
  async function showAll(page, rows, total, first, what) {
    check(`${what}: says ${first} of ${total}`, await seen(page.getByText(`Showing ${fmt(first)} of ${fmt(total)}`, { exact: true })));
    const more = page.getByRole("button", { name: "Show more" });
    for (let i = 0; i < 20 && await more.count(); i++) {
      const before = await rows.count();
      await more.click();
      await page.waitForFunction(() => ![...document.querySelectorAll("button")].some(x => x.textContent === "Loading…"), null, { timeout: 15000 });
      if (await rows.count() === before) await page.waitForTimeout(300);
    }
    check(`${what}: every row can be reached`, await rows.count() === total, `${await rows.count()} of ${total}`);
  }

  {
    const { ctx, page, errors } = await start("buyer");
    const orders = count(`orders where buyer_id=${id("buyer")}`), bookings = count(`bookings where buyer_id=${id("buyer")}`);
    await go(page, "/dashboard");
    check("buyer: the Orders tab shows the true total", await seen(page.getByRole("tab", { name: new RegExp(`^Orders\\D*${orders}$`) })));
    check("buyer: the Bookings tab shows the true total", await seen(page.getByRole("tab", { name: new RegExp(`^Bookings\\D*${bookings}$`) })));
    await showAll(page, page.getByRole("region", { name: "Orders" }).locator("ul > li"), orders, 50, "buyer orders");
    check("buyer: no errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await start("seller");
    const sales = count(`(select distinct order_id from order_items i join products p on p.id=i.product_id where p.seller_id=${id("seller")}) x`);
    await go(page, "/dashboard/seller");
    check("seller: the Orders tab shows the true total", await seen(page.getByRole("tab", { name: new RegExp(`^Orders\\D*${sales}$`) })));
    await tab(page, /^Orders/);
    await showAll(page, page.getByRole("region", { name: "Orders" }).locator("ul.divide-y > li"), sales, 50, "seller sales");
    check("seller: no errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await start("artisan");
    const mine = `bookings where artisan_id=(select id from artisans where user_id=${id("artisan")})`;
    const total = count(mine), done = count(`${mine} and status='completed'`), sum = Number(sql(`select sum(amount)/100 from ${mine} and status='completed'`));
    await go(page, "/dashboard/artisan");
    check("artisan: the oldest waiting request is on the first page", await seen(page.getByText("Waiting for you to confirm")));
    check("artisan: the Bookings tab shows the true total", await seen(page.getByRole("tab", { name: new RegExp(`^Bookings\\D*${total}$`) })));
    check(`artisan bookings: says 100 of ${total}`, await seen(page.getByText(`Showing 100 of ${total}`, { exact: true })));
    await tab(page, /^Earnings/);
    check("artisan: earnings add up every completed job", await seen(page.getByText("₦" + fmt(sum), { exact: true })), `want ₦${fmt(sum)}`);
    check("artisan: earnings count every completed job", await seen(page.getByText(String(done), { exact: true })), `want ${done}`);
    check("artisan: no errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await start("admin");
    const users = count("users"), waiting = count("users where role in ('seller','artisan') and not verified and status<>'suspended'");
    await go(page, "/dashboard/admin");
    check("admin: the user total is true", await seen(page.getByText(String(users), { exact: true })), `want ${users}`);
    check("admin: the order total is true", await seen(page.getByText(String(count("orders")), { exact: true })));
    check("admin: the waiting count is true", await seen(page.getByRole("tab", { name: new RegExp(`^Applications\\D*${waiting}$`) })), `want ${waiting}`);
    await tab(page, /^Users/);
    const rows = page.getByRole("region", { name: "Users" }).locator("tbody tr");
    if (users <= 1000) await showAll(page, rows, users, 50, "admin users");
    await page.getByPlaceholder("Name or email").fill("longlist60@");
    check("admin: search finds someone who isn't on the first page", await seen(page.getByText("longlist60@example.test")) && await rows.count() === 1);
    await tab(page, /^Orders/);
    check("admin: orders older than the first page can be reached", await seen(page.getByRole("button", { name: "Show more" })));
    check("admin: no errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  await b.close();
})().catch(e => check("the test finished", false, e.message)).finally(() => { clear(); finish("Long lists"); });
