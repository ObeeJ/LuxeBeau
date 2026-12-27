"use client";

import { use, useEffect } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import SiteShell, { Container } from "@/components/site/shell";
import { apiFetch } from "@/lib/api";
import { parseReferralCode, readReferral, saveReferral } from "@/lib/referral";
import { brandSlug } from "@/lib/slug";

const visitSchema = z.object({ visit: z.object({ token: z.string(), handle: z.string(), brand: z.string() }) });

/* An influencer's link. Notes the visit, then sends the visitor to the shop. A
   dead link, or no connection, still lands them somewhere useful. */
export default function ReferralPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const router = useRouter();

  useEffect(() => {
    let live = true;
    const go = (to: string) => { if (live) router.replace(to); };
    const link = parseReferralCode(code);
    if (!link) { go("/shop"); return; }
    apiFetch("/referrals/visit", visitSchema, { method: "POST", body: { ...link, token: readReferral() ?? "" } })
      .then(({ visit }) => {
        saveReferral(visit.token);
        go(visit.handle ? `/s/${visit.handle}` : visit.brand ? `/store/${brandSlug(visit.brand)}` : "/shop");
      })
      .catch(() => go("/shop"));
    return () => { live = false; };
  }, [code, router]);

  return (
    <SiteShell>
      <Container className="flex min-h-[50vh] items-center justify-center">
        <h1 className="text-[16px] font-medium text-muted" role="status">Taking you to the shop…</h1>
      </Container>
    </SiteShell>
  );
}
