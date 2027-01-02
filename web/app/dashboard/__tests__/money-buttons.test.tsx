import { fireEvent, render, screen } from "@testing-library/react";
import AdminPage from "../admin/page";
import EscrowCenter from "../escrow/page";
import { useAuth } from "@/lib/store";

/* Every button that moves money or opens withdrawals must ask first, and
   answering "Cancel" must do nothing. */
const calls: Record<string, jest.Mock> = {};
const list = (data: unknown[]) => ({ data, total: data.length, isLoading: false, isError: false, refetch: jest.fn() });
const hold = { id: "ESC-1", title: "Gele", kind: "link", state: "funded", amountNGN: 40000, buyerName: "Amina", buyerPhone: "", deliveryCity: "", disputeReason: "" };
const seller = { id: "s1", name: "Ada", email: "ada@test.ng", role: "seller", status: "active", verified: false };

jest.mock("@/lib/queries", () => new Proxy({}, {
  get: (_, name: string) => {
    if (name === "__esModule") return true;
    return () => {
      if (name === "useMyEscrows") return { ...list([]), data: { buying: [hold], selling: [] } };
      if (name === "useAdminEscrows") return list([hold]);
      if (name === "useApplications") return list([]);
      if (name === "useAdminUsers") return list([seller]);
      if (/^use(Admin)?(Orders|Bookings|Products|AdminOrders|AdminBookings|AdminProducts)$/.test(name)) return list([]);
      calls[name] ??= jest.fn();
      return { mutate: calls[name], isPending: false, data: undefined };
    };
  },
}));
jest.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: jest.fn() }), useSearchParams: () => new URLSearchParams() }));
jest.mock("@/components/dashboard/admin-user-detail", () => ({ AdminUserDetailPanel: () => null }));
jest.mock("@/components/ui/slide-in-notifications", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/components/auth/auth-dialog", () => ({ useAuthModal: () => jest.fn() }));

beforeEach(() => Object.values(calls).forEach(c => c.mockClear()));
const signIn = (role: string) => useAuth.setState({ user: { ...seller, id: "me", role } as never, status: "signedIn" as never });

it("does not approve a seller when the admin presses Cancel", () => {
  signIn("admin");
  const ask = jest.spyOn(window, "prompt").mockReturnValue(null);
  render(<AdminPage />);
  fireEvent.click(screen.getByRole("tab", { name: /^Users/ }));
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  expect(ask).toHaveBeenCalled();
  expect(calls.useVerifyUser).not.toHaveBeenCalled();
  ask.mockReturnValue("");
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  expect(calls.useVerifyUser).toHaveBeenCalledTimes(1);
});

it.each(["Release", "Refund"])("asks the admin before a %s", name => {
  signIn("admin");
  const ask = jest.spyOn(window, "confirm").mockReturnValue(false);
  render(<AdminPage />);
  fireEvent.click(screen.getByRole("tab", { name: /^Trust/ }));
  fireEvent.click(screen.getByRole("button", { name }));
  expect(ask).toHaveBeenCalledWith(expect.stringContaining("40,000"));
  expect(calls.useResolveEscrow).not.toHaveBeenCalled();
  ask.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name }));
  expect(calls.useResolveEscrow).toHaveBeenCalledTimes(1);
});

it("asks the buyer before paying the seller", () => {
  signIn("buyer");
  const ask = jest.spyOn(window, "confirm").mockReturnValue(false);
  render(<EscrowCenter />);
  fireEvent.click(screen.getByRole("button", { name: "Confirm received" }));
  expect(ask).toHaveBeenCalledWith(expect.stringContaining("40,000"));
  expect(calls.useReleaseEscrow).not.toHaveBeenCalled();
  ask.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Confirm received" }));
  expect(calls.useReleaseEscrow).toHaveBeenCalledTimes(1);
});
