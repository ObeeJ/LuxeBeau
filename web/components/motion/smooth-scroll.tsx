"use client";

import type Lenis from "lenis";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

let lenis: Lenis | null = null;

/** Scrolls the page to `top` with the same glide as the wheel. */
export function glideTo(top: number) {
  if (lenis) lenis.scrollTo(top, { duration: 1.2 });
  else window.scrollTo({ top });
}

/* Gives the mouse wheel a soft glide. Phones keep their own scrolling, inner
   lists scroll by themselves, and the page stays put behind an open dialog. */
export function SmoothScroll() {
  const pathname = usePathname();

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    // Loaded after the page is up, so it never slows the first paint.
    let gone = false;
    import("lenis")
      .then(({ default: Glide }) => {
        if (gone) return;
        lenis = new Glide({
          lerp: 0.1,
          anchors: true,
          autoRaf: true,
          allowNestedScroll: true,
          prevent: () => document.body.hasAttribute("data-scroll-locked"),
        });
      })
      .catch(() => {}); // normal scrolling still works
    return () => {
      gone = true;
      lenis?.destroy();
      lenis = null;
    };
  }, []);

  // A new page starts where Next put it: drop any glide left from the last one.
  useEffect(() => {
    lenis?.scrollTo(window.scrollY, { immediate: true, force: true });
  }, [pathname]);

  return null;
}
