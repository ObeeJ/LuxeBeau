"use client";

import Link from "next/link";
import { MessageCircle } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/store";

/* Opens a chat with a seller or artisan. Hidden on your own listing. The
   messages page asks people who are signed out to sign in. */
export function MessageButton({ userId, label, className }: { userId?: string; label: string; className?: string }) {
  const me = useAuth(s => s.user?.id);
  if (!userId || userId === me) return null;
  return (
    <Button asChild variant="outline" className={className}>
      <Link href={`/messages?to=${encodeURIComponent(userId)}`}><MessageCircle aria-hidden /> {label}</Link>
    </Button>
  );
}
