"use client";

import { useState } from "react";
import Link from "next/link";
import SiteShell, { Container } from "@/components/site/shell";
import { BackLink, Breadcrumbs } from "@/components/site/breadcrumbs";
import { ArrowRight, Check, ShieldCheck, Star, LayoutGrid } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { FALLBACK_PLANS, durationLabel, formatKobo, perDayNaira, savingPercent, useAdOffer, useAdPricing, type AdPlanId } from "@/lib/ads";
import { formatNaira } from "@/lib/format";
import { homeFor, isPartner } from "@/lib/roles";
import { useAuth } from "@/lib/store";
import { cn } from "@/lib/utils";

const FIT: Partial<Record<AdPlanId, string>> = {
  "7_days": "Try it once, or push a launch or a weekend sale.",
  "30_days": "Stay in view for a full month of shopping.",
  annual: "For established brands that want to be here all year.",
};

const STEPS = [
  { icon: LayoutGrid, title: "You choose what to show", text: "Your storefront, one product, or your services. Add a picture and a short line." },
  { icon: Star, title: "Brands take turns", text: "The spotlight sits right under the main banner. If several brands are running, each visit starts with a different one, so everyone gets a fair share." },
  { icon: ShieldCheck, title: "You see the real numbers", text: "Your studio counts a view only when your brand was the one on show, and every tap on it." },
];

const LAUNCH_FAQ = [
  ["Why is it free?", "We are new, and you are helping us start. We would rather you see what the spotlight does for you before you pay for anything."],
  ["What do you ask in return?", "Share your LuxeBeau link with your own customers. The more brands do it, the more shoppers everyone meets."],
  ["What happens after my week?", "It stops by itself, and the free week never needs a card. Your shop stays open, and your views and taps stay in your studio. To keep your ad up, pay ₦500 for each extra week. Renew early and you lose no days."],
  ["Will the price stay at ₦500?", "Until LuxeBeau has 1,000 members. After that our full ads programme opens, with longer plans. Any week you have already paid for runs to its end."],
  ["Who can have one?", "Sellers and artisans our team has approved, one free week per business."],
] as const;

const FAQ = [
  ["Who can advertise?", "Sellers and artisans our team has approved. If your account is ever paused, your ad stops showing too."],
  ["When does it start?", "As soon as your payment is confirmed. It runs for the number of days you chose, then stops. Nothing renews by itself."],
  ["Do you promise sales?", "No. We are a new marketplace and we would rather show you real numbers than make promises. Start with the shortest plan, look at your views and taps, then decide."],
] as const;

