# Pitane Mobility API v3 Integration

Production-ready integration for the Nomadia Group taxi website to request fare quotes and create ride bookings with Pitane Mobility API v3.

## Features

- **Quote Flow**: Real-time price quotes based on pickup/dropoff locations
- **Booking Flow**: Support for anonymous, linked, and standard bookings
- **Security**: API key protection, rate limiting, input validation, and sanitization
- **Reliability**: Exponential backoff retry logic for 5xx errors
- **Observability**: Comprehensive logging with PII redaction
- **Client Integration**: Unobtrusive JavaScript that preserves existing UI

## Architecture

```
┌─────────────┐         ┌──────────────┐         ┌─────────────┐
│   Browser   │────────▶│ Proxy Server │────────▶│  Pitane API │
│  (React UI) │  HTTPS  │  (Node.js)   │  HTTPS  │     v3.0.4  │
└─────────────┘         └──────────────┘         └─────────────┘
```

- **Browser**: Existing React booking form + client-integration.js
- **Proxy Server**: Express.js server with security, validation, retry logic
- **Pitane API**: External API (https://api.pitane.nl/v3)

## Installation

### 1. Install Dependencies

```bash
cd pitane-server
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and configure:

```bash
cp .env.example .env
```

Edit `.env` with your values:

```env
PITANE_API_KEY=your-actual-api-key-here
PITANE_BASE_URL=https://api.pitane.nl/v3
PORT=3001
ALLOWED_ORIGINS=http://localhost:5173,https://your-production-domain.com
```

**CRITICAL**: Never commit `.env` to version control. The `.gitignore` already excludes it.

### 3. Start the Server

**Development**:
```bash
npm run dev
```

**Production**:
```bash
npm start
```

### 4. Verify Health

```bash
curl http://localhost:3001/api/health
```

Expected response:
```json
{
  "status": "ok",
  "timestamp": "2025-10-07T16:23:56.000Z",
  "pitane": {
    "connected": true,
    "baseUrl": "https://api.pitane.nl/v3"
  }
}
```

## API Endpoints

### GET /api/health

Health check endpoint that verifies connectivity to Pitane API.

**Response**:
```json
{
  "status": "ok",
  "timestamp": "2025-10-07T16:23:56.000Z",
  "pitane": {
    "connected": true,
    "baseUrl": "https://api.pitane.nl/v3"
  }
}
```

### GET /api/price

Request a fare quote from Pitane.

**Query Parameters**:
- `pickup_address` (required): Pickup location
- `dropoff_address` (required): Dropoff location
- `pickup_datetime` (required): ISO 8601 datetime (e.g., `2025-10-10T09:30:00+02:00`)
- `passengers` (optional, default 1): Number of passengers (1-8)
- `luggage` (optional, default 0): Number of luggage items (0-20)
- `vehicle_type` (optional, default "standard"): Vehicle type

**Example Request**:
```bash
curl "http://localhost:3001/api/price?pickup_address=Rue%20Royale%202,%20Brussels&dropoff_address=Bakerstraat%201,%20Brussels&pickup_datetime=2025-10-10T09:30:00+02:00&passengers=2&luggage=1"
```

**Response**:
```json
{
  "price": 45,
  "currency": "EUR",
  "quote_id": "quote-abc123",
  "expires_at": "2025-10-10T09:45:00.000Z",
  "distance_km": 12.5,
  "duration_minutes": 25
}
```

### POST /api/book

Create a booking in Pitane.

**Headers**:
- `Content-Type: application/json`
- `Idempotency-Key` (optional): Unique key to prevent duplicate bookings

**Request Body** (Anonymous Booking):
```json
{
  "pickup_address": "Rue Royale 2, Brussels",
  "dropoff_address": "Bakerstraat 1, Brussels",
  "pickup_datetime": "2025-10-10T09:30:00+02:00",
  "passengers": 1,
  "luggage": 0,
  "anonymous": true,
  "phone": "+32477975359"
}
```

**Request Body** (Standard Booking):
```json
{
  "pickup_address": "Rue Royale 2, Brussels",
  "dropoff_address": "Bakerstraat 1, Brussels",
  "pickup_datetime": "2025-10-10T09:30:00+02:00",
  "passengers": 2,
  "luggage": 1,
  "name": "John Doe",
  "phone": "+32477975359",
  "email": "john@example.com",
  "vehicle_type": "standard",
  "quote_id": "quote-abc123"
}
```

**Request Body** (Linked Booking):
```json
{
  "pickup_address": "Rue Royale 2, Brussels",
  "dropoff_address": "Bakerstraat 1, Brussels",
  "pickup_datetime": "2025-10-10T09:30:00+02:00",
  "passengers": 1,
  "client_profile_id": "profile-xyz789",
  "quote_id": "quote-abc123"
}
```

**Response**:
```json
{
  "success": true,
  "booking_id": "booking-123456",
  "status": "confirmed",
  "pickup_address": "Rue Royale 2, Brussels",
  "dropoff_address": "Bakerstraat 1, Brussels",
  "pickup_datetime": "2025-10-10T09:30:00+02:00",
  "confirmation_code": "ABC123",
  "driver_info": { ... },
  "vehicle_info": { ... },
  "price": 45
}
```

## Client-Side Integration

### Method 1: Direct Integration (React)

For the existing Nomadia Group React app, integrate directly in the Booking.tsx component:

1. Update the booking form to call Pitane API proxy instead of current backend
2. The `client-integration.js` provides a reference implementation

### Method 2: Script Tag Integration

For HTML pages, include the script:

```html
<script>
  window.PITANE_API_URL = 'http://localhost:3001';
</script>
<script src="/pitane-integration.js"></script>
```

The script automatically:
- Detects booking forms (forms with pickup/dropoff fields)
- Adds price quote functionality with debouncing
- Intercepts form submission to call Pitane API
- Disables submit button during processing
- Shows localized success/error messages

### Manual Integration Example

```javascript
// Get a price quote
const quote = await fetch('http://localhost:3001/api/price?' + new URLSearchParams({
  pickup_address: 'Brussels Airport',
  dropoff_address: 'Grand Place, Brussels',
  pickup_datetime: '2025-10-10T14:30:00+02:00',
  passengers: 2
})).then(r => r.json());

console.log('Price:', quote.price, quote.currency);

// Create a booking
const booking = await fetch('http://localhost:3001/api/book', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    pickup_address: 'Brussels Airport',
    dropoff_address: 'Grand Place, Brussels',
    pickup_datetime: '2025-10-10T14:30:00+02:00',
    passengers: 2,
    name: 'John Doe',
    phone: '+32477975359',
    quote_id: quote.quote_id
  })
}).then(r => r.json());

