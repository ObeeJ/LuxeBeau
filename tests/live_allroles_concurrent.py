"""All roles at once against the live API, using lbtest_* accounts (see live_setup_testusers.py).
Usage: python3 live_allroles_concurrent.py [duration_s]
"""
import asyncio, os, random, statistics, sys, time, json
from collections import defaultdict
from datetime import date, timedelta
import httpx

API = os.getenv("API", "https://luxebeau-api.onrender.com/api/v1")
PW = os.getenv("LB_TEST_PASSWORD", "LbTest!Load2026x")
DUR = int(sys.argv[1]) if len(sys.argv) > 1 else 120
M = int(sys.argv[2]) if len(sys.argv) > 2 else 1
G = int(sys.argv[3]) if len(sys.argv) > 3 else 20
N = {"buyer": 12, "seller": 6, "artisan": 6}
H = {"X-LuxeBeau-Client": "loadtest"}

stats = defaultdict(list)       # name -> [(status, ms)]
samples = {}                    # name -> first non-2xx body


async def call(c, name, method, path, token=None, **kw):
    h = dict(H)
    if token:
        h["Authorization"] = f"Bearer {token}"
    t = time.perf_counter()
    try:
        r = await c.request(method, API + path, headers=h, timeout=45, **kw)
        code = r.status_code
    except Exception as e:
        code, r = 0, None
        samples.setdefault(name + " EXC", repr(e)[:150])
    ms = (time.perf_counter() - t) * 1000
    stats[name].append((code, ms))
    if r is not None and code >= 400 and name not in samples:
        samples[name] = f"{code} {r.text[:160]}"
    return r


def j(r, *keys):
    try:
        d = r.json()
        for k in keys:
            d = d[k]
        return d
    except Exception:
        return None


async def login(_c, email):
    # separate client: a shared cookie jar would make every call act as the last user to log in
    async with httpx.AsyncClient() as c:
      for _ in range(30):
        r = await c.post(API + "/auth/login", json={"email": email, "password": PW}, headers=H, timeout=45)
        if r.status_code == 429:
            await asyncio.sleep(1.5); continue
        return r.cookies.get("lb_at") if r.status_code == 200 else None
      return None


