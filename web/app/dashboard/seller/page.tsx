"use client";

import { ShowMore } from "@/components/dashboard/show-more";
import { BusinessProfile } from "@/components/dashboard/business-profile";
import { brandSlug } from "@/lib/slug";
import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Plus, X } from "@/components/icons";
import { Figures, PageHeader, Panel, RecordList, StatusPill, Table, Tabs } from "@/components/dashboard/widgets";
import { Promote } from "@/components/dashboard/promote";
import { Withdraw } from "@/components/dashboard/withdraw";
import { DeliveryZones } from "@/components/dashboard/delivery-zones";
import { IdentityPanel } from "@/components/dashboard/identity";
import { PendingApproval } from "@/components/dashboard/pending-approval";
import { StorefrontEditor } from "@/components/dashboard/storefront-editor";
import { InfluencerPackages } from "@/components/dashboard/influencer";
import { SaleRow } from "@/components/dashboard/sale-row";
import { ProductEditor } from "@/components/dashboard/product-editor";
import { Photo } from "@/components/site/catalog";
import { EmptyState, FieldError, LoadError } from "@/components/site/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/store";
import {
  useCreateProduct,
  useDeleteProduct,
  useMyProducts,
  useMySales,
  useUpdateProduct,
  useWallet,
  type SellerProductInput,
} from "@/lib/queries";
import { type ApiProduct } from "@/lib/api";
import { formatNaira } from "@/lib/format";
import { getFriendlyErrorMessage } from "@/lib/errors";


type Editing = { mode: "new" } | { mode: "edit"; product: ApiProduct } | null;
type Tab = "products" | "orders" | "storefront" | "delivery" | "promote" | "withdraw" | "influencers" | "profile" | "verification";

/* A link such as ?tab=promote&plan=7_days opens that tab with the plan chosen. */
export default function SellerDashboardPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full rounded-[28px] bg-surface" />}>
      <SellerDashboard />
    </Suspense>
  );
}