console.log('Booking ID:', booking.booking_id);
```

## Testing

### Manual Testing with curl

**1. Test Health Check**:
```bash
curl http://localhost:3001/api/health
```

**2. Test Price Quote**:
```bash
curl -G "http://localhost:3001/api/price" \
  --data-urlencode "pickup_address=Brussels Airport, Zaventem" \
  --data-urlencode "dropoff_address=Grand Place, Brussels" \
  --data-urlencode "pickup_datetime=2025-10-10T14:30:00+02:00" \
  --data-urlencode "passengers=2"
```

**3. Test Anonymous Booking**:
```bash
curl -X POST http://localhost:3001/api/book \
  -H "Content-Type: application/json" \
  -d '{
    "pickup_address": "Brussels Airport, Zaventem",
    "dropoff_address": "Grand Place, Brussels",
    "pickup_datetime": "2025-10-10T14:30:00+02:00",
    "passengers": 2,
    "anonymous": true
  }'
```

**4. Test Standard Booking**:
```bash
curl -X POST http://localhost:3001/api/book \
  -H "Content-Type: application/json" \
  -d '{
    "pickup_address": "Brussels Airport, Zaventem",
    "dropoff_address": "Grand Place, Brussels",
    "pickup_datetime": "2025-10-10T14:30:00+02:00",
    "passengers": 2,
    "luggage": 1,
    "name": "Test User",
    "phone": "+32477975359",
    "email": "test@example.com",
    "vehicle_type": "standard"
  }'
