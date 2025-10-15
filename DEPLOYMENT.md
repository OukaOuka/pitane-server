# Pitane API - Production Deployment Guide

This guide provides step-by-step instructions for deploying the Pitane Mobility API integration to production.

## Pre-Deployment Checklist

- [ ] Pitane API key obtained from Pitane support
- [ ] Production server with Node.js 18+ installed
- [ ] SSL certificate for HTTPS
- [ ] Domain/subdomain configured (e.g., api.nomadia-group.be)
- [ ] Firewall rules configured
- [ ] Backup strategy in place

## Option 1: Direct Server Deployment

### 1. Prepare the Server

```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Install Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Verify installation
node --version  # Should show v20.x.x
npm --version
```

### 2. Deploy Application Files

```bash
# Create application directory
sudo mkdir -p /opt/pitane-api
sudo chown $USER:$USER /opt/pitane-api
cd /opt/pitane-api

# Upload files (use scp, rsync, or git)
# Example with rsync:
rsync -avz --exclude 'node_modules' \
  ./pitane-server/ user@server:/opt/pitane-api/

# Or clone from git:
git clone https://your-repo/pitane-api.git .
```

### 3. Install Dependencies

```bash
cd /opt/pitane-api
npm ci --production
```

### 4. Configure Environment

```bash
# Create production .env file
nano .env
```

```env
NODE_ENV=production
PORT=3001

PITANE_API_KEY=your-production-api-key-here
PITANE_BASE_URL=https://api.pitane.nl/v3

ALLOWED_ORIGINS=https://nomadia-group.be,https://www.nomadia-group.be

RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX_REQUESTS=30

LOG_LEVEL=info
```

**Secure the .env file**:
```bash
chmod 600 .env
sudo chown $USER:$USER .env
```

### 5. Install PM2 Process Manager

```bash
# Install PM2 globally
sudo npm install -g pm2

# Start application
pm2 start server.js --name pitane-api

# Save PM2 configuration
pm2 save

# Setup PM2 to start on system boot
pm2 startup systemd
# Follow the instructions output by the command above

# Verify it's running
pm2 status
pm2 logs pitane-api
```

### 6. Setup Nginx Reverse Proxy

```bash
# Install nginx
sudo apt install -y nginx

# Create nginx configuration
sudo nano /etc/nginx/sites-available/pitane-api
```

```nginx
server {
    listen 80;
    server_name api.nomadia-group.be;
    
    # Redirect HTTP to HTTPS
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name api.nomadia-group.be;

    # SSL configuration
    ssl_certificate /etc/letsencrypt/live/api.nomadia-group.be/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.nomadia-group.be/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;
    ssl_prefer_server_ciphers on;

    # Security headers
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-XSS-Protection "1; mode=block" always;

    # Proxy to Node.js application
    location /api/ {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        
        # Timeouts
        proxy_connect_timeout 60s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }

    # Health check endpoint (can be used for monitoring)
    location = /health {
        proxy_pass http://localhost:3001/api/health;
        access_log off;
    }
}
```

```bash
# Enable site
sudo ln -s /etc/nginx/sites-available/pitane-api /etc/nginx/sites-enabled/

# Test configuration
sudo nginx -t

# Restart nginx
sudo systemctl restart nginx
```

### 7. Setup SSL with Let's Encrypt

```bash
# Install certbot
sudo apt install -y certbot python3-certbot-nginx

# Obtain certificate
sudo certbot --nginx -d api.nomadia-group.be

# Test auto-renewal
sudo certbot renew --dry-run
```

### 8. Configure Firewall

```bash
# Allow SSH, HTTP, HTTPS
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp

# Enable firewall
sudo ufw enable

# Verify rules
sudo ufw status
```

### 9. Verify Deployment

```bash
# Test health check
curl https://api.nomadia-group.be/api/health

# Test from different location
curl https://api.nomadia-group.be/api/price?pickup_address=Test&dropoff_address=Test2&pickup_datetime=2025-10-15T10:00:00+02:00
```

## Option 2: Docker Deployment

### 1. Create Dockerfile

Already included in the project. If not, create:

```dockerfile
FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --production

COPY . .

EXPOSE 3001

USER node

CMD ["node", "server.js"]
```

### 2. Create docker-compose.yml

```yaml
version: '3.8'

services:
  pitane-api:
    build: .
    container_name: pitane-api
    restart: unless-stopped
    ports:
      - "3001:3001"
    env_file:
      - .env
    environment:
      - NODE_ENV=production
    volumes:
      - ./logs:/app/logs
    healthcheck:
      test: ["CMD", "wget", "-q", "--spider", "http://localhost:3001/api/health"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 40s
```

### 3. Deploy with Docker

```bash
# Build image
docker-compose build

# Start container
docker-compose up -d

# View logs
docker-compose logs -f

# Check status
docker-compose ps
```

## Post-Deployment Steps

### 1. Setup Monitoring

**Health Check Monitoring** (using cron + curl):

```bash
# Create monitoring script
sudo nano /usr/local/bin/check-pitane-health.sh
```

```bash
#!/bin/bash
HEALTH_URL="https://api.nomadia-group.be/api/health"
ALERT_EMAIL="admin@nomadia-group.be"

response=$(curl -s -o /dev/null -w "%{http_code}" "$HEALTH_URL")

if [ "$response" != "200" ]; then
    echo "Pitane API health check failed with status $response" | \
        mail -s "ALERT: Pitane API Down" "$ALERT_EMAIL"
fi
```

