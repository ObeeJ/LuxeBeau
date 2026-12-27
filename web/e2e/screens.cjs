// Opens every screen as every kind of user on four widths, clicks every tab and
// filter, and reports errors, failed calls, sideways scrolling and dead links.
const L = require("./lib.cjs"); const { check, sql, SITE, API, Person } = L;
const WIDTHS = [375, 768, 1024, 1440];
const PUBLIC = ["/", "/shop", "/services", "/cart", "/messages", "/signin", "/register", "/forgot-password", "/reset-password", "/partnership/artisan", "/partnership/seller", "/buyer-protection", "/privacy", "/terms", "/dashboard", "/dashboard/seller", "/dashboard/artisan", "/dashboard/admin", "/dashboard/escrow", "/no-such-page", "/shop/no-such-thing", "/services/no-such-person", "/s/nobody-here", "/p/nobody-here", "/store/nobody-here"];
const only = process.argv[2];
(async () => {
  const browser = await L.launch();
  const slug = sql("select slug from products where stock>0 order by id limit 1"), order = sql("select id from orders where buyer_id='00000000-0000-0000-0000-000000000001' order by created_at desc limit 1");
  const shop = sql("select handle from storefronts where live order by id desc limit 1"), prof = sql("select social_handle from user_profiles where social_handle<>'' limit 1");
  const people = {
    guest: [null, [...PUBLIC, "/shop/" + slug, "/services/amaka-eze", "/store/adunni-organics", shop && "/s/" + shop, prof && "/p/" + prof].filter(Boolean)],
    buyer: ["buyer", ["/", "/dashboard", "/dashboard/escrow", "/messages", "/cart", order && "/dashboard/orders/" + order, "/partnership/seller", "/partnership/artisan", "/signin"].filter(Boolean)],
    seller: ["seller", ["/dashboard/seller", "/dashboard/escrow", "/messages", "/partnership/seller", "/dashboard/admin"]],
    artisan: ["amaka", ["/dashboard/artisan", "/dashboard/escrow", "/partnership/artisan"]],
    admin: ["admin", ["/dashboard/admin", "/dashboard"]],
  };
  const links = new Set();
  await Promise.all(Object.entries(people).filter(([r]) => !only || only.split(",").includes(r)).map(async ([role, [login, pages]]) => {
    const p = await Person.open(browser, role); if (login) { await p.login(login + "@luxebeau.ng"); await p.page.evaluate(() => localStorage.setItem("lb_session_hint", "1")); }
    const page = p.page; let where = "", bad = [];
    await page.route("**/*", r => { const h = new URL(r.request().url()).hostname; return ["localhost", "127.0.0.1"].includes(h) || r.request().url().startsWith("data:") ? r.continue() : r.abort(); });
    page.on("pageerror", e => bad.push("crash: " + e.message.slice(0, 160)));
    page.on("console", m => { if (m.type() === "error" && !/Failed to load resource|ERR_FAILED|favicon/.test(m.text())) bad.push("console: " + m.text().slice(0, 220)); });
    page.on("response", r => { const u = r.url(); if (r.status() >= 400 && u.startsWith(API) && !(r.status() === 401 && !login) && !/no-such|nobody-here/.test(where + u)) bad.push(r.status() + " " + r.request().method() + " " + u.replace(API, "")); });
    page.on("dialog", d => d.dismiss());
    const wide = async (label, w) => { const o = await page.evaluate(() => { const vw = document.documentElement.clientWidth; if (document.documentElement.scrollWidth <= vw + 1) return null; const e = [...document.querySelectorAll("body *")].filter(x => x.getBoundingClientRect().right > vw + 1).pop(); return document.documentElement.scrollWidth + ">" + vw + " " + (e?.className || e?.tagName); }); check(`${role} ${label} fits ${w}px`, !o, o); };
    for (const path of pages) {
      where = path; bad = []; await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(SITE + path, { waitUntil: "domcontentloaded", timeout: 60000 }); await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {}); 
      const st = await page.evaluate(() => ({ h1: document.querySelectorAll("h1").length, text: document.body.innerText.length, err: /application error|unhandled runtime|something went wrong/i.test(document.body.innerText), unnamed: [...document.querySelectorAll("button,a[href]")].filter(b => b.offsetParent && !(b.innerText.trim() || b.getAttribute("aria-label") || b.title || b.querySelector("img[alt]:not([alt=''])"))).map(b => b.outerHTML.slice(0, 120)), nolabel: [...document.querySelectorAll("input:not([type=hidden]):not([type=file]),select,textarea")].filter(i => i.offsetParent && !(i.labels?.length || i.getAttribute("aria-label") || i.getAttribute("aria-labelledby"))).map(i => i.outerHTML.slice(0, 140)), links: [...document.querySelectorAll("a[href^='/']")].map(a => a.getAttribute("href").split(/[?#]/)[0]) }));
      st.links.forEach(h => links.add(h));
      check(`${role} ${path} shows content`, st.text > 55 && !st.err, st); check(`${role} ${path} has one heading`, st.h1 === 1, st.h1); check(`${role} ${path} buttons have names`, !st.unnamed.length, st.unnamed); check(`${role} ${path} fields have labels`, !st.nolabel.length, st.nolabel);
      for (const w of WIDTHS) { await page.setViewportSize({ width: w, height: w < 700 ? 800 : 900 }); await page.waitForTimeout(40); await wide(path, w); }
      // tabs and filters
      const n = await page.locator("main [role=tab]:visible, main [role=tablist] button:visible").count();
      for (let i = 0; i < n; i++) { const t = page.locator("main [role=tab]:visible, main [role=tablist] button:visible").nth(i); const name = (await t.innerText().catch(() => "?")).replace(/\s+/g, " "); await t.click({ timeout: 4000 }).catch(e => check(`${role} ${path} tab ${name} clicks`, false, e.message.slice(0, 120))); await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
        check(`${role} ${path} tab ${name} loads`, !/we couldn't load|couldn’t load|could not load/i.test(await page.locator("main").innerText()), name);
        const nl = await page.evaluate(() => [...document.querySelectorAll("main input:not([type=hidden]):not([type=file]),main select,main textarea")].filter(i => i.offsetParent && !(i.labels?.length || i.getAttribute("aria-label") || i.getAttribute("aria-labelledby"))).map(i => i.outerHTML.slice(0, 140))); check(`${role} ${path} tab ${name} fields have labels`, !nl.length, nl);
        for (const w of [1440, 375]) { await page.setViewportSize({ width: w, height: 850 }); await page.waitForTimeout(40); await wide(path + " tab " + name, w); } }
      check(`${role} ${path} no errors`, !bad.length, [...new Set(bad)]);
    }
  }));
  // every inside link seen anywhere opens something real
  const list = [...links]; await Promise.all([0, 1, 2, 3].map(async k => { for (let i = k; i < list.length; i += 4) { const r = await fetch(SITE + list[i], { redirect: "follow" }).catch(e => ({ status: String(e) })); check("link " + list[i], r.status === 200, r.status); } }));
  await browser.close(); L.finish("Screens " + (only || "all"));
})().catch(e => { console.error("CRASH", e); L.finish("Screens (stopped early)"); process.exit(2); });
