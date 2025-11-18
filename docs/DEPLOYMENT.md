# Guía de Deployment - ENTRGO España

## 📋 Pre-requisitos

### Servidor Hetzner VPS

Especificaciones mínimas recomendadas:
- **CPU**: 4 vCPUs
- **RAM**: 8 GB
- **Storage**: 80 GB SSD
- **OS**: Ubuntu 22.04 LTS
- **Costo estimado**: €20-30/mes

### Dominio y DNS

1. Registrar dominio: `entrgo.es`
2. Configurar DNS A records:
   ```
   @ -> [Server IP]
   www -> [Server IP]
   api -> [Server IP]
   ```

## 🚀 Deployment Paso a Paso

### 1. Preparar Servidor

```bash
# Conectar al servidor
ssh root@your-server-ip

# Actualizar sistema
apt update && apt upgrade -y

# Instalar dependencias
apt install -y git curl wget

# Instalar Docker
curl -fsSL https://get.docker.com | sh

# Instalar Docker Compose
curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
chmod +x /usr/local/bin/docker-compose

# Instalar Node.js (opcional para desarrollo)
curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
apt install -y nodejs
```

### 2. Configurar Firewall

```bash
# Instalar UFW
apt install -y ufw

# Configurar reglas
ufw default deny incoming
ufw default allow outgoing
ufw allow ssh
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 3000/tcp  # API (temporal - usar reverse proxy en producción)

# Activar firewall
ufw enable
```

### 3. Clonar Repositorio

```bash
# Crear directorio de aplicación
mkdir -p /opt/entrgo
cd /opt/entrgo

# Clonar repositorio
git clone https://github.com/your-org/entrgo-spain.git .

# Configurar git
git config --global user.email "deploy@entrgo.es"
git config --global user.name "ENTRGO Deploy"
```

### 4. Configurar Variables de Entorno

```bash
# Copiar template
cp .env.example .env

# Editar configuración
nano .env
```

Configurar las siguientes variables **CRÍTICAS**:

```env
# PRODUCTION SETTINGS
NODE_ENV=production
PORT=3000

# Database - PostgreSQL
DATABASE_URL=postgresql://entrgo_user:STRONG_PASSWORD@postgres:5432/entrgo_db
DB_PASSWORD=STRONG_PASSWORD

# Redis
REDIS_URL=redis://redis:6379
REDIS_PASSWORD=STRONG_PASSWORD

# Security - ¡GENERAR NUEVOS SECRETOS!
JWT_SECRET=$(openssl rand -hex 32)
API_KEY_SALT=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 16)

# Stripe - Usar LIVE keys
STRIPE_SECRET_KEY=sk_live_...
STRIPE_PUBLISHABLE_KEY=pk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...

# Claude AI
CLAUDE_API_KEY=sk-ant-...

# Twilio
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_WHATSAPP_NUMBER=whatsapp:+34...

# SendGrid
SENDGRID_API_KEY=SG...
SENDGRID_FROM_EMAIL=noreply@entrgo.es

# URLs
APP_URL=https://entrgo.es
FRONTEND_URL=https://entrgo.es
API_URL=https://api.entrgo.es
```

**Generar secretos seguros:**

```bash
# JWT Secret
openssl rand -hex 32

# API Key Salt
openssl rand -hex 32

# Encryption Key (32 chars)
openssl rand -hex 16
```

### 5. Construir y Desplegar

```bash
# Construir imágenes
docker-compose build

# Iniciar servicios
docker-compose up -d

# Verificar estado
docker-compose ps

# Ver logs
docker-compose logs -f app
```

### 6. Inicializar Base de Datos

```bash
# Esperar a que PostgreSQL esté listo
sleep 10

# La base de datos se inicializa automáticamente con init-db.sql
# Verificar
docker-compose exec postgres psql -U entrgo_user -d entrgo_db -c "SELECT COUNT(*) FROM users;"
```

### 7. Configurar SSL/TLS con Let's Encrypt

```bash
# Instalar Certbot
apt install -y certbot python3-certbot-nginx

# Instalar Nginx
apt install -y nginx

# Configurar Nginx como reverse proxy
cat > /etc/nginx/sites-available/entrgo <<EOF
server {
    listen 80;
    server_name api.entrgo.es;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
    }
}
EOF

# Habilitar sitio
ln -s /etc/nginx/sites-available/entrgo /etc/nginx/sites-enabled/

# Test configuración
nginx -t

# Reload Nginx
systemctl reload nginx

# Obtener certificado SSL
certbot --nginx -d api.entrgo.es -d entrgo.es
```

### 8. Configurar Auto-Renewal de SSL

```bash
# Test renewal
certbot renew --dry-run

# Configurar cron job
echo "0 0 1 * * certbot renew --quiet" | crontab -
```

### 9. Configurar Monitoring

```bash
# Acceder a Grafana
# http://your-server-ip:3001
# Usuario: admin
# Password: admin (cambiar inmediatamente)

# Configurar data source Prometheus
# URL: http://prometheus:9090

# Importar dashboards desde monitoring/grafana/dashboards/
```

### 10. Health Checks

```bash
# Health check API
curl http://localhost:3000/health

# Metrics
curl http://localhost:3000/metrics

# Prometheus
curl http://localhost:9090

# Grafana
curl http://localhost:3001
```

## 🔄 Actualizaciones y Rollback

### Actualizar a Nueva Versión

```bash
cd /opt/entrgo

# Pull cambios
git pull origin main

# Rebuild y restart
docker-compose build
docker-compose up -d

# Verificar logs
docker-compose logs -f app
```

