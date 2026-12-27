# End-to-end checks

These use the site in a real browser against a **local** API, a throwaway
Postgres and a fake Paystack. `lib.cjs` refuses any address that isn't local, so
they can never touch real customers, money or email.

| Script | What it proves |
| --- | --- |
| `api.cjs` | Every endpoint in `main.go`: works, refuses the wrong people, money cases |
| `screens.cjs guest` or `screens.cjs buyer,seller,artisan,admin` | Every page and tab at 375, 768, 1024 and 1440 wide |
| `journeys.cjs` | Join, shop, pay, ship, review, book, approve, sell, chat, withdraw, reset, all by clicking |
| `lifecycle.cjs` | One story on an **empty** shop: apply, approve, sell, pay, ship, dispute, refund, advertise, suspend, withdraw, book, review, chat; then every kobo is accounted for |
| `roles.cjs` | Every route tried as guest, buyer, seller, artisan and admin, and what each one sees on every private page |
| `launch.cjs` | The free launch week: offer, claim, home page, one each, honest view and tap counts |
| `session.cjs` | Staying signed in: slow networks, expired passes, several tabs |
| `crowd.cjs` | 9 customers, 9 sellers, 9 artisans and 9 admins at the same time |

Run one at a time, for example `node e2e/api.cjs`. They need:

- the API with `MAIL_DEV_DIR` (emails saved as files), `SEED_DEMO_PASSWORD`,
  `PAYSTACK_API_URL` pointing at the fake Paystack, the webhook secrets named in
  `lib.cjs`, and `TRUSTED_PLATFORM=cloudflare` for `crowd.cjs`
- a fake Paystack that answers `/transaction/verify/:ref`, bank lookups and
  transfers, plus `POST /_set {ref, amount, status}`, `POST /_mode {mode}` and
  `GET /_transfers` for the tests
- a Postgres container named by `E2E_DB`, with a database called `luxe_e2e`
- `E2E_SITE`, `E2E_API`, `E2E_PAY`, `E2E_MAIL_DIR`, `E2E_PASSWORD`, `PLAYWRIGHT`

`lifecycle.cjs` and `roles.cjs` need an empty database: start the API on a new one
and name it in `E2E_DB_NAME`. Every script except `launch.cjs` needs the API started
with `ADS_PAID_OPEN=true`, because they buy adverts; `launch.cjs` needs it unset.

Use a production build (`next build && next start`) for `crowd.cjs`.
