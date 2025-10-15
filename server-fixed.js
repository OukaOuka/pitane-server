import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;
const PITANE_API_KEY = process.env.PITANE_API_KEY;
const PITANE_BASE_URL = process.env.PITANE_BASE_URL || 'https://api.pitane.nl/v3';

if (!PITANE_API_KEY) {
  console.error('ERROR: PITANE_API_KEY environment variable is required');
  process.exit(1);
}

// ============================================================================
// Security & Middleware
// ============================================================================

app.use(helmet());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

const allowedOrigins = process.env.ALLOWED_ORIGINS 
  ? process.env.ALLOWED_ORIGINS.split(',')
  : ['http://localhost:5173', 'http://localhost:5174'];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));

const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 30,
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/', limiter);

// ============================================================================
// Logging
// ============================================================================

const LOG_LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const currentLogLevel = LOG_LEVELS[process.env.LOG_LEVEL] || LOG_LEVELS.info;

function log(level, message, data = {}) {
  if (LOG_LEVELS[level] <= currentLogLevel) {
    const timestamp = new Date().toISOString();
    const logData = { ...data };
    
    if (logData.apiKey) logData.apiKey = '[REDACTED]';
    if (logData.phone) logData.phone = logData.phone.replace(/\d(?=\d{4})/g, '*');
    if (logData.email) logData.email = logData.email.replace(/(.{2})(.*)(@.*)/, '$1***$3');
    
    console.log(JSON.stringify({
      timestamp,
      level: level.toUpperCase(),
      message,
      ...logData
    }));
  }
}

// ============================================================================
// Pitane API Request Handler
// ============================================================================

const MAX_RETRIES = 3;
const RETRY_DELAYS = [500, 1000, 2000];

async function pitaneRequest(endpoint, options = {}) {
  const url = `${PITANE_BASE_URL}${endpoint}`;
  const method = options.method || 'POST';
  
  let lastError = null;
  
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      log('debug', `Pitane API Request (attempt ${attempt})`, {
        method,
        url,
        endpoint
      });

      const fetchOptions = {
        method,
        headers: {
          'Content-Type': 'application/json',
          'pitane-key': PITANE_API_KEY
        }
      };

      if (options.body) {
        fetchOptions.body = JSON.stringify(options.body);
      }

      const response = await fetch(url, fetchOptions);
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const error = new Error(`Pitane API error: ${response.status}`);
        error.status = response.status;
        error.data = data;
        throw error;
      }

      log('debug', 'Pitane API Response', {
        status: response.status,
        endpoint
      });

      return { data, status: response.status };

    } catch (error) {
      lastError = error;
      
      if (error.status >= 500 || !error.status) {
        if (attempt < MAX_RETRIES) {
          const delay = RETRY_DELAYS[attempt - 1];
          log('warn', `Retrying after ${delay}ms (attempt ${attempt}/${MAX_RETRIES})`, {
            endpoint,
            error: error.message
          });
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
      }
      
      throw error;
    }
  }
  
  throw lastError;
}

// ============================================================================
// Address Parser
// ============================================================================

function parseAddress(addressString) {
  const parts = addressString.split(',').map(s => s.trim());
  
  let street = '', number = '', postcode = '', city = '', country = 'BE';
  
  if (parts.length >= 1) {
    const streetPart = parts[0];
    const match = streetPart.match(/^(.+?)\s+(\d+[a-zA-Z]*)$/);
    if (match) {
      street = match[1].trim();
      number = match[2].trim();
    } else {
      street = streetPart;
    }
  }
  
  if (parts.length >= 2) {
    const locationPart = parts[1];
    const postcodeMatch = locationPart.match(/^(\d{4}\s*[A-Z]{2})\s+(.+)$/);
    if (postcodeMatch) {
      postcode = postcodeMatch[1].replace(/\s/g, ' ');
      city = postcodeMatch[2].trim();
    } else {
      city = locationPart;
    }
  }
  
  if (parts.length >= 3) {
    const lastPart = parts[parts.length - 1].toUpperCase();
    if (lastPart === 'BELGIUM' || lastPart === 'BE') country = 'BE';
    else if (lastPart === 'NETHERLANDS' || lastPart === 'NL') country = 'NL';
    else if (lastPart === 'FRANCE' || lastPart === 'FR') country = 'FR';
  }
  
  return { street, number, postcode, city, country };
}

// ============================================================================
// Validation
// ============================================================================

function sanitizeString(str, maxLength = 500) {
  if (typeof str !== 'string') return '';
  return str.trim().substring(0, maxLength);
}

// ============================================================================
// API Routes
// ============================================================================

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    pitane: {
      connected: true,
      baseUrl: PITANE_BASE_URL,
      apiVersion: 'REST API with pitane-key header'
    }
  });
});

