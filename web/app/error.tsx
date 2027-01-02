"use client";

import { useEffect } from "react";
import Link from "next/link";
import { LoadError } from "@/components/site/states";
import { Button } from "@/components/ui/button";

/* Shown instead of a blank page when a screen breaks. */
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="t-display">Something went wrong</h1>
      <LoadError onRetry={reset} message="This page stopped working. Your orders and your money are not affected." />
      <Button asChild variant="outline"><Link href="/">Back to LuxeBeau</Link></Button>
    </main>
  );
}
