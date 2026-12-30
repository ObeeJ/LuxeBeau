"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { canJoin, homeFor, isPartner } from "@/lib/roles";
import { useAuth } from "@/lib/store";

/* "Come and sell here" is for people who don't yet. Partners get the way to
   their own studio instead, and staff get nothing: they can't be partners. */
export function InviteButton({ to, children }: { to: "seller" | "artisan"; children: React.ReactNode }) {
  const role = useAuth(s => s.user?.role);
  if (canJoin(role)) return <Button asChild size="lg"><Link href={`/partnership/${to}`}>{children}</Link></Button>;
  if (isPartner(role)) return <Button asChild size="lg"><Link href={homeFor(role)}>Open your studio</Link></Button>;
  return null;
}
