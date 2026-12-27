"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "@/components/icons";
import { Panel } from "@/components/dashboard/widgets";
import { FieldError } from "@/components/site/states";
import { Button } from "@/components/ui/button";
import { verifyOrderPayment } from "@/lib/api";
import { getFriendlyErrorMessage } from "@/lib/errors";
import { formatKoboNaira } from "@/lib/order-detail";
import { openPaystack } from "@/lib/paystack";
import { useAuth } from "@/lib/store";

/* Lets a shopper finish paying for a saved order, e.g. after the payment window
   was closed or never opened. Only the server decides that it is paid. */
export function PayOrder({ id, totalKobo }: { id: string; totalKobo: number }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<"" | "open" | "check">("");
  const [error, setError] = useState("");

  const confirm = async (reference?: string) => {
    setBusy("check");
    setError("");
    try {
      const o = await verifyOrderPayment(id, reference);
      if (o.paymentStatus !== "paid") setError("Paystack hasn't confirmed a payment for this order yet. If you have just paid, wait a minute and check again.");
    } catch (e) {
      setError(getFriendlyErrorMessage(e, "We couldn't confirm the payment yet. If you have paid, don't pay again: check again in a minute."));
    } finally {
      setBusy("");
      void qc.invalidateQueries();
    }
  };

  const pay = async () => {
    setBusy("open");
    setError("");
    const opened = await openPaystack({
      email: useAuth.getState().user?.email,
      amountKobo: totalKobo,
      reference: id,
      onPaid: reference => void confirm(reference),
      onClose: () => {},
    });
    setBusy(b => (b === "open" ? "" : b));
    if (!opened) setError("We couldn't open the payment window. Check your connection and try again. Your order is saved.");
  };

  return (
    <Panel title="Finish paying">
      <p className="text-[14px] tracking-[-0.014em] text-muted">Your order is saved but not paid yet. The seller starts once your payment is confirmed.</p>
      <div className="mt-4 flex flex-col gap-2.5">
        <Button size="lg" onClick={pay} disabled={busy !== ""}>
          {busy === "open" && <Loader2 className="animate-spin" aria-hidden />}
          Pay {formatKoboNaira(totalKobo)} now
        </Button>
        <Button variant="outline" onClick={() => confirm()} disabled={busy !== ""}>
          {busy === "check" && <Loader2 className="animate-spin" aria-hidden />}
          I have already paid
        </Button>
      </div>
      <div aria-live="polite"><FieldError>{error}</FieldError></div>
    </Panel>
  );
}
