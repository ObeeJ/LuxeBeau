/* Paystack's card window. Opening it never proves payment: only the API, after
   asking Paystack, may say something is paid. */

interface PaystackSetup {
  key: string; email: string; amount: number; ref: string; currency: string;
  callback: (r: { reference: string }) => void;
  onClose: () => void;
}
declare global {
  interface Window { PaystackPop?: { setup: (o: PaystackSetup) => { openIframe: () => void } } }
}

const SRC = "https://js.paystack.co/v1/inline.js";

function load(): Promise<boolean> {
  return new Promise(resolve => {
    if (window.PaystackPop) return resolve(true);
    // A script that failed to load earlier never fires again, so start afresh.
    document.getElementById("paystack-inline-js")?.remove();
    const script = document.createElement("script");
    script.id = "paystack-inline-js";
    script.src = SRC;
    script.async = true;
    // On a weak connection a script can stall for good; give the button back.
    const giveUp = setTimeout(() => resolve(false), 25_000);
    const finish = (ok: boolean) => { clearTimeout(giveUp); resolve(ok); };
    script.onload = () => finish(Boolean(window.PaystackPop));
    script.onerror = () => finish(false);
    document.body.appendChild(script);
  });
}

/** Opens the card window. Resolves false if it could not be opened. */
export async function openPaystack(o: {
  email?: string; amountKobo: number; reference: string;
  onPaid: (reference: string) => void; onClose: () => void;
}): Promise<boolean> {
  const key = process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY;
  if (!key || !o.email || !(await load()) || !window.PaystackPop) return false;
  window.PaystackPop.setup({
    key, email: o.email, amount: o.amountKobo, ref: o.reference, currency: "NGN",
    // Paystack rejects an async function here.
    callback: r => { o.onPaid(r.reference); },
    onClose: o.onClose,
  }).openIframe();
  return true;
}
