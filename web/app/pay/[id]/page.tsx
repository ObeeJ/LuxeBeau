"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, ShieldCheck } from "@/components/icons";
import SiteShell, { Container } from "@/components/site/shell";
import { BackLink, Breadcrumbs } from "@/components/site/breadcrumbs";
import { FieldError, LoadError } from "@/components/site/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthModal } from "@/components/auth/auth-dialog";
import { ApiError, claimTrustLink, fetchTrustLink, verifyTrustLink } from "@/lib/api";
import { getFriendlyErrorMessage } from "@/lib/errors";
import { openPaystack } from "@/lib/paystack";
import { useFundEscrow, useWallet } from "@/lib/queries";
import { formatKoboNaira } from "@/lib/quote";
import { useAuth } from "@/lib/store";
import { useSignedInGate } from "@/lib/use-signed-in-gate";

const CLOSED: Record<string, string> = {
  released: "This payment is complete. The seller has been paid.",
  refunded: "This payment was refunded.",
  disputed: "This payment is on hold while our team looks into a problem.",
};

/* The page a buyer opens from a seller's trust link. */
export default function PayLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const user = useAuth(s => s.user);
  const showAuth = useAuthModal(s => s.show);
  const { gate, checking } = useSignedInGate();
  const wallet = useWallet(Boolean(user));
  const fund = useFundEscrow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastRef, setLastRef] = useState("");

  const q = useQuery({
    queryKey: ["trust-link", id],
    queryFn: () => fetchTrustLink(id),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    // While a payment is being confirmed, keep looking until the API says so.
    refetchInterval: query => (lastRef && query.state.data?.state === "pending" ? 5000 : false),
  });
  const link = q.data;

  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["trust-link", id] }),
    qc.invalidateQueries({ queryKey: ["me"] }),
  ]);

  const confirm = async (reference: string) => {
    setBusy(true);
    try {
      await verifyTrustLink(id, reference);
      setError("");
    } catch (e) {
      setError(getFriendlyErrorMessage(e, "We're still confirming your payment. Please don't pay again."));
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const pay = (method: "card" | "wallet") => async () => {
    setError("");
    setBusy(true);
    try {
      const claimed = await claimTrustLink(id);
      if (method === "wallet") {
        await fund.mutateAsync({ id });
        await refresh();
        return;
      }
      // Paystack won't reuse a reference, so each attempt gets its own ending.
      const reference = `${id}-${Date.now().toString(36)}`;
      const opened = await openPaystack({
        email: useAuth.getState().user?.email,
        amountKobo: claimed.amount + claimed.processing_fee,
        reference,
        onPaid: r => { setLastRef(r); void confirm(r); },
        onClose: () => {},
      });
      if (!opened) setError("We couldn't open the payment window. Check your connection and try again.");
    } catch (e) {
      setError(getFriendlyErrorMessage(e, "We couldn't start this payment. Please try again."));
      await refresh();
    } finally {
      setBusy(false);
    }
  };
  const start = (method: "card" | "wallet") =>
    gate(pay(method), () => showAuth("signin", undefined, "Sign in or create an account to pay. It lets you confirm delivery or get your money back."));

  if (q.isLoading) {
    return <SiteShell><Container className="pt-10"><Skeleton className="mx-auto h-80 max-w-md rounded-[32px] bg-surface" /></Container></SiteShell>;
  }
  if (!link) {
    const missing = q.error instanceof ApiError && q.error.status === 404;
    return (
      <SiteShell>
        <Container className="pt-10">
          <div className="mx-auto max-w-md rounded-[32px] bg-surface p-6 shadow-soft sm:p-8">
            <h1 className="t-display text-[22px]">Payment link</h1>
            {missing
              ? <p className="mt-2 text-[15px] text-muted">We couldn&apos;t find this payment link. Check it with the person who sent it.</p>
              : <LoadError onRetry={() => q.refetch()} message="We couldn't load this payment link." />}
          </div>
        </Container>
      </SiteShell>
    );
  }

  const total = link.amount + link.processing_fee;
  const canUseWallet = (wallet.data?.balanceKobo ?? 0) >= link.amount;
  const working = busy || checking;

  return (
    <SiteShell>
      <Container className="pt-10">
        <div className="mx-auto mb-4 max-w-md">
          <BackLink href="/" label="Back to LuxeBeau" className="sm:hidden" />
          <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Payment link" }]} className="hidden sm:block" />
        </div>
        <div className="mx-auto max-w-md rounded-[32px] bg-surface p-6 shadow-soft sm:p-8">
          <p className="text-[13px] font-medium text-muted">{link.seller} is asking for payment</p>
          <h1 className="t-display mt-1 break-words text-[22px]">{link.title}</h1>

          <dl className="mt-5 divide-y divide-hairline text-[14px] tabular-nums tracking-[-0.014em]">
            <div className="flex justify-between py-2.5"><dt className="text-muted">Price</dt><dd className="font-semibold">{formatKoboNaira(link.amount)}</dd></div>
            <div className="flex justify-between py-2.5"><dt className="text-muted">Card processing fee</dt><dd className="font-semibold">{formatKoboNaira(link.processing_fee)}</dd></div>
            {link.delivery_city && <div className="flex justify-between py-2.5"><dt className="text-muted">Delivery city</dt><dd className="font-semibold">{link.delivery_city}</dd></div>}
          </dl>

          {link.state === "funded" ? (
            <div className="mt-5" role="status">
              <p className="flex items-center gap-2 text-[16px] font-bold"><CheckCircle2 className="h-6 w-6 text-brand" aria-hidden /> Paid and held safely</p>
              <p className="mt-2 text-[14px] text-muted">{link.seller} is paid when the buyer confirms delivery, or 7 days after marking it delivered if nobody reports a problem.</p>
              <Button asChild className="mt-4 w-full"><Link href="/dashboard/escrow">See this payment</Link></Button>
            </div>
          ) : user?.role === "admin" ? (
            <p role="status" className="mt-5 rounded-2xl bg-brand-wash p-3 text-[13px] leading-snug text-brand-deep">
              Staff accounts review and settle disputes, so they cannot pay for orders or trust links. Sign in with a buyer account to pay.
            </p>
          ) : link.payable ? (
            <>
              <div className="mt-4 rounded-2xl bg-brand-wash p-3 text-[12px] text-brand-deep">
                <p className="flex items-center gap-1.5 font-bold"><ShieldCheck className="h-4 w-4 text-brand" aria-hidden /> LuxeBeau Trust Protection</p>
                <p className="mt-1 leading-tight">We hold your money until you confirm delivery. Once the seller marks it delivered, we email you and you have 7 days to report a problem before they are paid.</p>
              </div>
              {/* Paystack said this was paid, so offering to pay again would take the money twice. */}
              {!lastRef && (
                <Button onClick={() => start("card")} disabled={working} size="lg" className="mt-5 w-full">
                  {working && <Loader2 className="animate-spin" aria-hidden />} Pay {formatKoboNaira(total)}
                </Button>
              )}
              {canUseWallet && !lastRef && (
                <Button onClick={() => start("wallet")} disabled={working} variant="outline" size="lg" className="mt-2.5 w-full">
                  Pay {formatKoboNaira(link.amount)} from my wallet
                </Button>
              )}
              {lastRef && (
                <Button onClick={() => confirm(lastRef)} disabled={working} size="lg" className="mt-5 w-full">{working && <Loader2 className="animate-spin" aria-hidden />} Check my payment now</Button>
              )}
            </>
          ) : (
            <p className="mt-5 text-[15px] text-muted" role="status">{CLOSED[link.state] ?? "This seller isn't taking payments right now."}</p>
          )}
          <FieldError>{error}</FieldError>
        </div>
      </Container>
    </SiteShell>
  );
}
