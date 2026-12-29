"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { cn } from "@/lib/utils";

export interface BreadcrumbItem {
  label: string;
  href?: string;
  onClick?: () => void;
}

/**
 * Design-system breadcrumb trail. Keeps hierarchy clear on nested pages
 * using Geist typography and muted/ink tokens.
 */
export function Breadcrumbs({ items, className }: { items: BreadcrumbItem[]; className?: string }) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className={cn("min-w-0", className)}>
      <ol className="flex flex-wrap items-center gap-1 text-[13px] tracking-[-0.014em] text-muted">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={`${item.label}-${idx}`} className="flex min-w-0 items-center gap-1">
              {idx > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted/60" aria-hidden />}
              {item.onClick && !isLast ? (
                <button
                  type="button"
                  onClick={item.onClick}
                  className="lb-press inline-flex min-h-[36px] items-center rounded-md px-1 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:min-h-0 md:py-0.5"
                >
                  {item.label}
                </button>
              ) : item.href && !isLast ? (
                <Link
                  href={item.href}
                  className="lb-press inline-flex min-h-[36px] items-center rounded-md px-1 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:min-h-0 md:py-0.5"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={isLast ? "page" : undefined}
                  className={cn("truncate px-1", isLast && "max-w-[220px] font-medium text-ink sm:max-w-[360px]")}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Consistent back control using the design system's ChevronLeft icon,
 * 44px mobile touch target, and .lb-press feedback.
 */
export function BackLink({
  href,
  label = "Back",
  onClick,
  className,
}: {
  href?: string;
  label?: string;
  onClick?: () => void;
  className?: string;
}) {
  const cls = cn(
    "lb-press inline-flex min-h-[44px] items-center gap-1 rounded-full pr-2 text-[14px] font-medium tracking-[-0.014em] text-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:min-h-0 md:py-1",
    className,
  );
  if (onClick && !href) {
    return (
      <button type="button" onClick={onClick} className={cls}>
        <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden />
        <span>{label}</span>
      </button>
    );
  }
  return (
    <Link href={href ?? "/"} className={cls}>
      <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden />
      <span>{label}</span>
    </Link>
  );
}
