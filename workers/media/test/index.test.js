import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const ID = "/i/2cdc28f0-017a-4b1e-9d5c-0a1b2c3d4e5f.jpg", JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2]);
function store(secret = "s3cret") {
  const m = new Map();
  return { MEDIA_SECRET: secret, PHOTOS: {
    put: async (k, v) => (m.has(k) ? null : (m.set(k, v), {})),
    get: async (k) => (m.has(k) ? { body: m.get(k), httpEtag: '"x"' } : null),
  } };
}
const call = (env, method, path, body, auth) => worker.fetch(new Request("https://media.test" + path, { method, body, headers: auth ? { authorization: auth } : {} }), env, { waitUntil() {} });

test("a saved photo can be seen by anyone, once saved it cannot be replaced", async () => {
  const env = store();
  assert.equal((await call(env, "GET", ID)).status, 404);
  assert.equal((await call(env, "PUT", ID, JPEG, "Bearer s3cret")).status, 201);
  assert.equal((await call(env, "PUT", ID, JPEG, "Bearer s3cret")).status, 409);
  const r = await call(env, "GET", ID);
  assert.equal(r.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), JPEG);
});
test("only the API can save", async () => {
  for (const a of [undefined, "Bearer wrong", "Bearer ", "s3cret"]) assert.equal((await call(store(), "PUT", ID, JPEG, a)).status, 401);
  assert.equal((await call(store(""), "PUT", ID, JPEG, "Bearer ")).status, 401);
  assert.equal((await call(store(undefined && ""), "DELETE", ID)).status, 405);
});
test("only reasonable JPEGs under a plain id", async () => {
  const put = (p, d) => call(store(), "PUT", p, d, "Bearer s3cret");
  assert.equal((await put(ID, new TextEncoder().encode("<svg>"))).status, 415);
  assert.equal((await put(ID, new Uint8Array(2 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await put("/i/../secret.jpg", JPEG)).status, 404);
});