```

**5. Test with Personal Booking URL** (for development/testing):
```bash
# Update .env to use personal booking URL
PITANE_BASE_URL=https://tp.pitanelink.eu
PITANE_API_KEY=ABD2C9D9-2F4F-166B-AC45-1811E1A8EAEA

# Restart server and test
curl -X POST http://localhost:3001/api/book \
  -H "Content-Type: application/json" \
  -d '{ ... }'
```

### Automated Testing

Run the included test suite:

```bash
npm test
```

### Verify API Key Protection

**CRITICAL**: Verify the API key is never exposed to the browser:

1. Open browser DevTools (Network tab)
2. Submit a booking through the website
3. Inspect all requests - the `PITANE_API_KEY` should **never** appear
4. Check request headers, request body, and response body
5. Only the proxy server URL should be visible (e.g., `http://localhost:3001/api/book`)

## Security Checklist

### ✅ API Key Protection

- [ ] API key stored in `.env` file (not in source code)
- [ ] `.env` file in `.gitignore` (never committed to Git)
- [ ] Server-side only (never exposed to client)
- [ ] Verified in browser DevTools (Network tab)

### ✅ Server Security

- [ ] Rate limiting enabled (30 requests per 15 minutes)
- [ ] CORS configured with allowed origins
- [ ] Helmet.js security headers enabled
- [ ] Input validation and sanitization
- [ ] Request size limits (10MB)
- [ ] HTTPS in production (not HTTP)

### ✅ Data Protection

- [ ] PII redacted in server logs (phone, email)
- [ ] No sensitive data in error messages returned to client
- [ ] Idempotency keys for duplicate prevention

### ✅ Operational Security

- [ ] Server logs monitored for errors
- [ ] Health check endpoint monitored
- [ ] Failed authentication attempts logged
- [ ] Environment variables documented

## Deployment

### Production Deployment Steps

1. **Prepare Environment**:
   ```bash
   # Set production environment variables
   export NODE_ENV=production
   export PITANE_API_KEY=your-production-key
   export PITANE_BASE_URL=https://api.pitane.nl/v3
   export ALLOWED_ORIGINS=https://nomadia-group.be,https://www.nomadia-group.be
   ```

2. **Install Production Dependencies**:
   ```bash
   npm ci --production
   ```

3. **Start with Process Manager** (recommended: PM2):
   ```bash
   npm install -g pm2
   pm2 start server.js --name pitane-api
   pm2 save
   pm2 startup
   ```

4. **Setup Reverse Proxy** (nginx example):
   ```nginx
   server {
       listen 443 ssl;
       server_name api.nomadia-group.be;

       ssl_certificate /path/to/cert.pem;
       ssl_certificate_key /path/to/key.pem;

       location /api/ {
           proxy_pass http://localhost:3001;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection 'upgrade';
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_cache_bypass $http_upgrade;
       }
   }
   ```

5. **Enable Firewall**:
   ```bash
   ufw allow 443/tcp
   ufw allow 80/tcp
   ufw enable
   ```

6. **Setup Monitoring**:
   - Monitor `/api/health` endpoint (should return 200)
   - Alert on 5xx errors
   - Monitor rate limit hits
   - Track booking success/failure rates

### Docker Deployment (Optional)

Create `Dockerfile`:
```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --production
COPY . .
EXPOSE 3001
CMD ["node", "server.js"]
```

Build and run:
```bash
docker build -t pitane-api .
docker run -d \
  --name pitane-api \
  -p 3001:3001 \
  --env-file .env \
  --restart unless-stopped \
  pitane-api
```

