"use client";

import { ShowMore } from "@/components/dashboard/show-more";
import { useState } from "react";
import Link from "next/link";
import { PageHeader, Panel, RecordList, Tabs } from "@/components/dashboard/widgets";
import { ReviewPrompts } from "@/components/dashboard/review-prompts";
import { OrderRow } from "@/components/dashboard/order-row";
import EscrowCenter from "@/app/dashboard/escrow/page";
import { BookingRow } from "@/components/dashboard/booking-row";
import { EmptyState, LoadError } from "@/components/site/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { AccountOverview } from "@/components/dashboard/account-overview";
import { canShop } from "@/lib/roles";
import { useAuth } from "@/lib/store";
import { useMyBookings, useMyOrders, useUpdateProfile, useWallet } from "@/lib/queries";
import { lagosToday } from "@/lib/format";
import { type MyBooking, type MyOrder } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError } from "@/components/site/states";
import { NG_STATES } from "@/lib/data";

type Tab = "orders" | "bookings" | "trust" | "account";

function ListSkeleton() {
  return (
    <div className="space-y-2" role="status" aria-busy="true">
      {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14 w-full" />)}
    </div>
  );
}

const paymentLabel = (s: string) => (s === "paid" ? "Paid" : s === "failed" ? "Payment failed" : "Awaiting payment");
/* Orders can span sellers, so items ship separately. The order's own status
   is its slowest item; say so when some items are ahead. */
function orderProgress(o: MyOrder) {
  const moved = o.items.filter(i => i.stage === "shipped" || i.stage === "delivered").length;
  const partly = moved > 0 && moved < o.items.length;
  const status = partly ? "partly shipped" : o.shippingStatus === "pending" ? "processing" : o.shippingStatus;
  const notes = [partly ? `${moved} of ${o.items.length} items on the way` : "", o.trackingNote ? `Tracking: ${o.trackingNote}` : ""];
  return { status, subtitle: notes.filter(Boolean).join(" · ") };
}

function BookingGroup({ title, list }: { title: string; list: MyBooking[] }) {
  if (list.length === 0) return null;
  return (
    <Panel title={title}>
      <RecordList>
        {list.map(b => <BookingRow key={b.id} booking={b} viewer="client" />)}
      </RecordList>
    </Panel>
  );
}

export default function DashboardHome() {
  const user = useAuth(s => s.user);
  const status = useAuth(s => s.status);
  const [picked, setTab] = useState<Tab>("orders");
  // Staff only have their own details here: they never buy, book or hold money.
  const shopper = canShop(user?.role);
  const tab: Tab = shopper ? picked : "account";

  /* Partners shop too, so they keep this page for what they bought
     and booked. Signing in still takes them to their own studio first. */
  const enabled = Boolean(user) && shopper;
  const orders = useMyOrders(enabled);
  const bookings = useMyBookings(enabled, true);
  const wallet = useWallet(enabled);
  const updateProfile = useUpdateProfile();
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editState, setEditState] = useState("");
  const [editing, setEditing] = useState(false);
  const [profileError, setProfileError] = useState("");
  const updateUser = useAuth(s => s.updateUser);

  const startEdit = () => {
    setEditName(user?.name ?? "");
    setEditPhone(user?.phone ?? "");
    setEditState(user?.jurisdiction ?? "");
    setProfileError("");
    setEditing(true);
  };

  const saveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfile.mutate(
      { name: editName.trim() || undefined, phone: editPhone.trim() || undefined, jurisdiction: editState || undefined },
      {
        onSuccess: ({ user: u }) => { updateUser(u); setEditing(false); },
        onError: () => setProfileError("Couldn't save. Please try again."),
      },
    );
  };

  if (status === "loading") return <ListSkeleton />;

  if (!user) {
    return (
      <div className="mx-auto max-w-sm rounded-[28px] bg-surface p-6 text-center shadow-card sm:p-8">
        <h1 className="t-display">Your account</h1>
        <p className="mt-2 text-[16px] text-muted">Sign in to see your orders and bookings.</p>
        <Button asChild size="lg" className="mt-5"><Link href="/signin">Sign in</Link></Button>
      </div>
    );
  }

  const ordersList = orders.data ?? [];
  const bookingsList = bookings.data ?? [];
  const today = lagosToday();
  const upcoming = bookingsList.filter(b => b.date >= today && (b.status === "pending" || b.status === "confirmed"));
  const past = bookingsList.filter(b => !upcoming.includes(b));

  return (
    <div className="space-y-5">
      <PageHeader title={`Hi, ${user.name.split(" ")[0]}`} subtitle={user.email} />

      {shopper && <ReviewPrompts />}

      {shopper && <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "orders", label: "Orders", count: orders.total },
          { id: "bookings", label: "Bookings", count: bookings.total },
          { id: "trust", label: "Trust" },
          { id: "account", label: "Account" },
        ]}
      />}

      {tab === "orders" && (
        <Panel aria-label="Orders">
          {orders.isLoading ? (
            <ListSkeleton />
          ) : orders.isError ? (
            <LoadError onRetry={() => orders.refetch()} message="We couldn't load your orders." />
          ) : ordersList.length === 0 ? (
            <EmptyState art="parcel" title="No orders yet" action={<Button asChild><Link href="/shop">Start shopping</Link></Button>}>
              When you buy something, you can follow it here from payment to your door.
            </EmptyState>
          ) : (
            <>
            <RecordList>
              {ordersList.map(o => {
                const progress = orderProgress(o);
                return (
                  <OrderRow
                    key={o.id}
                    order={o}
                    status={progress.status}
                    subtitle={progress.subtitle || undefined}
                    paymentLabel={paymentLabel(o.paymentStatus)}
                  />
                );
              })}
            </RecordList>
            <ShowMore list={orders} />
            </>
          )}
        </Panel>
      )}

      {tab === "bookings" && (
        <div className="space-y-5">
          {bookings.isLoading ? (
            <Panel><ListSkeleton /></Panel>
          ) : bookings.isError ? (
            <Panel><LoadError onRetry={() => bookings.refetch()} message="We couldn't load your bookings." /></Panel>
          ) : bookingsList.length === 0 ? (
            <Panel>
              <EmptyState art="calendar" title="No bookings yet" action={<Button asChild><Link href="/services">Find an artisan</Link></Button>}>
                Pick an artisan and a time. Your appointments will wait for you here.
              </EmptyState>
            </Panel>
          ) : (
            <>
              <BookingGroup title="Upcoming" list={upcoming} />
              <BookingGroup title="Past" list={past} />
              <ShowMore list={bookings} />
            </>
          )}
        </div>
      )}

      {tab === "trust" && <EscrowCenter />}

      {tab === "account" && (
        <Panel aria-label="Account details">
          {editing ? (
            <form onSubmit={saveProfile} className="space-y-4">
              <div>
                <Label htmlFor="edit-name">Name</Label>
                <Input id="edit-name" value={editName} onChange={e => setEditName(e.target.value)} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="edit-phone">Phone</Label>
                <Input id="edit-phone" value={editPhone} onChange={e => setEditPhone(e.target.value)} placeholder="0803 123 4567" className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="edit-state">State</Label>
                <select id="edit-state" value={editState} onChange={e => setEditState(e.target.value)} className="lb-input mt-1.5 h-11">
                  <option value="">Select state</option>
                  {NG_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <FieldError>{profileError}</FieldError>
              <div className="flex gap-2">
                <Button type="submit" disabled={updateProfile.isPending} size="sm">Save</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <AccountOverview user={user} walletNGN={wallet.data?.balanceNGN} walletLoading={wallet.isLoading} onEdit={startEdit} />
          )}
        </Panel>
      )}
    </div>
  );
}
