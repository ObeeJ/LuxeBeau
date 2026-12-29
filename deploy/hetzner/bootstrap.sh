#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 Hetzner server. Run as root:
#   curl -fsSL <raw url>/bootstrap.sh | bash     (or copy it over and run it)
set -euo pipefail

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl git ufw unattended-upgrades fail2ban

# Docker
curl -fsSL https://get.docker.com | sh

# Firewall: SSH, HTTP, HTTPS only
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# 2 GB swap as a safety net
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

systemctl enable --now fail2ban unattended-upgrades
echo "Done. Next: git clone the repo to /opt/luxebeau, create deploy/hetzner/.env, run ./deploy.sh"
