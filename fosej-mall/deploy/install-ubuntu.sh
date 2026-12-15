#!/usr/bin/env bash
# FOSEJ Mall installer for Ubuntu 24.04 (e.g. AWS Lightsail, Seoul). Run once as: sudo bash install-ubuntu.sh
set -euo pipefail
REPO=https://github.com/fos4615-sudo/suriking.git
APP=/opt/fosej/fosej-mall
[ "$(id -u)" = 0 ] || { echo "sudo 로 실행해 주세요."; exit 1; }

echo "== 1/7 기본 패키지"
apt-get update -y
apt-get install -y curl git ufw debian-keyring debian-archive-keyring apt-transport-https gnupg

echo "== 2/7 Node.js 24"
if ! node -v 2>/dev/null | grep -q '^v24'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "== 3/7 Caddy (HTTPS 자동)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

echo "== 4/7 프로그램 내려받기"
id fosej >/dev/null 2>&1 || useradd --system --home /opt/fosej --shell /usr/sbin/nologin fosej
if [ -d /opt/fosej/.git ]; then git -C /opt/fosej pull --ff-only
elif [ -e /opt/fosej ] && [ -n "$(ls -A /opt/fosej 2>/dev/null)" ]; then echo "/opt/fosej 에 다른 파일이 있어 멈춥니다. 확인 후 다시 실행해 주세요."; exit 1
else git clone --depth 1 "$REPO" /opt/fosej; fi
cd "$APP" && npm ci --omit=dev
mkdir -p "$APP/data" && chown -R fosej:fosej "$APP/data" && chmod 700 "$APP/data"

echo "== 5/7 장부 비밀번호 (화면에 보이지 않습니다)"
mkdir -p /etc/fosej && chmod 700 /etc/fosej
if [ ! -s /etc/fosej/env ]; then
  read -r -s -p "장부 비밀번호: " PW; echo
  [ -n "$PW" ] || { echo "비밀번호가 비어 있습니다."; exit 1; }
  umask 077
  ESC=${PW//\\/\\\\}; ESC=${ESC//\"/\\\"}
  cat > /etc/fosej/env <<ENV
FOSEJ_VAULT_PASSWORD="$ESC"
FOSEJ_PUBLIC_ORIGINS=https://suriking.co.kr,https://www.suriking.co.kr,https://suriking.kr,https://www.suriking.kr
FOSEJ_ADSENSE=1
ENV
  unset PW ESC
fi
chmod 600 /etc/fosej/env

echo "== 6/7 서비스 등록"
install -m 644 "$APP/deploy/fosej.service" /etc/systemd/system/fosej.service
install -m 644 "$APP/deploy/Caddyfile" /etc/caddy/Caddyfile
install -m 755 "$APP/deploy/backup.sh" /usr/local/bin/fosej-backup
echo "30 3 * * * root /usr/local/bin/fosej-backup" > /etc/cron.d/fosej-backup
mkdir -p /var/log/caddy && chown caddy:caddy /var/log/caddy
systemctl daemon-reload
systemctl enable --now fosej
systemctl restart caddy

echo "== 7/7 방화벽"
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable

sleep 3
systemctl --no-pager --lines=5 status fosej || true
echo
echo "설치 완료. 도메인 연결(DNS)이 끝나면 https://suriking.co.kr 과 https://suriking.kr 에서 열립니다."
echo "새 장부라면 첫 관리자 설정키: sudo cat $APP/data/최초관리자-설정키.txt"
