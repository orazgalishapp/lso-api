#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 server at PS Cloud. Run as root (deploy.sh --setup does it).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

echo "→ System updates"
apt-get update -q
apt-get upgrade -yq
apt-get install -yq docker.io docker-compose-v2 rsync ufw fail2ban unattended-upgrades openssl
systemctl enable --now docker fail2ban unattended-upgrades

echo "→ Swap (building the website needs ~2 GB of memory)"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "→ SSH: keys only, no passwords"
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl reload ssh || systemctl reload sshd || true

echo "→ Firewall: only SSH, HTTP, HTTPS"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 443/udp >/dev/null
# Video lessons (LiveKit media): TCP fallback and UDP.
ufw allow 7881/tcp >/dev/null
ufw allow 7882/udp >/dev/null
# LiveKit wants bigger UDP buffers for smooth video.
printf 'net.core.rmem_max=5000000\nnet.core.rmem_default=5000000\n' > /etc/sysctl.d/90-livekit.conf
sysctl -p /etc/sysctl.d/90-livekit.conf >/dev/null
ufw --force enable >/dev/null

mkdir -p /opt/uilearn/{api,web,deploy}
echo "✓ Server ready"
