# Deploying the API to Hetzner

Option alongside Render ([render.yaml](../../render.yaml)). Same Docker image, same env vars.
The database stays on Supabase (Frankfurt), so pick a Falkenstein or Nuremberg server.

## Server
- Hetzner Cloud **CX23** (2 vCPU, 4 GB) or larger, Ubuntu 24.04, Germany.
- Add your SSH key when creating it.

## First time
1. `ssh root@SERVER` and run `bootstrap.sh` (installs Docker, firewall, fail2ban, auto-updates, swap).
2. `git clone <repo> /opt/luxebeau && cd /opt/luxebeau/deploy/hetzner`
3. `cp .env.example .env`, then copy every setting from `api-go/.env.example` into it and fill real values.
   - `DATABASE_URL`: Supabase pooler, port 6543, `sslmode=require`.
   - `ALLOWED_ORIGINS` / `APP_URL` / `COOKIE_DOMAIN`: your real domains.
   - `SEED_DEMO` empty, `COOKIE_SECURE=true`.
4. DNS: create an `A` record `api.<domain>` -> server IPv4.
   - Cloudflare proxied (orange cloud): set SSL mode **Full (strict)** and `TRUSTED_PLATFORM=cloudflare`.
   - DNS only (grey): leave `TRUSTED_PLATFORM` empty and set `TRUSTED_PROXIES` to empty.
5. `./deploy.sh`  (Caddy fetches the HTTPS certificate automatically).
6. Point the frontend / edge Worker API URL at `https://api.<domain>`.
7. Check `https://api.<domain>/readyz`.

## Every deploy
`ssh root@SERVER 'cd /opt/luxebeau/deploy/hetzner && ./deploy.sh'`

## Operations
- Logs: `docker compose logs -f api`
- Restart: `docker compose restart api`
- Roll back: `git checkout <previous sha> && docker compose up -d --build`
- Capacity: about 2 vCPU handles several hundred concurrent users; scale up the server type in the Hetzner console (resize) if latency climbs.

## Notes
- A single server is a single point of failure; add a second server and a Hetzner load balancer if you need redundancy.
- Back up nothing locally: data lives in Supabase. Keep `.env` in a password manager.