function SellerDashboard() {
  const link = useSearchParams();
  const user = useAuth(s => s.user);
  const status = useAuth(s => s.status);
  const isSeller = user?.role === "seller";
  const enabled = Boolean(user) && isSeller;

  const productsQuery = useMyProducts(enabled);
  const salesQuery = useMySales(enabled);
  const wallet = useWallet(enabled);
  const createProduct = useCreateProduct();
  const updateProduct = useUpdateProduct();
  const deleteProduct = useDeleteProduct();

  const [tab, setTab] = useState<Tab>(() => (link.get("tab") === "promote" ? "promote" : "products"));
  const [editing, setEditing] = useState<Editing>(null);
  const [rowError, setRowError] = useState("");

  const products = useMemo(() => productsQuery.data ?? [], [productsQuery.data]);
  const sales = useMemo(() => salesQuery.data ?? [], [salesQuery.data]);

  if (status === "loading") return <Skeleton className="h-64 w-full rounded-[28px] bg-surface" />;

  if (!user || !isSeller) {
    return (
      <div className="mx-auto max-w-sm rounded-[28px] bg-surface p-6 text-center shadow-card sm:p-8">
        <h1 className="t-display">Seller studio</h1>
        <p className="mt-2 text-[16px] text-muted">
          {!user ? "Sign in with your seller account." : user.role === "admin" ? "Staff accounts can't sell. Use a separate seller account." : "Register your business to start selling."}
        </p>
        <Button asChild size="lg" className="mt-5">
          <Link href={!user ? "/signin" : user.role === "admin" ? "/dashboard/admin" : "/partnership/seller"}>{!user ? "Go to sign in" : user.role === "admin" ? "Open admin" : "Register as a seller"}</Link>
        </Button>
      </div>
    );
  }

  const remove = (p: ApiProduct) => {
    if (!window.confirm(`Remove "${p.name}" from your shop?`)) return;
    setRowError("");
    deleteProduct.mutate(p.id, {
      onError: e => setRowError(getFriendlyErrorMessage(e, "We couldn't remove this product.")),
    });
  };

  const submit = (input: SellerProductInput, setError: (m: string) => void) => {
    const onError = (e: unknown) => setError(getFriendlyErrorMessage(e, "We couldn't save this product. Check the fields and try again."));
    if (editing?.mode === "edit") {
      updateProduct.mutate({ id: editing.product.id, input }, { onSuccess: () => setEditing(null), onError });
    } else {
      createProduct.mutate(input, { onSuccess: () => setEditing(null), onError });
    }
  };

  const unitsInStock = products.reduce((s, p) => s + (p.stock ?? 0), 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Seller studio"
        subtitle={user.verified ? `${user.name} · Approved seller` : `${user.name} · Awaiting approval`}
        action={<Button onClick={() => setEditing({ mode: "new" })}><Plus aria-hidden /> Add product</Button>}
      />

      {!user.verified && user.role === "seller" && <PendingApproval kind="seller" />}

      <Figures
        items={[
          { label: "Products", value: String(products.length) },
          { label: "Units in stock", value: unitsInStock.toLocaleString("en-NG") },
          { label: "Orders", value: String(salesQuery.total ?? 0) },
          { label: "Wallet", value: wallet.data ? formatNaira(wallet.data.balanceNGN) : "—" },
        ]}
      />

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "products", label: "Products", count: products.length },
          { id: "orders", label: "Orders", count: salesQuery.total ?? 0 },
          { id: "storefront", label: "Storefront" },
          { id: "delivery", label: "Delivery" },
          { id: "promote", label: "Promote" },
          { id: "withdraw", label: "Withdraw" },
          { id: "influencers" as const, label: "Influencers" },
          { id: "profile", label: "Profile" },
          { id: "verification", label: "Verification" },
        ]}
      />

      {tab === "storefront" && (
        <StorefrontEditor role="seller" hasItems={products.length > 0} />
      )}

      {tab === "delivery" && <DeliveryZones />}
      {tab === "promote" && <Promote startPlan={link.get("plan") ?? undefined} />}
      {tab === "withdraw" && <Withdraw onVerify={() => setTab("verification")} />}
      {tab === "influencers" && <InfluencerPackages enabled={enabled} />}

      {tab === "profile" && (
        <BusinessProfile
          user={user}
          title={products[0]?.brand || user.name}
          publicHref={products[0] ? `/store/${brandSlug(products[0].brand)}` : undefined}
          editHref="/partnership/seller"
          stats={[
            { label: "Products", value: String(products.length) },
            { label: "Orders", value: String(salesQuery.total ?? 0) },
            { label: "Units in stock", value: unitsInStock.toLocaleString("en-NG") },
          ]}
        />
      )}

      {tab === "products" && (
        <Panel aria-label="Products">
          {productsQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : productsQuery.isError ? (
            <LoadError onRetry={() => productsQuery.refetch()} message="We couldn't load your products." />
          ) : products.length === 0 ? (
            <EmptyState art="shelf" title="Your shelf is ready" action={<Button onClick={() => setEditing({ mode: "new" })}>Add your first product</Button>}>
              Give it a name, a price and how many you have. Shoppers see it once your account is approved.
            </EmptyState>
          ) : (
            <>
              <Table head={["Product", "Category", "Price", "Stock", ""]} minWidth={620}>
                {products.map(p => (
                  <tr key={p.id}>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-3">
                        <div className="h-12 w-12 shrink-0">
                          <Photo src={p.image_url ?? undefined} alt={p.name} fallback="" sizes="sm" className="rounded-[12px]" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate">{p.name}</p>
                          <p className="text-[12px] text-muted">{p.brand}{p.image_url ? "" : " · No photo"}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-muted">{p.category}</td>
                    <td className="py-3 pr-4 tabular-nums">{formatNaira((p.price ?? 0) / 100)}</td>
                    <td className="py-3 pr-4 tabular-nums">{(p.stock ?? 0) === 0 ? <StatusPill status="Sold out" /> : p.stock}</td>
                    <td className="py-3 text-right">
                      <div className="inline-flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => setEditing({ mode: "edit", product: p })}>Edit</Button>
                        <Button size="sm" variant="ghost" onClick={() => remove(p)} aria-label={`Remove ${p.name}`}>Remove</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </Table>
              <FieldError>{rowError}</FieldError>
            </>
          )}
        </Panel>
      )}

      {tab === "orders" && (
        <Panel aria-label="Orders">
          {salesQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : salesQuery.isError ? (
            <LoadError onRetry={() => salesQuery.refetch()} message="We couldn't load your orders." />
          ) : sales.length === 0 ? (
            <EmptyState art="parcel" title="No orders yet" action={products.length === 0 ? <Button onClick={() => setTab("products")}>Add a product</Button> : <Button variant="outline" onClick={() => setTab("storefront")}>Set up your storefront</Button>}>
              We email you when someone buys, and the order appears here ready to send.
            </EmptyState>
          ) : (
            <>
              <RecordList>
                {sales.map(o => <SaleRow key={o.id} order={o} />)}
              </RecordList>
              <ShowMore list={salesQuery} />
            </>
          )}
        </Panel>
      )}

      {tab === "verification" && <IdentityPanel />}

      {editing && (
        <ProductEditor
          initial={editing.mode === "edit" ? editing.product : undefined}
          pending={createProduct.isPending || updateProduct.isPending}
          onClose={() => setEditing(null)}
          onSubmit={submit}
        />
      )}
    </div>
  );
}
