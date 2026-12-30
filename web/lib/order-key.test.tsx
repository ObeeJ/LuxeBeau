import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useCreateOrder } from "./queries";
import { apiFetch, ApiError } from "./api";
import { orderPlaced } from "./order-key";

jest.mock("./api", () => ({ ...jest.requireActual("./api"), apiFetch: jest.fn() }));
const fetchMock = apiFetch as unknown as jest.Mock;

const bag = { items: [{ product_id: 1, qty: 1 }], delivery: { name: "A", address: "1 Test", city: "Lagos", state: "Lagos", phone: "0800" }, pay_method: "card" };
const keys = () => fetchMock.mock.calls.map(c => c[2].headers["Idempotency-Key"]);

describe("placing an order twice", () => {
  let n = 0;
  beforeEach(() => {
    orderPlaced();
    fetchMock.mockReset();
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => `key-${++n}` });
  });
  const setup = () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useCreateOrder(), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
    return (payload: typeof bag) => act(async () => { await result.current.mutateAsync(payload as never).catch(() => {}); });
  };

  it("sends the same key again after the connection drops", async () => {
    const place = setup();
    fetchMock.mockRejectedValue(new ApiError("NETWORK", "Connection lost.", 0));
    await place(bag);
    await place(bag);
    expect(keys()[0]).toMatch(/^key-/);
    expect(keys()[1]).toBe(keys()[0]);
  });

  it("keeps the key when told the first press is still being worked on", async () => {
    const place = setup();
    fetchMock.mockRejectedValue(new ApiError("CONFLICT", "This order is already being placed.", 409));
    await place(bag);
    await place(bag);
    expect(keys()[1]).toBe(keys()[0]);
  });

  it("uses a new key once an order went through, or when the bag changes", async () => {
    const place = setup();
    fetchMock.mockResolvedValue({});
    await place(bag);
    await place(bag);
    fetchMock.mockRejectedValue(new ApiError("NETWORK", "Connection lost.", 0));
    await place({ ...bag, items: [{ product_id: 1, qty: 2 }] });
    await place({ ...bag, items: [{ product_id: 1, qty: 3 }] });
    expect(new Set(keys()).size).toBe(4);
  });
});
