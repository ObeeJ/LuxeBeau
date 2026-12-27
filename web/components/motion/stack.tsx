"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/* Cards that pin and cover each other while scrolling when they sit in one
   column (phones); side by side they behave as a normal grid. Heights are
   measured so a card taller than the screen scrolls to its end before it pins.
   Each direct child needs the `lb-sheet` class and its index in `--i`. */
export function Stack({ className, children }: { className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stack = box.current;
    const cards = [...(stack?.children ?? [])] as HTMLElement[];
    if (!stack || !cards.length || typeof ResizeObserver === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let height = 0;

    const settle = () => {
      frame = 0;
      const edge = stack.getBoundingClientRect();
      if (!height || edge.top > window.innerHeight || edge.bottom < 0) return;
      const tops = cards.map(c => c.getBoundingClientRect().top);
      cards.forEach((card, i) => {
        const next = cards[i + 1];
        const oneColumn = next && next.offsetLeft === card.offsetLeft;
        const covered = oneColumn ? Math.min(1, Math.max(0, 1 - (tops[i + 1] - tops[i]) / height)) : 0;
        card.style.scale = String(1 - covered * 0.05);
      });
    };
    const queue = () => {
      frame ||= requestAnimationFrame(settle);
    };
    const watch = new ResizeObserver(() => {
      height = cards[0].offsetHeight;
      stack.style.setProperty("--h", `${height}px`);
      queue();
    });
    watch.observe(cards[0]);
    window.addEventListener("scroll", queue, { passive: true });
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", queue);
    };
  }, [children]);

  return <div ref={box} className={cn("lb-stack", className)}>{children}</div>;
}
