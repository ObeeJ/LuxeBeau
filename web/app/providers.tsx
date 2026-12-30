"use client";

import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { ToastProvider } from "@/components/ui/slide-in-notifications";
import { SmoothScroll } from "@/components/motion/smooth-scroll";
import { AuthDialog } from "@/components/auth/auth-dialog";
import { fetchSessionUser } from "@/lib/queries";
import { useAuth } from "@/lib/store";
import { hasSessionHint } from "@/lib/session-hint";
import { watchSession } from "@/lib/session-sync";

/* Resolves the cookie session once on load so every page knows who is
   signed in without storing credentials in the browser. */
function SessionSync() {
  const client = useQueryClient();
  // Before the check below, so its answer is noticed too.
  useEffect(() => watchSession({ client, fetchUser: fetchSessionUser, reload: () => window.location.reload() }), [client]);
  useEffect(() => {
    let active = true;
    // Never signed in on this browser: skip the two failing requests.
    if (!hasSessionHint()) {
      useAuth.setState({ user: null, status: "signedOut" });
      return;
    }
    fetchSessionUser().then(user => {
      if (!active) return;
      if (user === "unknown") {
        // Show the signed-out view for now, but don't record it: the next page load asks again.
        if (useAuth.getState().status === "loading") useAuth.setState({ user: null, status: "signedOut" });
      } else if (user) useAuth.getState().signIn(user);
      // A slow "not signed in" answer must not undo a sign-in made meanwhile.
      else if (useAuth.getState().status === "loading") useAuth.getState().signOut();
    });
    return () => {
      active = false;
    };
  }, []);
  return null;
}

export default function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false },
          mutations: { retry: 0 },
        },
      }),
  );

  return (
    <QueryClientProvider client={client}>
      {/* reducedMotion="user" makes every framer-motion animation honour the
          OS "reduce motion" setting globally (WCAG 2.3.3). */}
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <SmoothScroll />
          <SessionSync />
          {children}
          <AuthDialog />
        </ToastProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
