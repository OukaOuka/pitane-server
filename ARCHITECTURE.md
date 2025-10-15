# 🏗️ Pitane API Integration - Architecture Documentation

## System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        CLIENT LAYER                              │
│                                                                   │
│  ┌──────────────────┐         ┌──────────────────────────────┐  │
│  │  React Website   │         │  client-integration.js       │  │
│  │  (Booking.tsx)   │────────▶│  - Auto-detect forms         │  │
│  │                  │         │  - Price quotes              │  │
│  │  - Form fields   │         │  - Submit handling           │  │
│  │  - User input    │         │  - Localized messages        │  │
│  │  - Validation    │         │  - NO API key exposure       │  │
│  └──────────────────┘         └──────────────────────────────┘  │
│           │                                │                      │
│           │                                │                      │
│           └────────────────────────────────┘                      │
│                              │                                    │
│                              │ HTTPS                              │
│                              │                                    │
└──────────────────────────────┼────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────┐
│                     PROXY SERVER LAYER                           │
│                     (Node.js + Express)                          │
│                                                                   │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │                    Security Middleware                     │  │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐ │  │
│  │  │ Helmet   │  │   CORS   │  │   Rate   │  │  Input   │ │  │
│  │  │ Headers  │─▶│ Whitelist│─▶│ Limiting │─▶│Validation│ │  │
│  │  └──────────┘  └──────────┘  └──────────┘  └──────────┘ │  │
│  └───────────────────────────────────────────────────────────┘  │
│                              │                                    │
│                              ▼                                    │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │                    API Endpoints                           │  │
│  │                                                             │  │
│  │  ┌─────────────────────────────────────────────────────┐  │  │
│  │  │ GET /api/health                                      │  │  │
│  │  │ • Verify server status                               │  │  │
│  │  │ • Check Pitane connectivity                          │  │  │
│  │  │ • Return health metrics                              │  │  │
│  │  └─────────────────────────────────────────────────────┘  │  │
│  │                                                             │  │
│  │  ┌─────────────────────────────────────────────────────┐  │  │
│  │  │ GET /api/price                                       │  │  │
│  │  │ • Validate query params                              │  │  │
│  │  │ • Sanitize input                                     │  │  │
│  │  │ • Call Pitane /quotes endpoint                       │  │  │
│  │  │ • Return: price, currency, quote_id, expires_at     │  │  │
│  │  └─────────────────────────────────────────────────────┘  │  │
│  │                                                             │  │
│  │  ┌─────────────────────────────────────────────────────┐  │  │
│  │  │ POST /api/book                                       │  │  │
│  │  │ • Validate request body                              │  │  │
│  │  │ • Determine booking mode:                            │  │  │
│  │  │   - Anonymous (minimal PII)                          │  │  │
│  │  │   - Linked (existing customer)                       │  │  │
│  │  │   - Standard (new customer)                          │  │  │
│  │  │ • Call appropriate Pitane endpoint                   │  │  │
│  │  │ • Return: booking_id, status, confirmation_code     │  │  │
│  │  └─────────────────────────────────────────────────────┘  │  │
│  └───────────────────────────────────────────────────────────┘  │
│                              │                                    │
│                              ▼                                    │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │                 Pitane API Client                          │  │
│  │  • Retry logic (exponential backoff)                      │  │
│  │  • Error handling (4xx, 5xx, network)                     │  │
│  │  • Request logging (with PII redaction)                   │  │
│  │  • Idempotency key injection                              │  │
│  │  • API key injection (from .env)                          │  │
│  └───────────────────────────────────────────────────────────┘  │
│                              │                                    │
│                              │ HTTPS                              │
│                              │ Authorization: Bearer ${API_KEY}   │
└──────────────────────────────┼────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────┐
│                      PITANE API LAYER                            │
│                   (api.pitane.nl/v3)                             │
│                                                                   │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │ POST /quotes          - Fare estimation                    │  │
│  │ POST /bookings        - Standard booking                   │  │
│  │ POST /bookings/anonymous - Anonymous booking               │  │
│  │ GET  /health          - API health check                   │  │
│  └───────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

## Data Flow

### 1. Price Quote Flow

```
User enters addresses → Client detects → Debounce (1s) → 
→ GET /api/price → Validate → Call Pitane /quotes → 
→ Return quote → Display price inline → Store quote_id
```

**Example**:
```javascript
// Client request
fetch('/api/price?pickup_address=Brussels&dropoff_address=Ghent&...')

// Server validation
validatePriceRequest({ pickup_address, dropoff_address, ... })

// Pitane API call (with retry)
POST https://api.pitane.nl/v3/quotes
{ origin, destination, pickup_time, passengers, ... }

// Response
{ price: 45, currency: 'EUR', quote_id: 'abc123', expires_at: '...' }
```

### 2. Booking Flow (Anonymous)

