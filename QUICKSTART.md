# Pitane API - Quick Start Guide

Get the Pitane Mobility API integration running in 5 minutes.

## Prerequisites

- Node.js 18+ installed
- Pitane API key (use the test key for development: `ABD2C9D9-2F4F-166B-AC45-1811E1A8EAEA`)

## Step 1: Install Dependencies

```bash
cd pitane-server
npm install
```

## Step 2: Configure Environment

```bash
cp .env.example .env
```

Edit `.env`:
```env
PITANE_API_KEY=ABD2C9D9-2F4F-166B-AC45-1811E1A8EAEA
PITANE_BASE_URL=https://tp.pitanelink.eu
PORT=3001
ALLOWED_ORIGINS=http://localhost:5173,http://localhost:5174
```

## Step 3: Start Server

```bash
npm start
```

You should see:
```
{"timestamp":"2025-10-07T18:23:56.789Z","level":"INFO","message":"Pitane Mobility API server running on port 3001"}
```

## Step 4: Test It

Open a new terminal and run:

```bash
# Test health check
curl http://localhost:3001/api/health

# Test price quote
curl "http://localhost:3001/api/price?pickup_address=Brussels%20Airport&dropoff_address=Grand%20Place%20Brussels&pickup_datetime=2025-10-15T14:30:00+02:00&passengers=2"
```

## Step 5: Integrate with Frontend

### Option A: Auto-detection (no code changes needed)

If your booking form has fields named `pickup`, `destination`, `date`, `time`, etc., the integration will work automatically.

Just add this script to your HTML:

```html
<script>
  window.PITANE_API_URL = 'http://localhost:3001';
</script>
<script src="/path/to/client-integration.js"></script>
```

### Option B: Manual integration in React

Update your `Booking.tsx` `handleSubmit` function:

```typescript
const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  
  // Get price quote first
  const params = new URLSearchParams({
    pickup_address: formData.pickup,
    dropoff_address: formData.destination,
    pickup_datetime: `${formData.date}T${formData.time}:00+02:00`,
    passengers: formData.passengers,
  });
  
  const quote = await fetch(`http://localhost:3001/api/price?${params}`)
    .then(r => r.json());
  
  console.log('Quote:', quote.price, quote.currency);
  
  // Create booking
  const booking = await fetch('http://localhost:3001/api/book', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pickup_address: formData.pickup,
      dropoff_address: formData.destination,
      pickup_datetime: `${formData.date}T${formData.time}:00+02:00`,
      passengers: parseInt(formData.passengers),
      name: formData.name,
      phone: formData.phone,
      quote_id: quote.quote_id,
    })
  }).then(r => r.json());
  
  console.log('Booking:', booking);
  alert(`Booking confirmed! ID: ${booking.booking_id}`);
};
```

## Step 6: Verify API Key is Protected

1. Open browser DevTools (F12)
2. Go to Network tab
3. Submit a booking through your website
4. Click on the request to `/api/book`
5. **VERIFY**: The API key `ABD2C9D9-2F4F-166B-AC45-1811E1A8EAEA` should **NOT** appear anywhere

✅ You should only see requests to `http://localhost:3001/api/...`  
❌ You should **never** see the API key in the browser

## What's Next?

- Read [README.md](./README.md) for full documentation
- Read [DEPLOYMENT.md](./DEPLOYMENT.md) for production deployment
- Run tests: `npm test`
- Enable debug logging: Set `LOG_LEVEL=debug` in `.env`

## Common Issues

**Port 3001 already in use**:
```bash
# Change port in .env
PORT=3002
```

**CORS errors in browser**:
```bash
# Add your frontend URL to ALLOWED_ORIGINS in .env
ALLOWED_ORIGINS=http://localhost:5173
```

**Health check fails**:
- Check if server is running: `curl http://localhost:3001/api/health`
- Check `.env` file exists and has correct API key
- Check logs for errors

## Support

- Check [README.md](./README.md) troubleshooting section
- Enable debug logging: `LOG_LEVEL=debug`
- Contact Pitane support: helpdesk@pitane.dev

---

**You're all set! The Pitane API integration is now running.**
