// luxebeau-media: stores and serves LuxeBeau's photos. Only the API may save one
// (shared secret); it has already checked and compressed the picture.
const PATH = /^\/i\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg)$/;
const MAX_BYTES = 2 * 1024 * 1024;

const say = (text, status) => new Response(text, { status, headers: { "content-type": "text/plain", "cache-control": "no-store" } });

/** Compares hashes, so the time taken says nothing about the secret. Fails closed if none is set. */
async function allowed(header, secret) {
  if (!secret || !header?.startsWith("Bearer ")) return false;
  const hash = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([hash(header.slice(7)), hash(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const key = PATH.exec(url.pathname)?.[1];
    if (!key) return say("not found", 404);

    if (request.method === "PUT") {
      if (!(await allowed(request.headers.get("authorization"), env.MEDIA_SECRET))) return say("unauthorized", 401);
      if (Number(request.headers.get("content-length") || 0) > MAX_BYTES) return say("too large", 413);
      const data = new Uint8Array(await request.arrayBuffer());
      if (data.length > MAX_BYTES) return say("too large", 413);
      if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return say("not a JPEG", 415);
      const saved = await env.PHOTOS.put(key, data, { onlyIf: new Headers({ "if-none-match": "*" }), httpMetadata: { contentType: "image/jpeg" } });
      return saved ? say("saved", 201) : say("already exists", 409);
    }
    if (request.method !== "GET" && request.method !== "HEAD") return say("method not allowed", 405);

    // A photo never changes, so Cloudflare and browsers may keep it for good.
    const cache = globalThis.caches?.default, cacheKey = new Request(url.origin + url.pathname);
    const hit = await cache?.match(cacheKey);
    if (hit) return request.method === "HEAD" ? new Response(null, hit) : hit;
    const photo = await env.PHOTOS.get(key);
    if (!photo) return say("not found", 404);
    const res = new Response(photo.body, {
      headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff", "access-control-allow-origin": "*", etag: photo.httpEtag },
    });
    if (request.method === "HEAD") return new Response(null, res);
    if (cache) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  },
};
