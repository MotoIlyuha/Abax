#!/usr/bin/env bash
# Одноразовая настройка отдельного VPS после утверждения DNS.
set -euo pipefail

if [[ $EUID != 0 || $# != 2 ]]; then
  echo 'Запуск под root: bash setup-vps.sh SSH_PUBLIC_KEY_FILE ACME_EMAIL' >&2
  exit 2
fi
if [[ -e /etc/abax/abax.env || -e /opt/abax/current ]]; then
  echo 'Preview требует отдельный VPS' >&2
  exit 2
fi
key=$(cat -- "$1")
cd -- "$(dirname -- "$0")"
[[ "$key" =~ ^ssh-ed25519[[:space:]][A-Za-z0-9+/=]+([[:space:]][A-Za-z0-9_.@-]+)?$ ]]
acme_email=$2
node -e 'if (Number(process.versions.node.split(".")[0]) !== 22) process.exit(1)'
for tool in nginx haproxy certbot docker htpasswd openssl python3 visudo sudo; do
  command -v "$tool" > /dev/null
done
docker compose version >/dev/null

id abax-preview >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin abax-preview
id abax-preview-deploy >/dev/null 2>&1 || useradd --system --create-home --shell /bin/sh abax-preview-deploy
install -d -m 0755 /etc/abax-preview /var/www/abax-preview-acme
install -d -m 0755 -o abax-preview-deploy -g abax-preview-deploy /opt/abax-preview /opt/abax-preview/releases
install -d -m 0700 /home/abax-preview-deploy/.ssh
printf 'restrict,command="/usr/local/sbin/abax-preview-receive" %s\n' "$key" > /home/abax-preview-deploy/.ssh/authorized_keys
chmod 0600 /home/abax-preview-deploy/.ssh/authorized_keys
chown -R abax-preview-deploy:abax-preview-deploy /home/abax-preview-deploy/.ssh

install -m 0755 receive.py /usr/local/sbin/abax-preview-receive
install -m 0644 abax-preview.service /etc/systemd/system/abax-preview.service
sudo_rule=$(mktemp)
trap 'rm -f -- "$sudo_rule"' EXIT
printf '%s\n' 'abax-preview-deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart abax-preview.service, /usr/bin/systemctl stop abax-preview.service' > "$sudo_rule"
visudo -cf "$sudo_rule"
install -m 0440 "$sudo_rule" /etc/sudoers.d/abax-preview-deploy

if [[ ! -e /etc/abax-preview/server.env && ! -e /etc/abax-preview/livekit.yaml ]]; then
  api_key=$(openssl rand -hex 16)
  api_secret=$(openssl rand -hex 32)
  jwt_secret=$(openssl rand -hex 32)
  (
    umask 077
    sed -e "s/^LIVEKIT_API_KEY=.*/LIVEKIT_API_KEY=$api_key/" \
      -e "s/^LIVEKIT_API_SECRET=.*/LIVEKIT_API_SECRET=$api_secret/" \
      -e "s/^JWT_SECRET=.*/JWT_SECRET=$jwt_secret/" server.env.example > /etc/abax-preview/server.env
    sed -e "s/REPLACE_PREVIEW_KEY/$api_key/" \
      -e "s/REPLACE_PREVIEW_SECRET/$api_secret/" livekit.yaml.example > /etc/abax-preview/livekit.yaml
  )
elif [[ ! -s /etc/abax-preview/server.env || ! -s /etc/abax-preview/livekit.yaml ]]; then
  echo 'Нужна согласованная пара server.env и livekit.yaml' >&2
  exit 1
fi

if [[ ! -e /etc/abax-preview/testers.htpasswd ]]; then
  install -g www-data -m 0640 /dev/null /etc/abax-preview/testers.htpasswd
fi
install -m 0644 nginx-acme.conf /etc/nginx/conf.d/abax-preview-acme.conf
nginx -t
systemctl enable --now nginx
systemctl reload nginx

certbot certonly --non-interactive --agree-tos --email "$acme_email" --webroot \
  --webroot-path /var/www/abax-preview-acme --cert-name abax-preview --keep-until-expiring \
  -d preview.abaxboard.ru -d calls.abaxboard.ru -d turn.abaxboard.ru

install -m 0644 compose.yaml /etc/abax-preview/compose.yaml
install -m 0644 nginx.conf /etc/nginx/conf.d/abax-preview.conf
install -m 0644 haproxy.cfg /etc/haproxy/haproxy.cfg
install -m 0755 cert-renew.sh /etc/letsencrypt/renewal-hooks/deploy/abax-preview
nginx -t
haproxy -c -f /etc/haproxy/haproxy.cfg
docker compose -p abax-preview -f /etc/abax-preview/compose.yaml up -d
systemctl reload nginx
systemctl enable --now haproxy
systemctl reload haproxy
systemctl enable --now certbot.timer
systemctl daemon-reload
systemctl enable abax-preview.service