// Price quote endpoint
app.get('/api/price', async (req, res) => {
  const requestId = uuidv4();
  
  log('info', 'Price quote request received', { requestId, ip: req.ip });

  try {
    if (!req.query.pickup_address || !req.query.dropoff_address) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['pickup_address and dropoff_address are required']
      });
    }
    
    // Build request for Pitane tariff calculation
    const payload = {
      from_address: sanitizeString(req.query.pickup_address),
      to_address: sanitizeString(req.query.dropoff_address),
      rei_id: parseInt(req.query.rei_id) || 5093,
      rei_vor_id: req.query.vehicle_type || 'P',
      rei_wso_id: 'T',
      pla_lopers: parseInt(req.query.passengers) || 1,
      pla_rollers: parseInt(req.query.luggage) || 0
    };
    
    log('debug', 'Calling Pitane tariff calculation', { requestId, payload });
    
    const result = await pitaneRequest('/pitaneCalculateTariff', {
      method: 'POST',
      body: payload
    });
    
    log('info', 'Price quote successful', { requestId });
    
    res.json({
      price: result.data.tariff || result.data.price || 0,
      currency: 'EUR',
      quote_id: requestId,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      distance_km: result.data.distance_km,
      duration_minutes: result.data.duration_minutes,
      tariff_details: result.data
    });

  } catch (error) {
    log('error', 'Price quote failed', {
      requestId,
      error: error.message,
      status: error.status
    });

    if (error.status === 400 || error.status === 422) {
      return res.status(400).json({
        error: 'Invalid request parameters',
        message: 'Please check your pickup and dropoff addresses'
      });
    }

    res.status(503).json({
      error: 'Service temporarily unavailable',
      message: 'Unable to calculate price at this time. Please try again in a few minutes.'
    });
  }
});

// Booking endpoint
app.post('/api/book', async (req, res) => {
  const requestId = uuidv4();
  
  log('info', 'Booking request received', {
    requestId,
    ip: req.ip,
    anonymous: !!req.body.anonymous
  });

  try {
    if (!req.body.pickup_address || !req.body.dropoff_address) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['pickup_address and dropoff_address are required']
      });
    }
    
    if (!req.body.pickup_datetime) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['pickup_datetime is required']
      });
    }
    
    // Parse addresses
    const pickup = parseAddress(req.body.pickup_address);
    const dropoff = parseAddress(req.body.dropoff_address);
    
    // Build Pitane booking payload
    const payload = {
      pla_naam_reiziger: sanitizeString(req.body.name || 'Anonymous Booking'),
      pla_datum: req.body.pickup_datetime,
      pla_soortvervoer: req.body.vehicle_type || 'P',
      
      // Pickup address
      pla_ophstraat: pickup.street,
      pla_ophnummer: pickup.number,
      pla_ophpostcode: pickup.postcode,
      pla_ophstad: pickup.city,
      pla_oph_land: pickup.country,
      
      // Dropoff address
      pla_besstraat: dropoff.street,
      pla_bestnummer: dropoff.number,
      pla_bestpostcode: dropoff.postcode,
      pla_beststad: dropoff.city,
      pla_best_land: dropoff.country
    };
    
    // Add optional fields
    if (req.body.phone) {
      payload.pla_telefoon = sanitizeString(req.body.phone, 50);
    }
    
    if (req.body.email) {
      payload.pla_email = sanitizeString(req.body.email, 255);
    }
    
    if (req.body.notes) {
      payload.pla_opmerking = sanitizeString(req.body.notes);
    }
    
    // Add passenger/luggage info to notes
    const passengers = parseInt(req.body.passengers) || 1;
    const luggage = parseInt(req.body.luggage) || 0;
    if (passengers > 1 || luggage > 0) {
      const info = [];
      if (passengers) info.push(`${passengers} passengers`);
      if (luggage) info.push(`${luggage} luggage items`);
      payload.pla_opmerking = (payload.pla_opmerking || '') + ' ' + info.join(', ');
    }
    
    log('debug', 'Creating Pitane booking', { requestId });
    
    const result = await pitaneRequest('/bookings', {
      method: 'POST',
      body: payload
    });
    
    log('info', 'Booking successful', { requestId, bookingId: result.data.id });
    
    res.json({
      success: true,
      booking_id: result.data.id || result.data.pla_id || requestId,
      status: result.data.status || 'confirmed',
      pickup_address: req.body.pickup_address,
      dropoff_address: req.body.dropoff_address,
      pickup_datetime: req.body.pickup_datetime,
      confirmation_code: result.data.confirmation_code,
      booking_details: result.data
    });

  } catch (error) {
    log('error', 'Booking failed', {
      requestId,
      error: error.message,
      status: error.status
    });

    if (error.status === 400 || error.status === 422) {
      return res.status(400).json({
        error: 'Invalid booking parameters',
        message: error.data?.message || 'Please check your booking details'
      });
    }

    res.status(503).json({
      error: 'Service temporarily unavailable',
      message: 'Unable to create booking at this time. Please try again in a few minutes.'
    });
  }
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Error handler
app.use((err, req, res, next) => {
  log('error', 'Unhandled error', { error: err.message });
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'An unexpected error occurred'
  });
});

// ============================================================================
// Server Startup
// ============================================================================

app.listen(PORT, () => {
  log('info', `Pitane Mobility API server running on port ${PORT}`, {
    nodeEnv: process.env.NODE_ENV || 'production',
    pitaneBaseUrl: PITANE_BASE_URL
  });
});
