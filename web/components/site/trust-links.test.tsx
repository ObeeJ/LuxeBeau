import { render, screen } from "@testing-library/react";
import { EscrowStrip } from "./home/escrow-strip";
import { HeroCard } from "./home/hero-card";
import SiteFooter from "./footer";

// Anyone may read how trust works; it must never ask them to sign in first.
test.each([
  ["hero", <HeroCard key="h" />, "How trust works"],
  ["steps strip", <EscrowStrip key="e" />, "How it works"],
  ["footer", <SiteFooter key="f" />, "How trust works"],
])("%s explains trust on a public page", (_, ui, name) => {
  render(ui);
  expect(screen.getByRole("link", { name })).toHaveAttribute("href", "/buyer-protection");
});
