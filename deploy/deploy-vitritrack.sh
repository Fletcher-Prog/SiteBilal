#!/bin/bash
set -euo pipefail

APP_DIR="/root/VitriTrack"
COMPOSE_DIR="$APP_DIR/deploy/docker"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

echo "=== VitriTrack Deploy — $TIMESTAMP ==="

# 1. Extract archive from stdin to temp dir
TEMP_DIR=$(mktemp -d)
trap 'rm -rf "$TEMP_DIR"' EXIT
tar xzf - -C "$TEMP_DIR"

# 2. Rsync to app directory (preserve .env and data volume)
mkdir -p "$APP_DIR"
rsync -a --delete \
  --exclude='deploy/docker/.env' \
  --exclude='data/' \
  "$TEMP_DIR/" "$APP_DIR/"

# 3. Ensure .env exists
if [ ! -f "$COMPOSE_DIR/.env" ]; then
  echo "JWT_SECRET=$(openssl rand -hex 32)" > "$COMPOSE_DIR/.env"
  echo "⚠️  Created default .env — update JWT_SECRET if needed"
fi
chmod 600 "$COMPOSE_DIR/.env"

# 3b. HTTPS automatique : Caddy (conteneur) occupe 80/443, l'app n'est plus publiée directement
sed -i '/^APP_PORT=/d' "$COMPOSE_DIR/.env"
if ! grep -q '^DOMAIN=' "$COMPOSE_DIR/.env"; then
  # IP publique du serveur, puis son nom DNS inverse (ex. srvXXXX.hstgr.cloud) s'il pointe bien vers cette IP
  IP=$(ip -4 route get 1.1.1.1 | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}')
  # Vérification via un résolveur public : /etc/hosts fait pointer le nom du serveur sur 127.0.1.1
  NAME=$(dig +short -x "$IP" @1.1.1.1 2>/dev/null | head -1 | sed 's/\.$//' || true)
  if [ -n "$NAME" ] && dig +short A "$NAME" @1.1.1.1 2>/dev/null | grep -qx "$IP"; then
    DOMAIN="$NAME"
  else
    DOMAIN="${IP//./-}.sslip.io"
  fi
  echo "DOMAIN=$DOMAIN" >> "$COMPOSE_DIR/.env"
  echo "🔒 Domaine HTTPS détecté : $DOMAIN"
fi

# 4. Sauvegarde de la base avant de toucher à quoi que ce soit (copie cohérente via SQLite, 15 dernières gardées)
cd "$COMPOSE_DIR"
BACKUP_DIR=/root/backups
mkdir -p "$BACKUP_DIR"
if docker compose ps --status running --services 2>/dev/null | grep -qx app; then
  if docker compose exec -T app node -e "require('better-sqlite3')(process.env.DB_PATH).backup('/tmp/backup.db').then(()=>process.exit(0),e=>{console.error(e);process.exit(1)})" \
     && docker compose cp app:/tmp/backup.db "$BACKUP_DIR/vitritrack-$TIMESTAMP.db"; then
    echo "💾 Sauvegarde : $BACKUP_DIR/vitritrack-$TIMESTAMP.db"
  else
    echo "❌ Sauvegarde impossible : déploiement annulé (les données restent intactes)"; exit 1
  fi
  ls -1t "$BACKUP_DIR"/vitritrack-*.db | tail -n +16 | xargs -r rm -f
fi

# 5. Build and restart
docker compose up -d --build --remove-orphans
docker image prune -f >/dev/null

# 6. Le script de déploiement se met à jour lui-même depuis le dépôt (remplacement atomique)
cp "$APP_DIR/deploy/deploy-vitritrack.sh" /usr/local/bin/.deploy-vitritrack.new
chmod 755 /usr/local/bin/.deploy-vitritrack.new
mv /usr/local/bin/.deploy-vitritrack.new /usr/local/bin/deploy-vitritrack

echo "✅ VitriTrack deployed successfully — https://$(grep '^DOMAIN=' "$COMPOSE_DIR/.env" | cut -d= -f2)"
