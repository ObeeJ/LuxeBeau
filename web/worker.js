// The Worker that serves the website. API calls are passed straight to the API,
// with the visitor's own address so its rate limits count people one by one (see
// api-go/internal/middleware/clientip.go). Everything else is the Next.js app.
import app from "./.open-next/worker.js";

export * from "./.open-next/worker.js";

export default {
  async fetch(request, env, ctx) {
    // Set before anything else, on every request: the app can also pass calls on
    // to the API, so a visitor's own value must never get past this line.
    const headers = new Headers(request.headers);
    headers.set("X-LuxeBeau-Visitor-IP", request.headers.get("CF-Connecting-IP") ?? "");
    request = new Request(request, { headers });

    const url = new URL(request.url);
    if (!env.API_ORIGIN || !url.pathname.startsWith("/api/v1/")) return app.fetch(request, env, ctx);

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
