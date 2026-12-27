"use client";

import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { SPRING, STAGGER, usePrefersReducedMotion } from "@/lib/motion";

/* Cascade-in: each item bounces softly into place as it scrolls into view,
   staggered by index. It only moves, it never hides, so content shows even
   before the scripts load. Under reduced motion it does not move at all. */
export function Cascade({
  index = 0,
  className,
  children,
}: {
  index?: number;
  className?: string;
  children: ReactNode;
}) {
  const reduce = usePrefersReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ y: 14, scale: 0.94 }}
      whileInView={{ y: 0, scale: 1 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ ...SPRING, delay: Math.min(index, 5) * STAGGER }}
    >
      {children}
    </motion.div>
  );
}
