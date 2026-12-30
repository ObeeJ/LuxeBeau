import { canShop, homeFor, isPartner } from "@/lib/roles";
import Link from "next/link";
import { ArrowUpRight, CalendarDays, MapPin, Pencil, Phone, ShieldCheck, ShoppingBag } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatNaira } from "@/lib/format";

interface Props {
  user: { name: string; email: string; phone?: string | null; jurisdiction?: string | null; role: string };
  walletNGN?: number;
  walletLoading?: boolean;
  onEdit: () => void;
}

const ROLE: Record<string, string> = { buyer: "Shopper", seller: "Seller", artisan: "Artisan", admin: "Admin" };

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? "").join("") || "L";

/* The account at a glance: who you are, your balance, and the details still
   missing. Extra doors depend on the role: shoppers can become partners, admins
   get the admin centre. */
export function AccountOverview({ user, walletNGN, walletLoading, onEdit }: Props) {
  const details = [
    { icon: Phone, label: "Phone", value: user.phone, add: "Add your phone", why: "So riders can reach you" },
    { icon: MapPin, label: "State", value: user.jurisdiction, add: "Add your state", why: "For delivery prices near you" },
  ];
  const doors =
    user.role === "admin"
      ? [{ href: "/dashboard/admin", icon: ShieldCheck, title: "Admin centre", text: "Approvals, orders, users and revenue" }]
      : user.role === "buyer"
        ? [
            { href: "/partnership/seller", icon: ShoppingBag, title: "Sell on LuxeBeau", text: "Open a shop for your products" },
            { href: "/partnership/artisan", icon: CalendarDays, title: "Join as an artisan", text: "Take bookings for your craft" },
          ]
        : [{ href: homeFor(user.role), icon: ShoppingBag, title: `${ROLE[user.role] ?? "Your"} studio`, text: "Your orders, earnings and public page" }];

  return (
    <div className="space-y-3.5">
      <div className={canShop(user.role) ? "grid gap-3.5 md:grid-cols-[1.35fr_1fr]" : ""}>
        <div className="flex flex-col justify-between gap-6 rounded-[26px] bg-canvas p-5 sm:p-6">
          <div className="flex items-center gap-4">
            {/* Initials with the logo's second ring behind them. */}
            <span aria-hidden className="relative h-[68px] w-[76px] shrink-0">
              <span className="absolute right-0 top-0 h-[68px] w-[68px] rounded-full border-[5px] border-brand/25" />
              <span className="absolute left-0 top-0 flex h-[68px] w-[68px] items-center justify-center rounded-full bg-brand text-[24px] font-extrabold tracking-[-0.04em] text-surface">
                {initials(user.name)}
              </span>
            </span>
            <div className="min-w-0">
              <p className="break-words text-[22px] font-extrabold capitalize leading-[1.1] tracking-[-0.04em] text-ink sm:text-[26px]">{user.name}</p>
              <p className="mt-1 break-all text-[14px] tracking-[-0.014em] text-muted">{user.email}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="rounded-full bg-brand-wash px-3 py-1 text-[13px] font-semibold tracking-[-0.014em] text-brand-deep">{ROLE[user.role] ?? "Member"}</span>
            <Button variant="outline" size="sm" onClick={onEdit}><Pencil aria-hidden /> Edit profile</Button>
          </div>
        </div>

        {canShop(user.role) && <div className="relative flex min-h-[168px] flex-col justify-between overflow-hidden rounded-[26px] bg-brand p-5 text-surface sm:p-6">
          <span aria-hidden className="absolute -bottom-14 -right-6 h-40 w-40 rounded-full border-[16px] border-surface/15" />
          <span aria-hidden className="absolute -bottom-14 right-14 h-40 w-40 rounded-full border-[16px] border-surface/10" />
          <p className="relative text-[14px] font-semibold tracking-[-0.014em]">Wallet balance</p>
          <div className="relative">
            {walletLoading ? (
              <Skeleton className="h-10 w-32 bg-surface/25" />
            ) : (
              <p className="text-[36px] font-extrabold leading-none tracking-[-0.045em] tabular-nums">{walletNGN === undefined ? "Unavailable" : formatNaira(walletNGN)}</p>
            )}
            <p className="mt-2 max-w-[26ch] text-[13px] leading-snug tracking-[-0.014em] text-surface/85">{isPartner(user.role) ? "Your earnings and refunds land here." : "Refunds land here, ready for your next order."}</p>
          </div>
        </div>}
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2">
        {details.map(({ icon: Icon, label, value, add, why }) =>
          value ? (
            <div key={label} className="flex min-h-[76px] items-center gap-3.5 rounded-[22px] bg-canvas px-5 py-4">
              <Icon className="h-[22px] w-[22px] shrink-0 text-ink" aria-hidden />
              <div className="min-w-0 text-[14px] tracking-[-0.014em]">
                <p className="text-muted">{label}</p>
                <p className="break-words font-semibold text-ink">{value}</p>
              </div>
            </div>
          ) : (
            <button
              key={label}
              type="button"
              onClick={onEdit}
              className="lb-press group flex min-h-[76px] items-center gap-3.5 rounded-[22px] border-2 border-dashed border-brand/30 px-5 py-4 text-left hover:border-brand hover:bg-brand-wash/40"
            >
              <Icon className="h-[22px] w-[22px] shrink-0 text-brand" aria-hidden />
              <span className="min-w-0 text-[14px] tracking-[-0.014em]">
                <span className="block font-semibold text-brand-deep">{add}</span>
                <span className="block text-muted">{why}</span>
              </span>
            </button>
          ),
        )}
      </div>

      {doors.length > 0 && (
        <div className={doors.length > 1 ? "grid gap-3.5 sm:grid-cols-2" : ""}>
          {doors.map(({ href, icon: Icon, title, text }) => (
            <Link key={href} href={href} className="lb-press group flex min-h-[76px] items-center gap-3.5 rounded-[22px] bg-brand-wash px-5 py-4">
              <Icon className="h-6 w-6 shrink-0 text-brand-deep" aria-hidden />
              <span className="min-w-0 flex-1 tracking-[-0.014em]">
                <span className="block text-[15px] font-bold text-ink">{title}</span>
                <span className="block text-[13px] text-slate">{text}</span>
              </span>
              <ArrowUpRight className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
