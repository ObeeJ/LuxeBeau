import { render, screen } from "@testing-library/react";
import { type User } from "@/lib/api";
import { useAuth } from "@/lib/store";
import { InviteButton } from "./invite";

const as = (role?: string) => {
  useAuth.setState({ user: role ? ({ id: "1", role } as User) : null, status: role ? "signedIn" : "signedOut" });
  render(<InviteButton to="seller">Open your shop</InviteButton>);
};

describe("InviteButton", () => {
  it.each([undefined, "buyer"])("invites a %s to join", role => {
    as(role);
    expect(screen.getByRole("link", { name: "Open your shop" })).toHaveAttribute("href", "/partnership/seller");
  });
  it.each(["seller", "artisan"])("sends a %s to their own studio", role => {
    as(role);
    expect(screen.getByRole("link", { name: "Open your studio" })).toHaveAttribute("href", `/dashboard/${role}`);
    expect(screen.queryByText("Open your shop")).toBeNull();
  });
  it("shows staff nothing", () => {
    as("admin");
    expect(screen.queryByRole("link")).toBeNull();
  });
});
