import { QueryClient } from "@tanstack/react-query";
import { type User } from "@/lib/api";
import { watchSession } from "./session-sync";
import { useAuth, useCartStore } from "./store";

const person = (id: string, role = "buyer") => ({ id, role, name: id, email: `${id}@example.test` }) as User;
const flush = () => new Promise(r => setTimeout(r, 0));

class FakeChannel {
  static all: FakeChannel[] = [];
  sent: unknown[] = [];
  onmessage: ((e: { data: unknown }) => unknown) | null = null;
  constructor() { FakeChannel.all.push(this); }
  postMessage(m: unknown) { this.sent.push(m); }
  close() {}
}

describe("watchSession", () => {
  let client: QueryClient, stop: () => void, server: User | null | "unknown";
  const reload = jest.fn();
  const channel = () => FakeChannel.all[0];

  beforeEach(() => {
    FakeChannel.all = [];
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = FakeChannel;
    reload.mockClear();
    useAuth.setState({ user: null, status: "signedOut" });
    useCartStore.setState({ lines: [], owner: null });
    client = new QueryClient();
    server = null;
    stop = watchSession({ client, fetchUser: async () => server, reload });
  });
  afterEach(() => { stop(); client.clear(); });

  const fill = () => {
    client.setQueryData(["me", "wallet"], 5);
    client.setQueryData(["admin", "users", {}], []);
    client.setQueryData(["messages", "c1"], []);
    client.setQueryData(["something new"], 1);
    client.setQueryData(["publicStorefront", "shop"], { is_owner: true });
    client.setQueryData(["products", ""], []);
    useCartStore.setState({ lines: [{ id: "1", qty: 1 } as never] });
  };

  it("forgets everything private on sign-out and keeps the public shop", () => {
    useAuth.getState().signIn(person("a"));
    fill();
    useAuth.getState().signOut();
    expect(client.getQueryCache().getAll().map(q => q.queryKey[0])).toEqual(["products"]);
    expect(useCartStore.getState().lines).toEqual([]);
  });

  it("keeps the bag a visitor filled before signing in", () => {
    fill();
    useAuth.getState().signIn(person("a"));
    expect(useCartStore.getState().lines).toHaveLength(1);
  });

  it("keeps loaded data when only the profile changes", () => {
    useAuth.getState().signIn(person("a"));
    fill();
    useAuth.getState().updateUser({ name: "New name" });
    expect(client.getQueryData(["me", "wallet"])).toBe(5);
  });

  it("reloads when another tab switched to someone else", async () => {
    useAuth.getState().signIn(person("a"));
    server = person("b", "seller");
    channel().onmessage?.({ data: "b:seller" });
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("trusts the server, not the message", async () => {
    useAuth.getState().signIn(person("a"));
    server = person("a");
    channel().onmessage?.({ data: null });
    await flush();
    expect(reload).not.toHaveBeenCalled();
    expect(useAuth.getState().user?.id).toBe("a");
  });

  it("stops showing the old account when the server can't say who is signed in", async () => {
    useAuth.getState().signIn(person("a"));
    server = "unknown";
    channel().onmessage?.({ data: "b:seller" });
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("drops a bag left behind by a session that quietly ended", () => {
    useAuth.getState().signIn(person("a"));
    fill();
    // A new page load after the session ended: nobody pressed Sign out.
    stop();
    useAuth.setState({ user: null, status: "signedOut" });
    stop = watchSession({ client, fetchUser: async () => server, reload });
    useAuth.getState().signIn(person("a"));
    expect(useCartStore.getState().lines).toHaveLength(1);
    stop();
    useAuth.setState({ user: null, status: "signedOut" });
    stop = watchSession({ client, fetchUser: async () => server, reload });
    useAuth.getState().signIn(person("b"));
    expect(useCartStore.getState().lines).toEqual([]);
  });

  it("signs a waiting tab in without reloading it", async () => {
    server = person("a");
    channel().onmessage?.({ data: "a:buyer" });
    await flush();
    expect(useAuth.getState().user?.id).toBe("a");
    expect(reload).not.toHaveBeenCalled();
  });
});
