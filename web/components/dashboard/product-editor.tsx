"use client";

import { useState } from "react";
import { FormDialog } from "@/components/dashboard/form-dialog";
import { ImageField } from "@/components/dashboard/image-field";
import { FieldError } from "@/components/site/states";
import { Button } from "@/components/ui/button";
import { type ApiProduct } from "@/lib/api";
import { CATEGORIES } from "@/lib/categories";
import { type SellerProductInput } from "@/lib/queries";
import { nairaToKobo } from "@/lib/withdrawals";

export function ProductEditor({
  initial,
  pending,
  onClose,
  onSubmit,
}: {
  initial?: ApiProduct;
  pending: boolean;
  onClose: () => void;
  onSubmit: (input: SellerProductInput, setError: (m: string) => void) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [brand, setBrand] = useState(initial?.brand ?? "");
  const [category, setCategory] = useState(initial?.category ?? CATEGORIES[0]);
  const [price, setPrice] = useState(initial ? String((initial.price ?? 0) / 100) : "");
  const [stock, setStock] = useState(initial ? String(initial.stock ?? 0) : "0");
  const [badge, setBadge] = useState(initial?.badge ?? "");
  const [blurb, setBlurb] = useState(initial?.blurb ?? "");
  const [details, setDetails] = useState((initial?.details ?? []).join("\n"));
  const [imageUrl, setImageUrl] = useState(initial?.image_url ?? "");
  const [error, setError] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const priceKobo = nairaToKobo(price);
    const stockNum = Number(stock || "0");
    if (!name.trim() || !brand.trim()) return setError("Enter a product name and brand.");
    if (!priceKobo) return setError("Enter a price in naira, for example 11,500.");
    if (!Number.isInteger(stockNum) || stockNum < 0) return setError("Stock must be a whole number, zero or more.");
    setError("");
    onSubmit(
      {
        name: name.trim(),
        brand: brand.trim(),
        category,
        price: priceKobo,
        stock: stockNum,
        stock_was: initial ? initial.stock ?? 0 : undefined,
        badge: badge.trim() || undefined,
        blurb: blurb.trim() || undefined,
        details: details.split("\n").map(d => d.trim()).filter(Boolean),
        image_url: imageUrl || undefined,
      },
      setError,
    );
  };

  const field = (label: string, control: React.ReactNode) => (
    <label className="block">
      <span className="t-meta mb-1.5 block font-normal">{label}</span>
      {control}
    </label>
  );

  return (
    <FormDialog title={initial ? "Edit product" : "Add product"} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="mt-5 grid gap-4">
          <ImageField label="Photo" value={imageUrl} onChange={setImageUrl} />
          {field("Product name", <input value={name} onChange={e => setName(e.target.value)} className="lb-input h-11" placeholder="Hibiscus Glow Toning Essence" />)}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("Brand", <input value={brand} onChange={e => setBrand(e.target.value)} className="lb-input h-11" placeholder="Adunni Organics" />)}
            {field("Category", (
              <select value={category} onChange={e => setCategory(e.target.value)} className="lb-input h-11">
                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {field("Price (₦)", <input value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal" className="lb-input h-11" placeholder="11500" />)}
            {field("Stock", <input value={stock} onChange={e => setStock(e.target.value)} inputMode="numeric" className="lb-input h-11" />)}
            <div className="col-span-2 sm:col-span-1">
              {field("Label (optional)", <input value={badge} onChange={e => setBadge(e.target.value)} className="lb-input h-11" placeholder="Bestseller" />)}
            </div>
          </div>
          {field("Short description", <textarea value={blurb} onChange={e => setBlurb(e.target.value)} rows={2} className="lb-input" />)}
          {field("Details, one per line", <textarea value={details} onChange={e => setDetails(e.target.value)} rows={3} className="lb-input" placeholder={"NAFDAC registered\nMade in Ibadan"} />)}
        </div>

        <FieldError>{error}</FieldError>
        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending}>{pending ? "Saving…" : initial ? "Save changes" : "Add product"}</Button>
        </div>
      </form>
    </FormDialog>
  );
}
