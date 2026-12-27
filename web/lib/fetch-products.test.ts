import { fetchProducts } from "./queries";

const item = (id: number) => ({ id, slug: `p-${id}`, name: `P ${id}`, brand: "B", price: 1000, category: "Body" });

test("loads every page of the catalogue, once each", async () => {
  const pages = [Array.from({ length: 100 }, (_, i) => item(i + 1)), [item(100), item(101)]];
  const seen: string[] = [];
  global.fetch = jest.fn(async (url: string) => {
    const page = Number(new URL(url, "http://x").searchParams.get("page"));
    seen.push(String(page));
    const body = { success: true, data: { products: pages[page - 1] ?? [] } };
    return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => body, text: async () => JSON.stringify(body) };
  }) as unknown as typeof fetch;
  const all = await fetchProducts("");
  expect(seen).toEqual(["1", "2"]);
  expect(all).toHaveLength(101);
});
