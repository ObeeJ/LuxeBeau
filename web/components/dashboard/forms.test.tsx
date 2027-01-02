import { fireEvent, render, screen } from "@testing-library/react";
import { ProductEditor } from "./product-editor";
import { EscrowLinkForm } from "./trust-link-form";
import { type ApiProduct } from "@/lib/api";

jest.mock("@/components/dashboard/image-field", () => ({ ImageField: () => null }));

const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("money typed into a form", () => {
  it.each([["11,500", 1_150_000], ["11500", 1_150_000], ["₦2,500.50", 250_050]])("reads a product price of %s correctly", (typed, kobo) => {
    const onSubmit = jest.fn();
    render(<ProductEditor pending={false} onClose={jest.fn()} onSubmit={onSubmit} />);
    type(/Product name/, "Balm"); type(/Brand/, "Adunni"); type(/Price/, typed);
    fireEvent.click(screen.getByRole("button", { name: "Add product" }));
    expect(onSubmit.mock.calls[0]?.[0].price).toBe(kobo);
  });

  it.each(["0", "", "11.500", "about 5000"])("refuses a product price of '%s'", typed => {
    const onSubmit = jest.fn();
    render(<ProductEditor pending={false} onClose={jest.fn()} onSubmit={onSubmit} />);
    type(/Product name/, "Balm"); type(/Brand/, "Adunni"); type(/Price/, typed);
    fireEvent.click(screen.getByRole("button", { name: "Add product" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter a price/)).toBeInTheDocument();
  });

  it("reads a trust link amount with a comma correctly", () => {
    const onSubmit = jest.fn();
    render(<EscrowLinkForm pending={false} onClose={jest.fn()} onSubmit={onSubmit} />);
    type(/What are you selling/, "Gele"); type(/Amount/, "40,000"); type(/Buyer phone/, "0803 123 4567");
    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    expect(onSubmit.mock.calls[0]?.[0].amount).toBe(4_000_000);
  });
});

it("tells the server what stock the seller saw, so sales made meanwhile are kept", () => {
  const onSubmit = jest.fn();
  const product = { id: "1", name: "Balm", brand: "Adunni", price: 100_000, category: "Skincare", stock: 5 } as unknown as ApiProduct;
  render(<ProductEditor initial={product} pending={false} onClose={jest.fn()} onSubmit={onSubmit} />);
  type(/Short description/, "New words");
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ stock: 5, stock_was: 5, price: 100_000 });
});

it("closes on Escape and keeps the keyboard inside", () => {
  const onClose = jest.fn();
  render(<EscrowLinkForm pending={false} onClose={onClose} onSubmit={jest.fn()} />);
  expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
});