```
User fills form → User submits → Disable submit button → 
→ POST /api/book { anonymous: true } → Validate → 
→ Call Pitane /bookings/anonymous → Return booking_id → 
→ Show success message → Reset form
```

**Example**:
```javascript
// Client request
POST /api/book
{
  pickup_address: '...',
  dropoff_address: '...',
  pickup_datetime: '2025-10-15T14:30:00+02:00',
  passengers: 2,
  anonymous: true
}

// Server processing
validate() → sanitize() → 
POST https://api.pitane.nl/v3/bookings/anonymous
{
  origin: '...',
  destination: '...',
  pickup_time: '...',
  passengers: 2
}

// Response
{
  booking_id: 'booking-123',
  status: 'confirmed',
  confirmation_code: 'ABC123'
}
```

### 3. Booking Flow (Standard)

```
User fills form → User submits → 
→ POST /api/book { name, phone, email } → Validate → 
→ Create customer if needed → Create booking → 
→ Return booking_id + driver info
```

### 4. Error Handling Flow

```
Request → Validation error (4xx) → User-friendly message
Request → Pitane 5xx error → Retry (500ms) → Retry (1s) → Retry (2s) → 
→ Still failing → Return "Service unavailable" message
Request → Network error → Retry logic → Return "Network error" message
```

## Security Architecture

```
┌────────────────────────────────────────────────────────────┐
│                    Security Layers                          │
│                                                              │
│  Layer 1: Network                                            │
│  ├─ HTTPS only in production                                │
│  ├─ Firewall rules (ports 80, 443)                          │
│  └─ DDoS protection (optional WAF)                          │
│                                                              │
│  Layer 2: Application                                        │
│  ├─ Rate limiting (30 req/15min per IP)                     │
│  ├─ CORS whitelist (allowed origins only)                   │
│  ├─ Helmet.js security headers                              │
│  ├─ Request size limits (10MB)                              │
│  └─ No directory traversal                                  │
│                                                              │
│  Layer 3: Input                                              │
│  ├─ Type validation (string, number, date)                  │
│  ├─ Length validation (max 500 chars)                       │
│  ├─ Format validation (phone, email, ISO date)              │
│  ├─ Sanitization (trim, escape)                             │
│  └─ SQL injection prevention (no DB queries)                │
│                                                              │
│  Layer 4: API Key                                            │
│  ├─ Stored in .env file (server-side only)                  │
│  ├─ Never in source code                                    │
│  ├─ Never sent to client                                    │
│  ├─ Injected server-side only                               │
│  └─ Rotatable without code changes                          │
│                                                              │
│  Layer 5: Data Protection                                    │
│  ├─ PII redaction in logs                                   │
│  ├─ No sensitive data in error messages                     │
│  ├─ Idempotency keys for duplicates                         │
│  └─ HTTPS for data in transit                               │
└────────────────────────────────────────────────────────────┘
```

## Reliability Architecture

```
┌────────────────────────────────────────────────────────────┐
│                  Reliability Mechanisms                      │
│                                                              │
│  1. Retry Logic (Exponential Backoff)                       │
│     ┌──────────────────────────────────────────────────┐   │
│     │ Attempt 1 → 5xx error → Wait 500ms                │   │
│     │ Attempt 2 → 5xx error → Wait 1000ms               │   │
│     │ Attempt 3 → 5xx error → Wait 2000ms               │   │
│     │ All failed → Return error to user                 │   │
│     └──────────────────────────────────────────────────┘   │
│                                                              │
│  2. Health Monitoring                                        │
│     ┌──────────────────────────────────────────────────┐   │
│     │ GET /api/health every 30 seconds                  │   │
│     │ Check: Server running, Pitane accessible          │   │
│     │ Alert if status != 200 for 5 minutes             │   │
│     └──────────────────────────────────────────────────┘   │
│                                                              │
│  3. Graceful Degradation                                     │
│     ┌──────────────────────────────────────────────────┐   │
│     │ Pitane down? → Show friendly message              │   │
│     │ Network slow? → Show loading indicator            │   │
│     │ Validation fail? → Highlight specific fields      │   │
│     └──────────────────────────────────────────────────┘   │
│                                                              │
│  4. Duplicate Prevention                                     │
│     ┌──────────────────────────────────────────────────┐   │
│     │ Client: Disable submit button                     │   │
│     │ Server: Idempotency-Key header                    │   │
│     │ Pitane: Duplicate detection                       │   │
│     └──────────────────────────────────────────────────┘   │
└────────────────────────────────────────────────────────────┘
```

## Observability Architecture

