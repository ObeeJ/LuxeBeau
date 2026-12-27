import { fetchSessionUser } from "./queries";

const reply = (status: number, data?: unknown) => ({
  status, ok: status < 300,
  json: async () => (status < 300 ? { success: true, data } : { success: false, error: { code: "X", message: "x" } }),
});
const user = { id: "u1", name: "Ada", email: "ada@example.test", role: "buyer" };

describe("who is signed in", () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: 200 });
    fetchMock.mockReset();
    (global as unknown as { fetch: unknown }).fetch = fetchMock;
  });
  afterEach(() => jest.useRealTimers());

  it("renews an expired pass instead of signing the customer out", async () => {
    fetchMock.mockResolvedValueOnce(reply(401)).mockResolvedValueOnce(reply(200, {})).mockResolvedValueOnce(reply(200, { user }));
    await expect(fetchSessionUser()).resolves.toMatchObject({ id: "u1" });
    expect(String(fetchMock.mock.calls[1][0])).toMatch(/\/auth\/refresh$/);
  });

  it("a finished session is signed out", async () => {
    fetchMock.mockResolvedValue(reply(401));
    await expect(fetchSessionUser()).resolves.toBeNull();
  });

  it("no network is unknown, never signed out", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(fetchSessionUser()).resolves.toBe("unknown");
    fetchMock.mockReset().mockResolvedValueOnce(reply(401)).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(reply(503));
    await expect(fetchSessionUser()).resolves.toBe("unknown");
  }, 20000);
});
