// The Worker that serves the website. API calls are passed straight to the API,
// with the visitor's own address so its rate limits count people one by one (see
// api-go/internal/middleware/clientip.go). Everything else is the Next.js app.
import app from "./.open-next/worker.js";

export * from "./.open-next/worker.js";

// No other site may show ours inside a frame (hidden-button tricks on payment and
// dashboard pages), and browsers must stay on HTTPS.
const PAGE_HEADERS = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
};

export default {
  async fetch(request, env, ctx) {
    // Set before anything else, on every request: the app can also pass calls on
    // to the API, so a visitor's own value must never get past this line.
    const headers = new Headers(request.headers);
    headers.set("X-LuxeBeau-Visitor-IP", request.headers.get("CF-Connecting-IP") ?? "");
    request = new Request(request, { headers });

    const url = new URL(request.url);
    if (!env.API_ORIGIN || !url.pathname.startsWith("/api/v1/")) {
      const page = await app.fetch(request, env, ctx);
      const res = new Response(page.body, page);
      for (const [name, value] of Object.entries(PAGE_HEADERS)) res.headers.set(name, value);
      return res;
    }

    try {
      return await fetch(env.API_ORIGIN + url.pathname + url.search, {
        method: request.method,
        headers,
        body: request.body,
        redirect: "manual",
        signal: request.signal,
      });
    } catch {
      return Response.json(
        { success: false, error: { code: "BUSY", message: "Something went wrong on our side. Please try again in a moment." } },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }
  },
};
