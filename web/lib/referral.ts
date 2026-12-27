/* Remembers that a visitor came from an influencer's link, for 30 days (the same
   window the API uses). It holds a random code, nothing about the person. */
const KEY = "lb_ref";
const DAYS = 30;

export function saveReferral(token: string, now = Date.now()) {
  try { localStorage.setItem(KEY, JSON.stringify({ token, until: now + DAYS * 86_400_000 })); } catch { /* storage is off */ }
}

export function readReferral(now = Date.now()): string | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as { token?: unknown; until?: unknown } | null;
    if (typeof v?.token === "string" && typeof v.until === "number" && v.until > now) return v.token;
  } catch { /* unreadable: treat as none */ }
  return undefined;
}

/** "12-chioma-beauty" → { id: 12, slug: "chioma-beauty" } */
export function parseReferralCode(code: string): { id: number; slug: string } | null {
  const m = /^(\d{1,9})-([a-z0-9-]{3,80})$/.exec(code.toLowerCase());
  return m ? { id: Number(m[1]), slug: m[2] } : null;
}
