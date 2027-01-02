import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError, apiFetch } from "@/lib/api";
import { logout } from "@/lib/queries";
import { StorefrontEditor } from "@/components/dashboard/storefront-editor";
import ShopPage from "./s/[handle]/page";
import MessagesClient from "./messages/messages-client";
import { useAuth } from "@/lib/store";

/* What people see when the connection fails, and long chats. */
jest.mock("@/lib/api", () => ({ ...jest.requireActual("@/lib/api"), apiFetch: jest.fn() }));
jest.mock("next/navigation", () => ({
  useParams: () => ({ handle: "ada" }), usePathname: () => "/", useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams("to=z-other"),
}));
jest.mock("@/components/site/shell", () => ({ __esModule: true, default: (p: { children: React.ReactNode }) => <>{p.children}</>, Container: (p: { children: React.ReactNode }) => <>{p.children}</>, initials: () => "A" }));

const api = apiFetch as jest.Mock;
const offline = new TypeError("Failed to fetch");
const show = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => { api.mockReset(); useAuth.setState({ user: { id: "a-me", name: "Ada", email: "a@test.ng", role: "seller" } as never, status: "signedIn" as never }); });

it("sign-out fails loudly when the server can't be reached, and is fine when already signed out", async () => {
  api.mockRejectedValue(offline);
  await expect(logout()).rejects.toBe(offline);
  api.mockRejectedValue(new ApiError("UNAUTHORIZED", "no session", 401));
  await expect(logout()).resolves.toBeUndefined();
});

it("never shows an empty storefront form when loading failed", async () => {
  api.mockRejectedValue(offline);
  show(<StorefrontEditor role="seller" hasItems />);
  expect(await screen.findByText(/couldn't load your storefront/i)).toBeInTheDocument();
});

/* The shop page's reader lives inside lib/api, so these go through fetch itself. */
const reply = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });

it("says a shop is missing only when the server says so", async () => {
  const fetchMock = (global.fetch = jest.fn().mockRejectedValue(offline));
  const first = show(<ShopPage />);
  expect(await screen.findByText(/couldn't load this shop/i)).toBeInTheDocument();
  first.unmount();
  fetchMock.mockResolvedValue(reply(404, { success: false, error: { code: "NOT_FOUND", message: "No such shop" } }));
  show(<ShopPage />);
  expect(await screen.findByText("Storefront Not Found")).toBeInTheDocument();
});

it("shows an artisan's real prices and times on their shop page", async () => {
  global.fetch = jest.fn().mockResolvedValue(reply(200, { success: true, data: {
    storefront: { owner_id: "u", owner_type: "artisan", handle: "ada", template_id: "studio", accent_hex: "#C5A880", on_accent_hex: "#000000", soft_hex: "#fff", deep_hex: "#000", theme_variant: "true", bio: "", live: true },
    owner: { id: "u", name: "Ada", role: "artisan", verified: true },
    artisan: { id: 7, slug: "ada", specialty: "Nails", price_from: 100000, location: "Lagos", services: [{ name: "Gel set", price: 1500000, duration_mins: 45 }] },
  } }));
  show(<ShopPage />);
  expect(await screen.findByText("Gel set")).toBeInTheDocument();
  expect(screen.getByText(/15,000/)).toBeInTheDocument();
  expect(screen.getByText(/45 minutes/)).toBeInTheDocument();
});

it("opens older messages and marks a message that arrives as read", async () => {
  let stream: { onmessage?: (e: { data: string }) => void } = {};
  (global as unknown as { EventSource: unknown }).EventSource = class { constructor() { stream = this as never; } close() {} };
  const all = Array.from({ length: 45 }, (_, i) => ({ id: i + 1, sender_id: "z-other", body: `note ${i + 1}`, created_at: "2027-01-01T10:00:00Z" }));
  const reads: string[] = [];
  api.mockImplementation(async (path: string) => {
    if (path.endsWith("/read")) { reads.push(path); return {}; }
    if (path.includes("/messages")) {
      const before = Number(new URL(path, "http://x").searchParams.get("before") ?? Infinity);
      return { messages: all.filter(m => m.id < before).slice(-30).reverse() };
    }
    return { conversations: [] };
  });
  show(<MessagesClient />);
  expect(await screen.findByText("note 45")).toBeInTheDocument();
  expect(screen.queryByText("note 15")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show older messages" }));
  expect(await screen.findByText("note 1")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Show older messages" })).toBeNull();
  expect(screen.getAllByText(/^note \d+$/)).toHaveLength(45);
  await waitFor(() => expect(reads).toHaveLength(1));

  all.push({ ...all[0], id: 46, body: "note 46" });
  act(() => stream.onmessage?.({ data: "a-me:z-other" }));
  expect(await screen.findByText("note 46")).toBeInTheDocument();
  expect(screen.getAllByText(/^note \d+$/)).toHaveLength(46);
  await waitFor(() => expect(reads).toHaveLength(2));
});