async def main():
    lim = httpx.Limits(max_connections=200)
    async with httpx.AsyncClient(limits=lim, cookies=httpx.Cookies()) as c:
        c.cookies.jar.set_policy(__import__("http.cookiejar").cookiejar.DefaultCookiePolicy(allowed_domains=[]))
        tok = {}
        for role, n in N.items():
            for i in range(1, n + 1):
                e = f"lbtest_{role}{i}@example.com"
                tok[(role, i)] = await login(c, e)
        ok = sum(1 for v in tok.values() if v)
        print(f"logged in {ok}/{len(tok)} test accounts")
        if ok < len(tok):
            print("login failures:", [k for k, v in tok.items() if not v])

        # setup: artisans publish services + hours, sellers list products
        svc = "Bridal Glam Experience"
        for i in range(1, N["artisan"] + 1):
            t = tok[("artisan", i)]
            await call(c, "setup PUT artisan/services", "PUT", "/me/artisan/services", t, json={"services": [
                {"name": svc, "duration_mins": 60, "price": 45000, "description": "LBTEST service"}]})
            await call(c, "setup PUT artisan/schedule", "PUT", "/me/artisan/schedule", t, json={
                "weekly_hours": [{"weekday": d, "start": "09:00", "end": "18:00"} for d in range(1, 7)],
                "slot_minutes": 60, "days_off": [], "cancel_window_hours": 24})
        my_products = []
        for i in range(1, N["seller"] + 1):
            t = tok[("seller", i)]
            for k in range(2):
                r = await call(c, "setup POST me/products", "POST", "/me/products", t, json={
                    "name": f"LBTEST Serum {i}-{k}", "brand": f"LBTEST Brand {i}", "category": "Skincare",
                    "price": 1450000, "stock": 500, "blurb": "Load test product.", "details": ["LBTEST"]})
                pid = j(r, "data", "product", "id") if r is not None else None
                if pid:
                    my_products.append(pid)
        r = await call(c, "setup GET products", "GET", "/products?limit=50")
        live_products = [p["id"] for p in (j(r, "data", "products") or [])]
        r = await call(c, "setup GET artisans", "GET", "/artisans")
        arts = j(r, "data", "artisans") or []
        test_artisans = [a["id"] for a in arts if "LB Test" in json.dumps(a)]
        print(f"setup: my_products={len(my_products)} live_products={len(live_products)} artisans={len(arts)} test_artisans={len(test_artisans)}")
        pids = my_products + live_products
        booking_ids = []
        stats_setup = {k: v for k, v in stats.items() if k.startswith("setup")}
        for k in list(stats):
            if k.startswith("setup"):
                pass

        end = time.time() + DUR

        async def think(a, b):
            await asyncio.sleep(random.uniform(a, b))

        async def buyer(i):
            t = tok[("buyer", i)]
            while time.time() < end:
                x = random.random()
                if x < .25:
                    await call(c, "GET /products", "GET", "/products?limit=20")
                elif x < .4 and pids:
                    await call(c, "GET /products/:id", "GET", f"/products/{random.choice(pids)}")
                elif x < .5:
                    await call(c, "GET /artisans", "GET", "/artisans")
                elif x < .6:
                    await call(c, "GET /me/orders", "GET", "/me/orders", t)
                elif x < .68:
                    await call(c, "GET /wallets/me", "GET", "/wallets/me", t)
                elif x < .85 and pids:
                    r = await call(c, "POST /orders", "POST", "/orders", t, json={
                        "items": [{"product_id": random.choice(my_products or pids), "qty": 1}],
                        "address": "12 Balogun Street", "city": "Lagos", "state": "Lagos",
                        "phone": "08030000000", "pay_method": "card"})
                elif test_artisans:
                    aid = random.choice(test_artisans)
                    d = date.today() + timedelta(days=random.randint(2, 13))
                    r = await call(c, "POST /bookings", "POST", "/bookings", t, json={
                        "artisan_id": aid, "service_name": svc, "date": d.isoformat(),
                        "slot_time": random.choice(["09:00", "10:00", "11:00", "13:00", "15:00"]),
                        "service_type": "studio", "address": ""})
                    b = j(r, "data", "booking", "id") if r is not None else None
                    if b:
                        booking_ids.append(b)
                await think(1, 3)

        async def seller(i):
            t = tok[("seller", i)]
            while time.time() < end:
                name, path = random.choice([
                    ("GET /me/products", "/me/products"), ("GET /me/sales", "/me/sales"),
                    ("GET /wallets/me", "/wallets/me"), ("GET /me/delivery-zones", "/me/delivery-zones"),
                    ("GET /me/wallet/withdrawals", "/me/wallet/withdrawals")])
                await call(c, name, "GET", path, t)
                await think(1, 4)

        async def artisan(i):
            t = tok[("artisan", i)]
            while time.time() < end:
                x = random.random()
                if x < .2:
                    await call(c, "GET /me/artisan", "GET", "/me/artisan", t)
                elif x < .5:
                    await call(c, "GET /me/bookings", "GET", "/me/bookings", t)
                elif x < .65:
                    await call(c, "GET /me/artisan/schedule", "GET", "/me/artisan/schedule", t)
                elif x < .8:
                    await call(c, "GET /wallets/me", "GET", "/wallets/me", t)
                elif booking_ids:
                    await call(c, "PATCH /bookings/:id/confirm", "PATCH", f"/bookings/{random.choice(booking_ids)}/confirm", t)
                await think(1, 4)

        async def guest():
            while time.time() < end:
                await call(c, "GUEST /products", "GET", "/products?limit=20")
                await call(c, "GUEST /artisans", "GET", "/artisans")
                await think(.5, 2)

        t0 = time.time()
        jobs = [buyer(i) for i in range(1, N["buyer"] + 1) for _ in range(M)] + [seller(i) for i in range(1, N["seller"] + 1) for _ in range(M)] \
            + [artisan(i) for i in range(1, N["artisan"] + 1) for _ in range(M)] + [guest() for _ in range(G)]
        print(f"running {len(jobs)} concurrent users for {DUR}s (multiplier x%d, %d guests)" % (M, G) + f"")
        await asyncio.gather(*jobs)
        el = time.time() - t0

    tot = sum(len(v) for v in stats.values())
    bad = sum(1 for v in stats.values() for s, _ in v if s == 0 or s >= 500)
    print(f"\nTotal requests {tot} in {el:.0f}s = {tot/el:.1f} rps; 5xx/network errors: {bad}")
    print(f"{'endpoint':32} {'n':>5} {'2xx':>5} {'4xx':>5} {'5xx/err':>7} {'p50':>6} {'p95':>6} {'max':>6}")
    for name, v in sorted(stats.items()):
        ms = sorted(m for _, m in v)
        p = lambda q: ms[min(len(ms) - 1, int(q * len(ms)))]
        print(f"{name:32} {len(v):5} {sum(200<=s<300 for s,_ in v):5} {sum(400<=s<500 for s,_ in v):5} "
              f"{sum(s==0 or s>=500 for s,_ in v):7} {p(.5):6.0f} {p(.95):6.0f} {ms[-1]:6.0f}")
    print("\nfirst non-2xx sample per endpoint:")
    for k, v in samples.items():
        print(" ", k, "->", v)


asyncio.run(main())