### Rollback a Versión Anterior

```bash
# Ver commits
git log --oneline

# Rollback a commit específico
git checkout [commit-hash]

# Rebuild
docker-compose build
docker-compose up -d
```

## 💾 Backup Strategy

### Backup Automático de Base de Datos

```bash
# Crear script de backup
cat > /opt/entrgo/backup.sh <<'EOF'
#!/bin/bash
BACKUP_DIR="/opt/entrgo/backups"
DATE=$(date +%Y%m%d_%H%M%S)

mkdir -p $BACKUP_DIR

# Backup PostgreSQL
docker-compose exec -T postgres pg_dump -U entrgo_user entrgo_db > $BACKUP_DIR/db_$DATE.sql

# Backup Redis
docker-compose exec -T redis redis-cli SAVE
docker cp $(docker-compose ps -q redis):/data/dump.rdb $BACKUP_DIR/redis_$DATE.rdb

# Comprimir
tar -czf $BACKUP_DIR/backup_$DATE.tar.gz $BACKUP_DIR/db_$DATE.sql $BACKUP_DIR/redis_$DATE.rdb

# Limpiar archivos antiguos (mantener últimos 30 días)
find $BACKUP_DIR -name "*.tar.gz" -mtime +30 -delete

echo "Backup completed: backup_$DATE.tar.gz"
EOF

chmod +x /opt/entrgo/backup.sh
```

### Configurar Cron para Backups Diarios

```bash
# Agregar a crontab
crontab -e

# Agregar línea (backup diario a las 2 AM)
0 2 * * * /opt/entrgo/backup.sh >> /var/log/entrgo-backup.log 2>&1
```

### Restaurar desde Backup

```bash
# Restaurar PostgreSQL
cat backups/db_YYYYMMDD_HHMMSS.sql | docker-compose exec -T postgres psql -U entrgo_user entrgo_db

# Restaurar Redis
docker cp backups/redis_YYYYMMDD_HHMMSS.rdb $(docker-compose ps -q redis):/data/dump.rdb
docker-compose restart redis
```

## 📊 Monitoring & Alertas

### Configurar Uptime Monitoring

Usar servicios como:
- [UptimeRobot](https://uptimerobot.com/) - Gratis hasta 50 monitores
- [Pingdom](https://www.pingdom.com/)
- [StatusCake](https://www.statuscake.com/)

Configurar checks para:
- `https://api.entrgo.es/health` - cada 5 minutos
- `https://api.entrgo.es/metrics` - cada 10 minutos

### Alertas por Email

Configurar alertas para:
- API down (>5 minutos)
- Error rate >1%
- P95 latency >500ms
- Disk usage >80%
- Memory usage >85%

## 🔐 Seguridad Post-Deployment

### 1. Cambiar Passwords por Defecto

```bash
# Grafana
docker-compose exec grafana grafana-cli admin reset-admin-password NEW_PASSWORD

# PostgreSQL
docker-compose exec postgres psql -U postgres -c "ALTER USER entrgo_user WITH PASSWORD 'NEW_STRONG_PASSWORD';"
```

### 2. Configurar Fail2Ban

```bash
# Instalar Fail2Ban
apt install -y fail2ban

# Configurar jail para SSH
cat > /etc/fail2ban/jail.local <<EOF
[sshd]
enabled = true
port = ssh
filter = sshd
logpath = /var/log/auth.log
maxretry = 3
bantime = 3600
EOF

# Restart Fail2Ban
systemctl restart fail2ban
```

### 3. Hardening SSH

```bash
# Editar config SSH
nano /etc/ssh/sshd_config

# Cambiar:
PermitRootLogin no
PasswordAuthentication no
PubkeyAuthentication yes

# Restart SSH
systemctl restart sshd
```

### 4. Configurar Auto-Updates

```bash
# Instalar unattended-upgrades
apt install -y unattended-upgrades

# Configurar
dpkg-reconfigure -plow unattended-upgrades
```

## 📈 Scaling

### Horizontal Scaling

Para escalar horizontalmente:

1. **Load Balancer**: Configurar Nginx/HAProxy
2. **Multiple Instances**: Ejecutar múltiples contenedores de app
3. **Shared State**: Redis para sesiones
4. **Database**: PostgreSQL replication

```bash
# Escalar app a 3 instancias
docker-compose up -d --scale app=3
```

### Vertical Scaling

Actualizar VPS a plan superior en Hetzner:
- 8 vCPUs / 16 GB RAM (€40-50/mes)
- 16 vCPUs / 32 GB RAM (€80-100/mes)

## 🆘 Troubleshooting

### Aplicación no inicia

```bash
# Ver logs
docker-compose logs app

# Verificar variables de entorno
docker-compose exec app env | grep -E "DATABASE|REDIS|STRIPE"

# Restart
docker-compose restart app
```

### Error de conexión a PostgreSQL

```bash
# Verificar estado
docker-compose ps postgres

# Ver logs
docker-compose logs postgres

# Test conexión
docker-compose exec postgres psql -U entrgo_user -d entrgo_db -c "SELECT 1;"
```

### Error de conexión a Redis

```bash
# Verificar estado
docker-compose ps redis

# Test conexión
docker-compose exec redis redis-cli ping
```

### Alto uso de CPU/Memoria

```bash
# Monitorear recursos
docker stats

# Ver procesos
docker-compose top

# Restart si es necesario
docker-compose restart
```

## 📞 Soporte

Para problemas de deployment:
- **Email**: devops@entrgo.es
- **Slack**: #deployment
- **On-call**: +34 XXX XXX XXX

---

**Última actualización**: 2024-01-15
