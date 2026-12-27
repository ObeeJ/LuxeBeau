import type { Metadata } from "next";

// A private payment page: keep it out of search engines, and don't pass its
// address on to other sites.
export const metadata: Metadata = { title: "Pay securely", robots: { index: false, follow: false }, referrer: "same-origin" };

export default function PayLayout({ children }: { children: React.ReactNode }) {
  return children;
}
