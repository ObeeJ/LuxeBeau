// Nothing from one account may show in another: not after switching accounts in
// the same tab, not in a second open tab, and no buttons meant for another role.
const { SITE, PW, check, finish, launch, sleep, sql, mailCode } = require("./lib.cjs");
const mail = r => ({ artisan: "tolu" }[r] || r) + "@luxebeau.ng";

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
const open = async (ctx, path) => { const p = await ctx.newPage(); await p.goto(SITE + path, { waitUntil: "domcontentloaded" }); return p; };
/** Leaves by clicking, never reloading: a reload would hide what the page still remembers. */
async function switchTo(page, role) {
  await page.getByRole("button", { name: "Sign out" }).filter({ visible: true }).first().click();
  await page.getByRole("link", { name: "Sign in", exact: true }).filter({ visible: true }).first().click();
  await page.locator("#ap-email").waitFor();
  await signIn(page, role);
}
const links = page => page.locator("a[href]").evaluateAll(a => a.filter(x => x.offsetParent).map(x => x.getAttribute("href")));

(async () => {
  const b = await launch();
  const session = async () => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    // The development badge sits on top of the sign-in button; customers never have it.
    await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none}"; document.head.append(s); }));
    return ctx;
  };
  const WALLET = "₦77,777";

  // ── 1. one tab: the buyer leaves, the seller signs in
  {
    const ctx = await session(), page = await open(ctx, "/signin");
    await page.evaluate(() => localStorage.setItem("lb_cart_v3", JSON.stringify({ state: { lines: [{ id: "6", slug: "x", name: "Buyer's own item", brand: "B", priceNGN: 100, tint: ["#fff", "#fff"], qty: 1 }] }, version: 0 })));
    await page.reload({ waitUntil: "domcontentloaded" });
    await signIn(page, "buyer");
    check("the bag filled before signing in is kept", await page.getByRole("link", { name: /^Bag, 1 item/ }).filter({ visible: true }).first().waitFor({ timeout: 8000 }).then(() => true, () => false));
    sql("update wallets set balance=7777700 where user_id=(select id from users where email='buyer@luxebeau.ng')");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: /^Account/ }).click();
    check("the buyer sees their own balance", await page.getByText(WALLET).first().waitFor({ timeout: 15000 }).then(() => true, () => false));
    // The seller's own answers are held back, so anything shown is left over.
    let hold = false;
    await page.route("**/api/v1/wallets/me", async r => { if (hold) await sleep(4000); await r.continue().catch(() => {}); });
    await page.getByRole("button", { name: "Sign out" }).filter({ visible: true }).first().click();
    await page.getByRole("link", { name: "Sign in", exact: true }).filter({ visible: true }).first().click();
    await page.locator("#ap-email").waitFor(); hold = true;
    await signIn(page, "seller");
    await page.getByRole("navigation", { name: "Dashboard" }).getByRole("link", { name: "Account" }).click();
    await page.getByRole("heading", { name: /^Hi, / }).waitFor({ timeout: 15000 });
    await page.getByRole("tab", { name: /^Account/ }).click();
    let leaked = false;
    for (let i = 0; i < 15 && !leaked; i++) { leaked = await page.getByText(WALLET).count() > 0; await sleep(150); }
    check("the seller never sees the buyer's balance", !leaked);
    check("the seller does not get the buyer's bag", await page.getByRole("link", { name: /^Bag, / }).count() === 0);
    await ctx.close();
  }

  // ── 2. two tabs: the account changes in one, the other must follow
  {
    const ctx = await session(), one = await open(ctx, "/signin");
    await signIn(one, "buyer");
    await one.getByRole("heading", { name: /^Hi, / }).waitFor({ timeout: 15000 });
    const buyer = await one.getByRole("heading", { name: /^Hi, / }).first().innerText();
    const two = await open(ctx, "/dashboard");
    await two.getByRole("heading", { name: /^Hi, / }).waitFor({ timeout: 15000 });
    await switchTo(two, "seller");
    const gone = await one.getByRole("heading", { name: buyer }).waitFor({ state: "hidden", timeout: 12000 }).then(() => true, () => false);
    check("the first tab stops showing the buyer", gone);
    check("the first tab shows the seller's menu", await one.getByRole("link", { name: "Seller studio" }).first().waitFor({ timeout: 12000 }).then(() => true, () => false));
    const loads = []; one.on("framenavigated", f => f === one.mainFrame() && loads.push(1)); await sleep(2500);
    check("the first tab settles and does not keep reloading", loads.length === 0, loads.length);
    await ctx.close();
  }

  // ── 3. each role only gets buttons meant for it
  const invite = h => /^\/partnership\//.test(h);
  const studio = { seller: "/dashboard/seller", artisan: "/dashboard/artisan", admin: "/dashboard/admin" };
  const people = [];
  for (const role of ["guest", "buyer", "seller", "artisan", "admin"]) {
    const ctx = await session(), page = await open(ctx, "/signin"), errors = [];
    page.on("pageerror", e => errors.push(e.message.slice(0, 200)));
    if (role !== "guest") await signIn(page, role);
    people.push({ role, ctx, page, errors });
  }
  await Promise.all(people.map(async ({ role, ctx, page, errors }) => {
    for (const path of ["/", "/shop", "/services", "/advertise"]) {
      await page.goto(SITE + path, { waitUntil: "domcontentloaded" });
      if (role !== "guest") await page.getByRole("link", { name: /^Your account/ }).filter({ visible: true }).first().waitFor({ timeout: 20000 });
      await page.getByText("Buyer protection").first().waitFor({ timeout: 20000 });
      await sleep(400);
      const all = await links(page), partners = [...new Set(all.filter(invite))];
      if (role === "guest" || role === "buyer") check(`${role} on ${path} is invited to join`, partners.length > 0, partners);
      else {
        check(`${role} on ${path} is not invited to join again`, partners.length === 0, partners);
        check(`${role} on ${path} can reach their own place`, all.includes(studio[role]));
      }
      check(`${role} on ${path} ${role === "admin" ? "has no" : "has a"} bag`, all.includes("/cart") === (role !== "admin"));
      if (path === "/shop") check(`${role} ${role === "admin" ? "cannot" : "can"} add to a bag`, (await page.getByRole("button", { name: /^Add .* to bag$/ }).count() > 0) === (role !== "admin"));
    }
    if (role === "admin") {
      await page.goto(SITE + "/dashboard", { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: /^Hi, / }).waitFor({ timeout: 15000 });
      check("staff account page has no shopping tabs", await page.getByRole("tab", { name: /^(Orders|Bookings|Trust)/ }).count() === 0);
    }
    check(`${role}: no page errors`, errors.length === 0, errors);
    await ctx.close();
  }));
  await b.close();
  finish("Bleed");
})().catch(e => { console.error("CRASH", e.message); finish("Bleed (stopped early)"); process.exit(2); });