### Rotating API Keys

To rotate the Pitane API key:

1. **Obtain new key** from Pitane support
2. **Test new key** in staging environment first
3. **Update production** `.env` file:
   ```bash
   PITANE_API_KEY=new-api-key-here
   ```
4. **Restart server**:
   ```bash
   pm2 restart pitane-api
   ```
5. **Verify health check**:
   ```bash
   curl https://api.nomadia-group.be/api/health
   ```
6. **Monitor logs** for any authentication errors
7. **Revoke old key** with Pitane after confirming new key works

## Troubleshooting

### Issue: "PITANE_API_KEY environment variable is required"

**Solution**: Create `.env` file with `PITANE_API_KEY=your-key-here`

### Issue: Health check returns 503 / "Unable to connect to Pitane API"

**Possible causes**:
- Invalid API key
- Network connectivity issue
- Pitane API is down
- Wrong PITANE_BASE_URL

**Solution**:
1. Verify API key is correct
2. Test connectivity: `curl https://api.pitane.nl/v3/health`
3. Check server logs for detailed error
4. Try personal booking URL for testing

### Issue: CORS error in browser console

**Solution**: Add your domain to `ALLOWED_ORIGINS` in `.env`:
```env
ALLOWED_ORIGINS=http://localhost:5173,https://nomadia-group.be
```

### Issue: Rate limit exceeded

**Solution**: Increase rate limits in `.env`:
```env
RATE_LIMIT_MAX_REQUESTS=100
```

Or optimize client code to reduce redundant requests.

### Issue: Bookings fail with "Service temporarily unavailable"

**Possible causes**:
- Pitane API experiencing issues
- Network timeout
- All retry attempts failed

**Solution**:
1. Check Pitane API status
2. Review server logs for detailed error
3. Test with curl to isolate issue
4. Contact Pitane support if persistent

## Logging

All requests and responses are logged with timestamps and redacted PII.

**Log Levels** (set via `LOG_LEVEL` in `.env`):
- `error`: Errors only
- `warn`: Errors + warnings (5xx retries)
- `info`: Normal operations (bookings, quotes) - **default**
- `debug`: Detailed request/response data

**Example log entries**:

```json
{"timestamp":"2025-10-07T16:23:56.789Z","level":"INFO","message":"Booking request received","requestId":"abc-123","ip":"192.168.1.1","anonymous":false}
{"timestamp":"2025-10-07T16:23:57.123Z","level":"INFO","message":"Booking successful","requestId":"abc-123","bookingId":"booking-123456"}
{"timestamp":"2025-10-07T16:24:00.456Z","level":"ERROR","message":"Booking failed","requestId":"def-456","error":"Invalid address","status":400}
```

**PII Redaction**:
- API keys: `[REDACTED]`
- Phone numbers: `+324****5359`
- Email addresses: `te***@example.com`

## Performance Optimization

### Recommendations

1. **Enable HTTP/2** in your reverse proxy
2. **Use Connection Pooling** if making many Pitane API calls
3. **Cache quote responses** for 30 seconds (if same route requested)
4. **Implement request queueing** for high traffic periods
5. **Scale horizontally** with multiple server instances + load balancer

### Current Limits

- Request body size: 10MB
- Rate limit: 30 requests per 15 minutes per IP
- Retry attempts: 3 (with exponential backoff)
- Timeout: Default fetch timeout

## Support & Contact

**For Pitane API issues**:
- Email: helpdesk@pitane.dev
- Phone: +31 (40) 74 40 545
- Documentation: https://pitane.dev/api/

**For integration issues**:
- Review this README
- Check server logs (`LOG_LEVEL=debug`)
- Test with curl commands above
- Verify API key and configuration

## License

MIT License - See LICENSE file for details

---

**Last Updated**: 2025-10-07  
**Version**: 1.0.0  
**Pitane API Version**: 3.0.4
