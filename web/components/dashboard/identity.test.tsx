import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { IdentityPanel } from "./identity";
import { useAuth } from "@/lib/store";

/* No identity company is connected yet: the API drops the number and a person
   decides. Change these words only when internal/kyc really calls a provider. */
it("says who reviews the request and doesn't promise an outside check", () => {
  useAuth.setState({ user: { id: "1", name: "Ada", role: "seller", kyc_status: "unverified" } as never });
  render(<QueryClientProvider client={new QueryClient()}><IdentityPanel /></QueryClientProvider>);
  expect(screen.getByText(/our team reviews/i)).toBeInTheDocument();
  expect(screen.getByText(/don.t keep/i)).toBeInTheDocument();
  expect(screen.queryByText(/verification partner/i)).toBeNull();
  expect(screen.getByRole("button", { name: "Send for review" })).toBeInTheDocument();
});
