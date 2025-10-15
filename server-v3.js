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
const PITANE_BASE_URL = process.env.PITANE_BASE_URL || 'https://api.pitane.dev/pitane/rest/TPV3/Service';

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
// Address Parser - Convert "Street Number, Postcode City" to Pitane format
// ============================================================================

function parseAddress(addressString) {
  // Parse address like "Marinus van Meelweg 12, 5657 EN Eindhoven, NL"
  // or "Brussels Airport, 1930 Zaventem, BE"
  
  const parts = addressString.split(',').map(s => s.trim());
  
  let streetAddress = '';
  let postalCode = '';
  let country = 'BE'; // Default to Belgium
  
  // First part is always street address
  if (parts.length >= 1) {
    streetAddress = parts[0];
  }
  
  // Second part might be "postcode city"
  if (parts.length >= 2) {
    const locationPart = parts[1];
    // Try to extract postcode (4 digits + 2 letters, or just 4 digits)
    const postcodeMatch = locationPart.match(/^(\d{4}\s*[A-Z]{0,2})/);
    if (postcodeMatch) {
      postalCode = postcodeMatch[1].trim();
    }
  }
  
  // Last part might be country
  if (parts.length >= 3) {
    const lastPart = parts[parts.length - 1].toUpperCase().trim();
    if (lastPart === 'BELGIUM' || lastPart === 'BE') country = 'BE';
    else if (lastPart === 'NETHERLANDS' || lastPart === 'NL') country = 'NL';
    else if (lastPart === 'FRANCE' || lastPart === 'FR') country = 'FR';
    else if (lastPart.length === 2) country = lastPart;
  }
  
  return {
    streetAddress: streetAddress || addressString,
    postalCode: postalCode || '',
    country
  };
}

// ============================================================================
// Name Parser - Split full name into first/last
// ============================================================================

function parseName(fullName) {
  if (!fullName) return { firstName: 'Anonymous', lastName: 'Booking' };
  
  const parts = fullName.trim().split(/\s+/);
  
  if (parts.length === 1) {
    return { firstName: parts[0], lastName: '' };
  }
  
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' ')
  };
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
      authentication: 'pitane-key header',
      apiVersion: 'TPV3'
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
    
    // Parse addresses
    const from = parseAddress(req.query.pickup_address);
    const to = parseAddress(req.query.dropoff_address);
    
    // Build Pitane quote request
    const payload = {
      from: {
        physicalAddress: from
      },
      to: {
        physicalAddress: to
      }
    };
    
    if (req.query.pickup_datetime) {
      payload.departureTime = req.query.pickup_datetime;
    }
    
    log('debug', 'Requesting price quote from Pitane', { requestId, payload });
    
    // Note: Adjust endpoint based on actual Pitane API
    const result = await pitaneRequest('/quote/json/', {
      method: 'POST',
      body: payload
    });
    
    log('info', 'Price quote successful', { requestId });
    
    res.json({
      price: result.data.price || result.data.tariff || 0,
      currency: result.data.currency || 'EUR',
      quote_id: result.data.id || requestId,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      distance_km: result.data.distance,
      duration_minutes: result.data.duration,
      quote_details: result.data
    });

  } catch (error) {
    log('error', 'Price quote failed', {
      requestId,
      error: error.message,
      status: error.status,
      details: error.data
    });

    if (error.status === 400 || error.status === 422) {
      return res.status(400).json({
        error: 'Invalid request parameters',
        message: error.data?.error || error.data?.description || 'Please check your addresses'
      });
    }

    if (error.status === 401) {
      return res.status(503).json({
        error: 'Authentication failed',
        message: 'Unable to authenticate with Pitane API'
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
    // Validation
    if (!req.body.pickup_address) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['pickup_address is required']
      });
    }
    
    if (!req.body.dropoff_address) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['dropoff_address is required']
      });
    }
    
    if (!req.body.name && !req.body.anonymous) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['name is required for non-anonymous bookings']
      });
    }
    
    if (!req.body.email && !req.body.anonymous) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['email is required for non-anonymous bookings']
      });
    }
    
    // Parse addresses
    const from = parseAddress(req.body.pickup_address);
    const to = parseAddress(req.body.dropoff_address);
    
    // Parse name
    const name = parseName(req.body.name);
    
    // Build Pitane booking payload (minimum required fields)
    const payload = {
      from: {
        physicalAddress: from
      },
      to: {
        physicalAddress: to
      },
      customer: {
        firstName: name.firstName,
        lastName: name.lastName,
        email: sanitizeString(req.body.email || 'noreply@example.com', 255)
      }
    };
    
    // Add departure time if provided
    if (req.body.pickup_datetime) {
      // Ensure ISO 8601 format: 2025-10-15T14:30:00
      payload.departureTime = req.body.pickup_datetime.replace(/\+.*$/, ''); // Remove timezone
    }
    
    // Add optional phone if provided
    if (req.body.phone) {
      payload.customer.phone = sanitizeString(req.body.phone, 50);
    }
    
    log('debug', 'Creating Pitane booking', { 
      requestId, 
      payload: { 
        ...payload, 
        customer: { ...payload.customer, email: '[REDACTED]' } 
      } 
    });
    
    const result = await pitaneRequest('/bookings/json/', {
      method: 'POST',
      body: payload
    });
    
    log('info', 'Booking successful', { 
      requestId, 
      bookingId: result.data.id || result.data.pla_id 
    });
    
    res.status(201).json({
      success: true,
      booking_id: result.data.id || result.data.pla_id || requestId,
      status: result.data.status || 'BOOKED',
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
      status: error.status,
      details: error.data
    });

    if (error.status === 400 || error.status === 422) {
      return res.status(400).json({
        error: 'Invalid booking parameters',
        message: error.data?.error || error.data?.description || 'Please check your booking details',
        details: error.data
      });
    }

    if (error.status === 401) {
      return res.status(503).json({
        error: 'Authentication failed',
        message: 'Unable to authenticate with Pitane API. Check your API key.'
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
  log('info', `Pitane Mobility API TPV3 server running on port ${PORT}`, {
    nodeEnv: process.env.NODE_ENV || 'production',
    pitaneBaseUrl: PITANE_BASE_URL
  });
});
