import { keyForAttempt, type KeyStore } from "@/lib/withdrawals";

/* Pressing "Place order" again after the connection dropped must not make a
   second order. Each checkout carries a one-time key and the API gives the same
   order back when it sees that key again.

   The key is kept until an order is confirmed, or until the bag, address or
   payment method changes. Keeping it after a refusal is safe: the API frees the
   key when no order was made. It lives in memory only, because what it is matched
   against includes the customer's address. */
let store: KeyStore = null;

export function orderKey(payload: unknown): string {
  const next = keyForAttempt(store, JSON.stringify(payload));
  store = next.store;
  return next.key;
}

export function orderPlaced() {
  store = null;
}