```
┌────────────────────────────────────────────────────────────┐
│                    Logging & Monitoring                      │
│                                                              │
│  1. Structured Logging (JSON)                                │
│     {                                                        │
│       "timestamp": "2025-10-07T18:41:15.789Z",              │
│       "level": "INFO",                                       │
│       "message": "Booking request received",                │
│       "requestId": "abc-123",                               │
│       "ip": "192.168.1.1",                                  │
│       "anonymous": false                                    │
│     }                                                        │
│                                                              │
│  2. Log Levels                                               │
│     ERROR  → Critical failures only                         │
│     WARN   → Retries, degraded performance                  │
│     INFO   → Bookings, quotes, health checks (default)      │
│     DEBUG  → Detailed request/response data                 │
│                                                              │
│  3. PII Redaction                                            │
│     API Key   → [REDACTED]                                  │
│     Phone     → +324****5359                                │
│     Email     → te***@example.com                           │
│                                                              │
│  4. Metrics (Available)                                      │
│     • Request count                                         │
│     • Error rate                                            │
│     • Response time                                         │
│     • Rate limit hits                                       │
│     • Retry count                                           │
└────────────────────────────────────────────────────────────┘
```

## Deployment Architecture

### Option 1: Direct Server + PM2

```
┌──────────────────────────────────────────────────────┐
│              Production Server (Ubuntu)               │
│                                                        │
│  ┌─────────────────────────────────────────────────┐ │
│  │                   Nginx                          │ │
│  │  • SSL/HTTPS termination                        │ │
│  │  • Reverse proxy to :3001                       │ │
│  │  • Security headers                             │ │
│  │  • Rate limiting (optional)                     │ │
│  └───────────────┬─────────────────────────────────┘ │
│                  │                                    │
│                  ▼                                    │
│  ┌─────────────────────────────────────────────────┐ │
│  │                PM2 Process Manager               │ │
│  │  • Auto-restart on crash                        │ │
│  │  • Cluster mode (multi-core)                    │ │
│  │  • Log management                               │ │
│  │  • Health monitoring                            │ │
│  └───────────────┬─────────────────────────────────┘ │
│                  │                                    │
│                  ▼                                    │
│  ┌─────────────────────────────────────────────────┐ │
│  │          Node.js Application (server.js)        │ │
│  │  • Express server                               │ │
│  │  • Port 3001                                    │ │
│  │  • Environment from .env                        │ │
│  └─────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────┘
```

### Option 2: Docker

```
┌──────────────────────────────────────────────────────┐
│                Docker Host                            │
│                                                        │
│  ┌─────────────────────────────────────────────────┐ │
│  │        Docker Container (pitane-api)             │ │
│  │                                                   │ │
│  │  ┌──────────────────────────────────────────┐  │ │
│  │  │  Node.js 20 Alpine                       │  │ │
│  │  │  • Minimal image (~100MB)                │  │ │
│  │  │  • Non-root user (nodejs)                │  │ │
│  │  │  • Health check built-in                 │  │ │
│  │  └──────────────────────────────────────────┘  │ │
│  │                                                   │ │
│  │  Port mapping: 3001:3001                         │ │
│  │  Volume: ./logs:/app/logs                        │ │
│  │  Env file: .env                                  │ │
│  │  Restart: unless-stopped                         │ │
│  └─────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────┘
```

## Technology Stack

```
┌────────────────────────────────────────────────────────────┐
│                    Backend Stack                            │
├────────────────────────────────────────────────────────────┤
│ Runtime         │ Node.js 20 LTS                           │
│ Framework       │ Express 4.18                             │
│ Security        │ Helmet 7.1 + CORS 2.8                    │
│ Rate Limiting   │ express-rate-limit 7.1                   │
│ Environment     │ dotenv 16.3                              │
│ Utilities       │ uuid 9.0                                 │
└────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────┐
│                   Frontend Integration                      │
├────────────────────────────────────────────────────────────┤
│ Framework       │ Vanilla JavaScript (ES6+)                │
│ Dependencies    │ None (standalone script)                 │
│ Size            │ ~18 KB                                   │
│ Compatibility   │ All modern browsers                      │
└────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────┐
│                    External APIs                            │
├────────────────────────────────────────────────────────────┤
│ Pitane API      │ v3.0.4 (REST)                           │
│ Base URL        │ https://api.pitane.nl/v3                │
│ Auth            │ Bearer token + X-API-Key header         │
│ Format          │ JSON                                    │
└────────────────────────────────────────────────────────────┘
```

## Performance Characteristics

```
┌────────────────────────────────────────────────────────────┐
│                   Expected Performance                       │
├────────────────────────────────────────────────────────────┤
│ Health Check       │ < 100ms (local) < 500ms (Pitane)     │
│ Price Quote        │ < 2s (includes Pitane API call)      │
│ Booking Creation   │ < 3s (includes Pitane API call)      │
│ Concurrent Users   │ 100+ (single instance)               │
│ Memory Usage       │ ~50-100 MB per instance              │
│ CPU Usage          │ < 5% idle, < 30% under load          │
└────────────────────────────────────────────────────────────┘
```

---

**This architecture supports**:
- ✅ High availability
- ✅ Horizontal scaling
- ✅ Security best practices
- ✅ Observability
- ✅ Disaster recovery
- ✅ Production workloads

**Last Updated**: 2025-10-07