export default function AdvertiseContent() {
  const offer = useAdOffer();
  const pricing = useAdPricing();
  const user = useAuth(s => s.user);
  const plans = pricing.data?.length ? pricing.data : FALLBACK_PLANS;
  const [picked, setPicked] = useState<AdPlanId>("7_days");
  const plan = plans.find(p => p.id === picked) ?? plans[0];
  const staff = user?.role === "admin";
  const partner = isPartner(user?.role);
  const href = partner ? `${homeFor(user?.role)}?tab=promote&plan=${plan.id}` : "/partnership/seller";
  const paid = offer.data?.paidOpen === true;
  const full = offer.data?.paidOpen === false && offer.data.left === 0;

  return (
    <SiteShell>
      <Container className="max-w-[1040px] pb-16 pt-8 md:pt-14">
        <div className="mb-4">
          <BackLink href="/" label="Back to Home" className="sm:hidden" />
          <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Advertise" }]} className="hidden sm:block" />
        </div>
        <header className="max-w-[820px]">
          <h1 className="text-[40px] font-extrabold leading-[1] tracking-[-0.05em] sm:text-[60px]">
            Be the first brand <span className="text-brand">they see</span>
          </h1>
          <p className="mt-4 max-w-[620px] text-[17px] leading-relaxed tracking-[-0.015em] text-muted">
            One spotlight on our home page, right under the main banner. Shoppers tap it and land in your shop.
          </p>
        </header>

        {!paid && (
          <div className="lb-rise mt-10 flex flex-col gap-6 rounded-[32px] bg-brand p-6 text-surface shadow-glow sm:p-9 md:flex-row md:items-center md:justify-between">
            <div className="max-w-[560px]">
              <p className="text-[34px] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-[46px]">
                {full ? "A week in the spotlight for ₦500" : "Your first week is on us"}
              </p>
              <p className="mt-3 text-[16px] leading-relaxed text-surface/85">
                {full
                  ? "The ten free weeks are taken, but the starter price is open to every approved seller and artisan until we have 1,000 members."
                  : "Seven days in the spotlight, free, for the first ten approved businesses. No card needed. After that, keep it going for ₦500 a week."}
              </p>
              {offer.data && !full && (
                <div className="mt-5">
                  <div className="flex gap-1.5" aria-hidden>
                    {Array.from({ length: offer.data.spots }, (_, i) => (
                      <span key={i} className={cn("h-2 flex-1 rounded-full", i < offer.data.spots - offer.data.left ? "bg-surface" : "bg-surface/25")} />
                    ))}
                  </div>
                  <p className="mt-2 text-[14px] font-semibold">{offer.data.left} of {offer.data.spots} places left</p>
                </div>
              )}
            </div>
            {!staff && (
              <Button asChild size="lg" className="shrink-0 bg-surface text-brand hover:bg-brand-wash">
                <Link href={href}>{!partner ? "Open a shop" : full ? "Get a week for ₦500" : "Claim my free week"} <ArrowRight aria-hidden /></Link>
              </Button>
            )}
          </div>
        )}

        {paid && <>
        <fieldset className="mt-10">
          <legend className="t-sub mb-3 font-bold">How long would you like it?</legend>
          <div className="grid gap-3 md:grid-cols-3">
            {plans.map((p, i) => {
              const on = p.id === plan.id;
              const saving = savingPercent(p, plans);
              return (
                <label
                  key={p.id}
                  style={{ animationDelay: `${i * 70}ms` }}
                  className={cn(
                    "lb-rise relative flex cursor-pointer flex-col rounded-[28px] p-6 transition-all duration-200 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand",
                    on ? "bg-brand text-surface shadow-glow" : "bg-surface text-ink shadow-soft hover:-translate-y-0.5 hover:shadow-float",
                  )}
                >
                  <input type="radio" name="plan" value={p.id} checked={on} onChange={() => setPicked(p.id)} className="sr-only" />
                  <span className="flex h-7 items-center justify-between text-[16px] font-semibold">
                    {durationLabel(p.days)}
                    {on && <span className="lb-pop flex h-7 w-7 items-center justify-center rounded-full bg-surface text-brand"><Check className="h-4 w-4" aria-hidden /></span>}
                  </span>
                  <span className="mt-3 text-[38px] font-extrabold leading-none tabular-nums tracking-[-0.05em]">{formatKobo(p.amountKobo)}</span>
                  <span className={cn("mt-2 text-[14px] font-medium tabular-nums", on ? "text-surface/85" : "text-brand")}>
                    {formatNaira(perDayNaira(p))} a day{saving > 0 && `, ${saving}% less per day`}
                  </span>
                  <span className={cn("mt-4 text-[14px] leading-relaxed", on ? "text-surface/85" : "text-muted")}>{FIT[p.id]}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-5 flex flex-col gap-4 rounded-[28px] bg-surface p-5 shadow-soft sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <p className="text-[15px] text-muted" aria-live="polite">
            <strong className="text-[18px] text-ink">{formatKobo(plan.amountKobo)}</strong> once, for {durationLabel(plan.days)}. Nothing renews by itself.
          </p>
          {staff ? (
            <p className="text-[14px] text-muted">Staff accounts can&apos;t advertise.</p>
          ) : (
            <Button asChild size="lg">
              <Link href={href}>{partner ? "Create my ad" : "Open a shop to advertise"} <ArrowRight aria-hidden /></Link>
            </Button>
          )}
        </div>

        </>}

        <section className="mt-14" aria-label="How it works">
          <h2 className="text-[28px] font-extrabold tracking-[-0.04em]">How it works</h2>
          <ol className="mt-5 grid gap-6 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-wash text-brand"><Icon className="h-6 w-6" aria-hidden /></span>
                <h3 className="mt-3 text-[17px] font-bold tracking-[-0.02em]">{title}</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-muted">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="mt-14" aria-label="Good to know">
          <h2 className="text-[28px] font-extrabold tracking-[-0.04em]">Good to know</h2>
          <dl className="mt-4 divide-y divide-hairline">
            {(paid ? FAQ : LAUNCH_FAQ).map(([q, a]) => (
              <div key={q} className="grid gap-1.5 py-5 md:grid-cols-[260px_1fr] md:gap-8">
                <dt className="text-[16px] font-bold tracking-[-0.02em]">{q}</dt>
                <dd className="max-w-prose text-[15px] leading-relaxed text-muted">{a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </Container>
    </SiteShell>
  );
}
