"use client";

/* The last resort, when even the page frame fails. It can't rely on anything else
   in the site, so it has no shared styles. */
export default function GlobalError({ reset }: { reset: () => void }) {
  return (
    <html lang="en-NG">
      <body style={{ fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "20vh 16px" }}>
        <title>Something went wrong | LuxeBeau</title>
        <h1>Something went wrong</h1>
        <p>Your orders and your money are not affected.</p>
        <button onClick={reset} style={{ padding: "12px 24px", borderRadius: 999, border: "1px solid currentColor", background: "none", font: "inherit" }}>Try again</button>
      </body>
    </html>
  );
}
