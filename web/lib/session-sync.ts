import { type QueryClient } from "@tanstack/react-query";
import { type User } from "@/lib/api";
import { useAuth, useCartStore } from "@/lib/store";

/* Answers that are the same for everyone. (A shop page isn't here: it also says
   whether you own it.) Everything else that was loaded belongs
   to the person who loaded it, so new private data is protected by default. */
const PUBLIC = new Set<unknown>(["products", "product", "artisans", "availability", "featuredAds", "reviews"]);

type Who = Pick<User, "id" | "role"> | null;
/** Null for signed out; changes when the person or their role does. */
export const identity = (user: Who) => (user ? `${user.id}:${user.role}` : null);

export function forgetPrivateData(client: QueryClient) {
  client.removeQueries({ predicate: q => !PUBLIC.has(q.queryKey[0]) });
}

/* The sign-in cookie is shared by every open tab, so a tab left on the old
   account would show one person and act as another. */
interface Deps {
  client: QueryClient;
  fetchUser: () => Promise<User | null | "unknown">;
  reload: () => void;
}

/** Forgets one account's data when another takes over, in this tab and the others. */
export function watchSession({ client, fetchUser, reload }: Deps): () => void {
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("lb-session");

  const stop = useAuth.subscribe((now, before) => {
    if (identity(now.user) === identity(before.user)) return;
    if (now.user?.id !== before.user?.id) {
      forgetPrivateData(client);
      if (now.user) useCartStore.getState().claim(now.user.id);
      else useCartStore.getState().abandon();
    }
    channel?.postMessage(identity(now.user));
  });

  if (channel) {
    channel.onmessage = async e => {
      if (e.data === identity(useAuth.getState().user)) return;
      // The other tab only says that something changed. Who is signed in comes from the server.
      const real = await fetchUser();
      const mine = useAuth.getState().user;
      // Can't tell who is signed in now, so stop showing the old account.
      if (real === "unknown") {
        if (mine) reload();
        return;
      }
      if (identity(real) === identity(mine)) return;
      // A fresh page is the only sure way to drop half-typed forms and open dialogs.
      if (mine && mine.id !== real?.id) reload();
      else if (real) useAuth.getState().signIn(real);
    };
  }
  return () => {
    stop();
    channel?.close();
  };
}
