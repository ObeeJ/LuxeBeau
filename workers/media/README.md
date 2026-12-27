# luxebeau-media

LuxeBeau's photo store. The API compresses a photo and saves it here with
`PUT /i/<id>.jpg` and the shared secret; anyone can then see it at the same address.
Photos live in the R2 bucket `luxebeau-media` and are never overwritten.

Set up: `wrangler r2 bucket create luxebeau-media`, `wrangler deploy`, then
`wrangler secret put MEDIA_SECRET`. Give the API the same value as `MEDIA_SECRET`
and this Worker's address as `MEDIA_URL`.