```bash
# Make executable
sudo chmod +x /usr/local/bin/check-pitane-health.sh

# Add to cron (every 5 minutes)
crontab -e
```

Add line:
```
*/5 * * * * /usr/local/bin/check-pitane-health.sh
```

### 2. Setup Log Rotation

```bash
sudo nano /etc/logrotate.d/pitane-api
```

```
/opt/pitane-api/logs/*.log {
    daily
    rotate 14
    compress
    delaycompress
    notifempty
    create 0640 www-data www-data
    sharedscripts
    postrotate
        pm2 reloadLogs
    endscript
}
```

### 3. Configure Backups

```bash
# Create backup script
sudo nano /usr/local/bin/backup-pitane-config.sh
```

```bash
#!/bin/bash
BACKUP_DIR="/var/backups/pitane-api"
DATE=$(date +%Y%m%d_%H%M%S)

mkdir -p "$BACKUP_DIR"
tar -czf "$BACKUP_DIR/pitane-api-$DATE.tar.gz" \
    /opt/pitane-api/.env \
    /opt/pitane-api/package.json

# Keep only last 30 backups
find "$BACKUP_DIR" -name "pitane-api-*.tar.gz" -mtime +30 -delete
```

```bash
# Make executable and add to daily cron
sudo chmod +x /usr/local/bin/backup-pitane-config.sh
echo "0 2 * * * /usr/local/bin/backup-pitane-config.sh" | sudo crontab -
```

## Updating the Application

### Rolling Update (Zero Downtime)

```bash
cd /opt/pitane-api

# Pull latest code
git pull origin main

# Install dependencies
npm ci --production

# Reload PM2 (graceful restart)
pm2 reload pitane-api

# Verify health
curl https://api.nomadia-group.be/api/health
```

### Rollback Procedure

```bash
# Revert to previous commit
git log --oneline -n 10  # Find commit hash
git checkout <previous-commit-hash>

# Reinstall dependencies
npm ci --production

# Restart
pm2 restart pitane-api
```

## Monitoring & Maintenance

### View Logs

```bash
# PM2 logs
pm2 logs pitane-api

# Last 100 lines
pm2 logs pitane-api --lines 100

# Real-time error logs only
pm2 logs pitane-api --err
```

### Performance Monitoring

```bash
# PM2 monitoring dashboard
pm2 monit

# System resource usage
pm2 list
```

### Database of Common Issues

| Issue | Solution |
|-------|----------|
| Server won't start | Check `.env` file exists and has correct permissions |
| CORS errors | Add origin to `ALLOWED_ORIGINS` in `.env` |
| Rate limit too aggressive | Increase `RATE_LIMIT_MAX_REQUESTS` |
| Pitane API errors | Check API key, verify Pitane API status |
| Memory leaks | Restart: `pm2 restart pitane-api` |

## Security Hardening

### 1. Restrict API Access (Optional)

If API should only be accessible from your main website:

```nginx
# In nginx config, add IP whitelist
location /api/ {
    # Only allow from your website server
    allow 123.45.67.89;
    deny all;
    
    proxy_pass http://localhost:3001;
    # ... rest of config
}
```

### 2. Enable Fail2Ban

```bash
sudo apt install -y fail2ban

# Create filter for repeated failed requests
sudo nano /etc/fail2ban/filter.d/pitane-api.conf
```

```ini
[Definition]
failregex = .*\"level\":\"ERROR\".*\"ip\":\"<HOST>\".*
ignoreregex =
```

```bash
# Configure jail
sudo nano /etc/fail2ban/jail.local
```

```ini
[pitane-api]
enabled = true
port = 80,443
filter = pitane-api
logpath = /opt/pitane-api/logs/*.log
maxretry = 10
bantime = 3600
```

```bash
# Restart fail2ban
sudo systemctl restart fail2ban
```

## Scaling for High Traffic

### Horizontal Scaling with PM2 Cluster Mode

```bash
# Stop current instance
pm2 delete pitane-api

# Start in cluster mode (use all CPU cores)
pm2 start server.js --name pitane-api -i max

# Or specify number of instances
pm2 start server.js --name pitane-api -i 4

# Save configuration
pm2 save
```

### Load Balancer Setup

For very high traffic, deploy multiple servers behind a load balancer (AWS ALB, nginx, HAProxy).

## Troubleshooting

### Debug Mode

```bash
# Temporarily enable debug logging
pm2 restart pitane-api --update-env --log-date-format "YYYY-MM-DD HH:mm:ss"
pm2 env pitane-api  # View environment

# Set debug level
pm2 set pitane-api:LOG_LEVEL debug
pm2 restart pitane-api
```

### Common Commands

```bash
# Check if process is running
pm2 status

# View real-time logs
pm2 logs pitane-api --lines 50

# Restart application
pm2 restart pitane-api

# Stop application
pm2 stop pitane-api

# View process info
pm2 info pitane-api

# Monitor CPU/Memory
pm2 monit
```

## Support Contacts

- **Pitane Support**: helpdesk@pitane.dev | +31 (40) 74 40 545
- **Server Issues**: Your hosting provider
- **SSL Issues**: Let's Encrypt community forum

---

**Last Updated**: 2025-10-07
