"use client";

import { useState } from "react";
import { FormDialog } from "@/components/dashboard/form-dialog";
import { FieldError } from "@/components/site/states";
import { Button } from "@/components/ui/button";
import { type CreateEscrowInput } from "@/lib/queries";
import { nairaToKobo } from "@/lib/withdrawals";

/* POST /escrows: the signed-in user is the payee. The API requires a buyer
   phone because link buyers have no account (escrow/service.go Create). */
export function EscrowLinkForm({ pending, onClose, onSubmit }: { pending: boolean; onClose: () => void; onSubmit: (i: CreateEscrowInput) => void }) {
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [city, setCity] = useState("");
  const [error, setError] = useState("");

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const kobo = nairaToKobo(amount);
    if (!title.trim()) return setError("Describe what you are selling.");
    if (!kobo) return setError("Enter an amount in naira, for example 40,000.");
    if (!/^0[789][01]\d{8}$/.test(buyerPhone.replace(/\s+/g, ""))) return setError("Enter the buyer's Nigerian phone number, for example 0803 123 4567.");
    setError("");
    onSubmit({
      title: title.trim(),
      amount: kobo,
      buyer_name: buyerName.trim() || undefined,
      buyer_phone: buyerPhone.replace(/\s+/g, ""),
      delivery_city: city.trim() || undefined,
    });
  };

  const field = (label: string, input: React.ReactNode) => (
    <label className="block">
      <span className="t-meta mb-1.5 block">{label}</span>
      {input}
    </label>
  );

  return (
    <FormDialog title="New trust link" onClose={onClose} className="max-w-md">
      <form onSubmit={submit} noValidate>
        <p className="mt-1 text-[14px] tracking-[-0.014em] text-muted">We hold the buyer&apos;s funds and release them to you once they confirm delivery.</p>
        <div className="mt-5 grid gap-4">
          {field("What are you selling?", <input value={title} onChange={e => setTitle(e.target.value)} className="lb-input h-11" placeholder="Bridal gele, 2 pieces" />)}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("Amount (₦)", <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" className="lb-input h-11" placeholder="40000" />)}
            {field("Delivery city", <input value={city} onChange={e => setCity(e.target.value)} className="lb-input h-11" placeholder="Abuja" />)}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("Buyer name", <input value={buyerName} onChange={e => setBuyerName(e.target.value)} className="lb-input h-11" placeholder="Amina" />)}
            {field("Buyer phone", <input value={buyerPhone} onChange={e => setBuyerPhone(e.target.value)} inputMode="tel" className="lb-input h-11" placeholder="0803 123 4567" />)}
          </div>
        </div>
        <FieldError>{error}</FieldError>
        <div className="mt-6 flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create link"}</Button>
        </div>
      </form>
    </FormDialog>
  );
}
