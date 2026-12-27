// Real accounts made the way customers make them: register, read the emailed
// code, apply as a partner. The only database step is naming the first admin,
// which is also how it is done on the live site.
const L = require("./lib.cjs");
const { Person, sleep, sql, mailCode } = L;
const PASS = "Passw0rd!x";

/** Calls again when the server says "slow down", as every person shares one address here. */
async function call(p, method, path, body, headers) {
  let r;
  for (let i = 0; i < 25; i++) {
    r = await p.call(method, path, body, headers);
    if (r.s !== 429) return r;
    await sleep(700);
  }
  return r;
}
const need = (r, what) => { if (r.s < 200 || r.s > 299) throw new Error(`${what}: ${r.s} ${r.msg}`); return r.d; };

async function join(browser, name, email) {
  const p = await Person.open(browser, name);
  const since = Date.now() - 50;
  need(await call(p, "POST", "/auth/register", { name, email, password: PASS }), "register " + name);
  p.user = need(await call(p, "POST", "/auth/verify-email", { email, code: await mailCode(email, since) }), "verify " + name).user;
  p.email = email;
  await p.remember();
  return p;
}
async function joinAdmin(browser, name, email) {
  const p = await join(browser, name, email);
  sql(`update users set role='admin', verified=true where id='${p.user.id}'`);
  await p.login(email, PASS);
  return p;
}
const artisanForm = studio => ({ specialty: "Braids", craft: "Braider", studio, price_from: 8000, location: "Lekki, Lagos", city: "Lagos", area: "Lekki", service_mode: "studio" });

module.exports = { ...L, PASS, call, need, join, joinAdmin, artisanForm };
