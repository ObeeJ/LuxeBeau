"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  Naira,
  ShieldCheck,
  Megaphone,
} from "@/components/icons";
import { useFeaturedAds, useRecordAdClick } from "@/lib/queries";
import { type FeaturedAd } from "@/lib/api";
import { canJoin, isPartner } from "@/lib/roles";
import { useAuth } from "@/lib/store";
import { cn } from "@/lib/utils";

/* Shown while nobody has booked the spotlight: an open invitation, never a
   made-up brand. */
const OPEN_SPOT: FeaturedAd = {
  id: "open-spot",
  merchant_id: "",
  type: "storefront",
  target_id: "",
  title: "Your brand, right here",
  tagline: "This spotlight is open",
  description:
    "Sell on LuxeBeau and put your shop in front of everyone who lands on this page. Buyers pay safely, and you are paid when they confirm delivery.",
  badge: "",
  image_url: "/images/photos/facial-treatment.webp",
  link_url: "/partnership/seller",
  plan: "7_days",
  amount_kobo: 0,
  status: "active",
  clicks_count: 0,
  impressions_count: 0,
};

export function FeaturedSpotlight() {
  const { data: adsData } = useFeaturedAds(6);
  const clickMutation = useRecordAdClick();
  const role = useAuth(s => s.user?.role);

  const ads = adsData && adsData.length > 0 ? adsData : [OPEN_SPOT];
  const [currentIndex, setCurrentIndex] = useState(0);

  const activeAd = ads[currentIndex] || ads[0];

  const handleClick = (ad: FeaturedAd) => {
    if (ad.id && ad.id !== OPEN_SPOT.id) {
      clickMutation.mutate(ad.id);
    }
  };

  if (!activeAd) return null;

  const open = activeAd.id === OPEN_SPOT.id;
  const isStorefront = activeAd.type === "storefront";
  const displayImage =
    activeAd.image_url && !activeAd.image_url.startsWith("http")
      ? activeAd.image_url
      : isStorefront
      ? "/images/photos/facial-treatment.webp"
      : "/images/photos/skin-cream.webp";

  return (
    <section
      aria-label="Curated Merchant Spotlight"
      className="group relative isolate overflow-hidden rounded-[36px] border border-hairline/90 bg-surface p-7 sm:p-9 shadow-[0_16px_50px_rgba(42,11,72,0.06)] transition-all duration-300 hover:border-brand/35 hover:shadow-[0_20px_60px_rgba(138,31,199,0.12)]"
    >
      {/* Heatmap Attention Gradient Aura: Pure LuxeBeau brand purple depth */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand/5 blur-3xl transition-opacity duration-500 group-hover:bg-brand/10"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-brand-wash/40 blur-3xl transition-opacity duration-500 group-hover:bg-brand-wash/60"
      />

      {/* Top Editorial Row (Clean luxury header, no glowing dots or generic pills) */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 border-b border-hairline/70 pb-5">
        <div className="flex items-center gap-2.5 text-[12px] tracking-wide text-muted">
          <span className="font-bold uppercase tracking-[0.08em] text-brand">
            {open ? "Spotlight" : "Curated Spotlight"}
          </span>
          <span className="text-hairline font-light">/</span>
          <span className="font-semibold text-ink">
            {open ? "Open spot" : isStorefront ? "Featured shop" : "Featured product"}
          </span>
        </div>

        {/* Minimal tactile pagination indicator */}
        {ads.length > 1 && (
          <div className="flex items-center gap-3">
            <span className="text-[12px] font-semibold tracking-tight text-muted">
              0{currentIndex + 1} <span className="opacity-40">/</span> 0{ads.length}
            </span>
            <div className="flex items-center gap-1.5">
              {ads.map((ad, idx) => (
                <button
                  key={ad.id || idx}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  aria-label={`View featured item ${idx + 1}`}
                  className={cn(
                    "h-1.5 rounded-full transition-all duration-300 cursor-pointer",
                    idx === currentIndex
                      ? "w-6 bg-brand"
                      : "w-2 bg-hairline hover:bg-muted"
                  )}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Main Magazine Layout: High-contrast focal hierarchy */}
      <div className="relative z-10 mt-7 grid grid-cols-1 items-center gap-8 md:grid-cols-12 md:gap-10">
        {/* Left: Framed High-Res Visual Asset */}
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[26px] bg-canvas shadow-inner md:col-span-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={displayImage}
            alt={activeAd.title}
            className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-transparent" />
        </div>

        {/* Right: Editorial Typography & Magnetic CTA */}
        <div className="flex flex-col justify-between space-y-5 md:col-span-7">
          <div>
            <div className="flex items-center gap-2.5">
              <h3 className="text-[28px] font-extrabold leading-[1.04] tracking-[-0.04em] text-ink sm:text-[36px]">
                {activeAd.title}
              </h3>
              {!open && (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-brand" aria-label="Approved seller" />
              )}
            </div>

            {activeAd.tagline && (
              <p className="mt-2 text-[16px] font-medium tracking-[-0.015em] text-brand sm:text-[17px]">
                {activeAd.tagline}
              </p>
            )}

            {activeAd.description && (
              <p className="mt-3.5 text-[14px] leading-relaxed tracking-[-0.012em] text-muted sm:text-[15px]">
                {activeAd.description}
              </p>
            )}
          </div>

          {/* Value Badges: Editorial typography matching landing page escrow strip */}
          <div className="flex flex-wrap items-center gap-x-7 gap-y-2.5 border-t border-hairline/80 pt-4 text-[13px] text-muted">
            <span className="flex items-center gap-1.5 font-medium text-ink">
              <ShieldCheck className="h-4 w-4 text-brand" aria-hidden />
              100% Escrow Protected
            </span>
            <span className="flex items-center gap-1.5 font-medium text-ink">
              <BadgeCheck className="h-4 w-4 text-brand" aria-hidden />
              Approved sellers only
            </span>
            <span className="flex items-center gap-1.5 font-medium text-ink">
              <Naira className="h-4 w-4 text-brand" aria-hidden />
              Direct Naira Payout
            </span>
          </div>

          {/* Action row */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1.5">
            {(!open || canJoin(role) || isPartner(role)) && <Link
              href={open && isPartner(role) ? "/advertise" : activeAd.link_url}
              onClick={() => handleClick(activeAd)}
              className="lb-press inline-flex h-13 items-center gap-2 rounded-full bg-brand px-8 text-[15px] font-semibold text-surface shadow-glow hover:bg-brand-deep transition-all duration-200"
            >
              <span>{open ? (isPartner(role) ? "Claim this spot" : "Start selling") : isStorefront ? "Explore Storefront" : "Shop Featured Product"}</span>
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>}

            {(canJoin(role) || (isPartner(role) && !open)) && <Link
              href="/advertise"
              className="lb-press inline-flex h-13 items-center gap-2 rounded-full border border-hairline bg-surface px-6 text-[14px] font-semibold text-ink shadow-pill hover:bg-canvas transition-colors duration-150"
            >
              <Megaphone className="h-4 w-4 text-brand" aria-hidden />
              Feature your brand
            </Link>}
          </div>
        </div>
      </div>
    </section>
  );
}
