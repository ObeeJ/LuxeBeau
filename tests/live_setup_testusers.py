"""Create tagged, pre-verified test accounts on the live API (lbtest_*@example.com).
Usage: SUPABASE_DATABASE_URL=... python3 live_setup_testusers.py [setup|cleanup]
Only ever touches rows whose email starts with 'lbtest_'.
"""
import os, subprocess, sys, time, json
import httpx

API = os.getenv("API", "https://luxebeau-api.onrender.com/api/v1")
DB = os.environ["SUPABASE_DATABASE_URL"]
PW = os.getenv("LB_TEST_PASSWORD", "LbTest!Load2026x")
H = {"X-LuxeBeau-Client": "loadtest"}
N = {"buyer": 12, "seller": 6, "artisan": 6}


def sql(q):
    r = subprocess.run(["psql", DB, "-At", "-c", q], capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(r.stderr)
    return r.stdout.strip()


def post(c, path, body, **kw):
    for _ in range(8):
        r = c.post(API + path, json=body, headers=H, **kw)
        if r.status_code == 429:
            time.sleep(2); continue
        return r
    return r


def cleanup():
    ids = "select id from users where email like 'lbtest\\_%@example.com'"
    for t, col in [("order_items", None)]:
        pass
    print(sql("select count(*) from users where email like 'lbtest\\_%@example.com'"), "test users present")


def setup():
    c = httpx.Client(timeout=30)
    accounts = []
    for role, n in N.items():
        for i in range(1, n + 1):
            email = f"lbtest_{role}{i}@example.com"
            r = post(c, "/auth/register", {"name": f"LB Test {role.title()} {i}", "email": email, "password": PW, "phone": f"0803000{i:04d}"})
            print(role, i, "register", r.status_code)
            time.sleep(1.1)
            accounts.append((role, email))
    sql("update users set email_verified=true where email like 'lbtest\\_%@example.com'")
    img = sql("select image_url from artisans where image_url like 'http%' limit 1")
    for role, email in accounts:
        if role == "buyer":
            continue
        r = post(c, "/auth/login", {"email": email, "password": PW})
        if r.status_code != 200:
            print(role, email, "login", r.status_code, r.text[:120]); continue
        tok = r.cookies.get("lb_at")
        auth = {"Authorization": f"Bearer {tok}"}
        if role == "seller":
            r = c.post(API + "/me/seller-onboard", json={"cac_number": "RC1234567"}, headers={**H, **auth})
        else:
            r = c.post(API + "/me/artisan-onboard", headers={**H, **auth}, json={
                "specialty": "Makeup", "craft": "Makeup Artist", "studio": "LB Test Studio", "price_from": 5000,
                "location": "Lagos", "city": "Lagos", "area": "Ikeja", "bio": "Load test artisan profile.",
                "service_mode": "studio", "image_url": img})
        print(role, email, "onboard", r.status_code, r.text[:160])
        time.sleep(1.1)
    sql("update users set verified=true where email like 'lbtest\\_%@example.com'")
    print(sql("select role||':'||count(*) from users where email like 'lbtest\\_%@example.com' group by role"))


if __name__ == "__main__":
    {"setup": setup, "cleanup": cleanup}[sys.argv[1] if len(sys.argv) > 1 else "setup"]()
