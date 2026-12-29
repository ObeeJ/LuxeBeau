import { render, screen, fireEvent } from "@testing-library/react";
import { BackLink, Breadcrumbs } from "./breadcrumbs";

describe("Breadcrumbs", () => {
  it("renders links for parent items and aria-current on the last item", () => {
    render(
      <Breadcrumbs
        items={[
          { label: "Home", href: "/" },
          { label: "Shop", href: "/shop" },
          { label: "Velvet Serum" },
        ]}
      />,
    );
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Shop" })).toHaveAttribute("href", "/shop");
    const current = screen.getByText("Velvet Serum");
    expect(current).toHaveAttribute("aria-current", "page");
  });

  it("supports interactive onClick items", () => {
    const onClick = jest.fn();
    render(<Breadcrumbs items={[{ label: "Bag", onClick }, { label: "Checkout" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Bag" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("BackLink", () => {
  it("renders a link when href is provided and a button when onClick is provided", () => {
    const onClick = jest.fn();
    const { rerender } = render(<BackLink href="/shop" label="Back to Shop" />);
    expect(screen.getByRole("link", { name: "Back to Shop" })).toHaveAttribute("href", "/shop");

    rerender(<BackLink onClick={onClick} label="Back" />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
