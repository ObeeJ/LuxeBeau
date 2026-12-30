// Who may use what. Every route in main.go is tried by a guest, a shopper, a
// seller, an artisan and an admin, against the rules written out below (not
// read from the code). Then every dashboard page is opened by each of them.
const { SITE, check, finish, launch, sleep, Person, call, need, join, joinAdmin, artisanForm } = require("./people.cjs");
const ROLES = ["guest", "buyer", "seller", "artisan", "admin"];
const ANY = ["buyer", "seller", "artisan", "admin"];
// Staff look after the shop; they never buy, book, review or pay in it.
const CUSTOMERS = ["buyer", "seller", "artisan"];

const RULES = [
  [/ \/admin\//, ["admin"]],
  [/ \/me\/(products|sales|delivery-zones|influencer-packages)/, ["seller"]],
  [/ \/me\/artisan\/(services|schedule|slots)/, ["artisan"]],
  [/ \/me\/(uploads|promotions|storefront|wallet)/, ["seller", "artisan"]],
  [/^POST \/escrows$/, ["seller", "artisan"]],
  [/ \/bookings\/[^/]+\/(complete|no-show)/, ["artisan", "admin"]],
  [/^POST \/(bookings|orders|orders\/quote|reviews)$/, CUSTOMERS],
  [/^POST \/escrows\/[^/]+\/(claim|verify|fund)$/, CUSTOMERS],
  [/ \/(me|bookings|orders|reviews|escrows|wallets)(\/|$)/, ANY],
  [/^GET \/auth\/me$/, ANY],
];
const allowedFor = key => (key === "GET /reviews" ? ROLES : RULES.find(([re]) => re.test(key))?.[1] || ROLES);

(async () => {
  const browser = await launch(), T = Date.now().toString(36);
  const [guest, admin, buyer, seller, artisan] = await Promise.all([Person.open(browser, "guest"), joinAdmin(browser, "Rita Staff", `ra.${T}@example.test`),
    ...["Bola Buyer", "Sade Seller", "Amina Artisan"].map((n, i) => join(browser, n, `r${i}.${T}@example.test`))]);
  need(await call(seller, "POST", "/me/seller-onboard", { cac_number: "RC123456" }), "seller applies");
  need(await call(artisan, "POST", "/me/artisan-onboard", artisanForm("Role Studio " + T)), "artisan applies");
  const people = { guest, buyer, seller, artisan, admin };

  // ── the server
  const src = require("fs").readFileSync(__dirname + "/../../api-go/cmd/api/main.go", "utf8");
  const pre = { v1: "", protected: "", adminGroup: "/admin", sellerGroup: "/me", artisanGroup: "/me/artisan", sfGroup: "/me/storefront" };
  const routes = [...src.matchAll(/\b(v1|protected|adminGroup|sellerGroup|artisanGroup|sfGroup)\.(GET|POST|PATCH|PUT|DELETE)\("([^"]*)"/g)].map(m => [m[2], pre[m[1]] + m[3]])
    // An open stream never answers, and signing out would end the test.
    .filter(([, p]) => !["/me/messages/stream", "/auth/logout", "/me/seller-onboard", "/me/artisan-onboard"].includes(p));
  const NOBODY = "00000000-0000-0000-0000-00000000dead";
  let tried = 0;
  await Promise.all(ROLES.map(async role => {
    for (const [m, p] of routes) {
      const key = `${m} ${p}`, ok = allowedFor(key).includes(role);
      const r = await call(people[role], m, p.replace(/:\w+/g, NOBODY), m === "GET" || m === "DELETE" ? undefined : {});
      tried++;
      const refused = role === "guest" ? r.s === 401 : r.code === "FORBIDDEN" && /do not have access/.test(r.msg || "");
      // Sign-in routes answer 401 to an empty session; that isn't a role rule.
      if (ok) check(`${role} may ${key}`, !refused || p.startsWith("/auth/"), r); else check(`${role} may not ${key}`, refused, r);
      if (r.s >= 500 && r.s !== 503) check(`${role} ${key} does not crash`, false, r);
    }
  }));
  console.log(`${routes.length} routes, ${tried} attempts`);

  // ── the pages
  const TABS = { guest: ["Account", "Trust"], buyer: ["Account", "Trust", "Messages"], seller: ["Account", "Trust", "Messages", "Seller studio"], artisan: ["Account", "Trust", "Messages", "Artisan studio"], admin: ["Messages", "Admin"] };
  const HOME = { buyer: "/dashboard", seller: "/dashboard/seller", artisan: "/dashboard/artisan", admin: "/dashboard/admin" };
  const SEES = {
    "/dashboard": { guest: /Sign in to see/, buyer: /Hi, Bola/, seller: /Hi, Sade/, artisan: /Hi, Amina/, admin: /Hi, Rita/ },
    "/dashboard/seller": { guest: /Sign in with your seller/, buyer: /Register your business/, seller: /Awaiting approval/, artisan: /Register your business/, admin: /Staff accounts can't sell/ },
    "/dashboard/artisan": { guest: /Sign in with your artisan/, buyer: /Join LuxeBeau as an artisan/, seller: /changes your seller account/, artisan: /Your calendar is open/, admin: /This is a staff account/ },
    "/dashboard/admin": { guest: /Restricted/, buyer: /Restricted/, seller: /Restricted/, artisan: /Restricted/, admin: /Waiting for approval/ },
    "/dashboard/escrow": { guest: /Sign in to see payments/, buyer: /Nothing on hold/, seller: /No incoming payments/, artisan: /No incoming payments/, admin: /Nothing on hold/ },
    "/partnership/seller": { guest: /Sign in/, buyer: /Business registration/, seller: /You're set up to sell/, artisan: /changes your artisan account/, admin: /This is a staff account/ },
    "/partnership/artisan": { guest: /Sign in/, buyer: /Join LuxeBeau/, seller: /changes your seller account/, artisan: /Your artisan profile/, admin: /This is a staff account/ },
  };
  await Promise.all(ROLES.map(async role => {
    const page = people[role].page, errors = [];
    page.on("pageerror", e => errors.push(e.message.slice(0, 160)));
    await page.setViewportSize({ width: 1280, height: 850 });
    for (const [path, want] of Object.entries(SEES)) {
      await page.goto(SITE + path, { waitUntil: "domcontentloaded" });
      const seen = await page.getByText(want[role]).filter({ visible: true }).first().waitFor({ state: "visible", timeout: 25000 }).then(() => true, () => false);
      check(`${role} on ${path} sees ${want[role]}`, seen, page.url());
      if (path === "/dashboard") {
        const tabs = await page.getByRole("navigation", { name: "Dashboard" }).getByRole("link").allInnerTexts();
        check(`${role} has the right tabs`, JSON.stringify(tabs) === JSON.stringify(TABS[role]), tabs);
        if (HOME[role]) check(`${role}'s Account button goes to their own place`, await page.getByRole("link", { name: "Account", exact: true }).first().getAttribute("href") === HOME[role]);
      }
      if (path === "/dashboard/escrow") check(`${role} ${["seller", "artisan"].includes(role) ? "can" : "cannot"} start a trust link`, (await page.getByRole("button", { name: /New trust link/ }).count() > 0) === ["seller", "artisan"].includes(role));
    }
    await sleep(200);
    check(`${role}: no page errors`, errors.length === 0, errors);
  }));
  await browser.close();
  finish("Roles");
})().catch(e => { console.error("CRASH", e); finish("Roles (stopped early)"); process.exit(2); });
