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
const PITANE_BASE_URL = `https://api.pitane.dev/pitane/rest/TPV3/Service/${PITANE_API_KEY}/json`;

// ============================================================================
// Security & Middleware
// ============================================================================

// Trust reverse proxies (Render, etc.) so rate limiting & IP logging work
app.set('trust proxy', 1);

app.use(helmet());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// CORS configuration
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

// Rate limiting
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 30,
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/', limiter);

// ============================================================================
// Logging Utilities
// ============================================================================

const LOG_LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const currentLogLevel = LOG_LEVELS[process.env.LOG_LEVEL] || LOG_LEVELS.info;

function log(level, message, data = {}) {
  if (LOG_LEVELS[level] <= currentLogLevel) {
    const timestamp = new Date().toISOString();
    const logData = { ...data };
    
    // Redact sensitive information
    if (logData.apiKey) logData.apiKey = '[REDACTED]';
    if (logData.phone) logData.phone = logData.phone.replace(/\d(?=\d{3})/g, '*');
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

async function pitaneRequest(endpoint, options = {}, attempt = 1) {
  const maxAttempts = 3;
  const baseDelay = 1000;

  try {
    const url = `${PITANE_BASE_URL}${endpoint}`;
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...options.headers
    };

    log('debug', 'Pitane API request', {
      url,
      method: options.method || 'GET',
      attempt
    });

    const response = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });

    const contentType = response.headers.get('content-type');
    let data;
    
    if (contentType && contentType.includes('application/json')) {
      data = await response.json().catch(() => ({}));
    } else {
      const text = await response.text();
      data = { raw: text };
    }

    if (!response.ok) {
      throw {
        status: response.status,
        statusText: response.statusText,
        data
      };
    }

    return { status: response.status, data };
    
  } catch (error) {
    log('error', 'Pitane API request failed', {
      endpoint,
      attempt,
      error: error.message || error
    });

    // Network errors - retry
    if (attempt < maxAttempts && (!error.status || error.status >= 500)) {
      const delay = baseDelay * Math.pow(2, attempt - 1);
      log('warn', `Network error, retrying in ${delay}ms`, { attempt: attempt + 1 });
      await new Promise(resolve => setTimeout(resolve, delay));
      return pitaneRequest(endpoint, options, attempt + 1);
    }

    throw error;
  }
}

// ============================================================================
// Service Type Mapping
// ============================================================================

const SERVICE_TYPE_MAP = {
  'Standard ride': 'standard',
  'Airport transfer': 'airport',
  'Business ride': 'business',
  'Special event': 'event',
  'Medical transport': 'medical',
  'Long distance ride': 'longdistance',
  // French translations
  'Trajet standard': 'standard',
  'Transfert aéroport': 'airport',
  'Trajet professionnel': 'business',
  'Événement spécial': 'event',
  'Transport médical': 'medical',
  'Trajet longue distance': 'longdistance',
  // Dutch translations
  'Standaard rit': 'standard',
  'Luchthaven transfer': 'airport',
  'Zakelijke rit': 'business',
  'Speciaal evenement': 'event',
  'Medisch vervoer': 'medical',
  'Lange afstand rit': 'longdistance'
};

function mapServiceType(serviceType) {
  return SERVICE_TYPE_MAP[serviceType] || 'standard';
}

// ============================================================================
// Input Validation & Sanitization
// ============================================================================

function validatePriceRequest(body) {
  const errors = [];
  
  if (!body.pickup_address || typeof body.pickup_address !== 'string') {
    errors.push('pickup_address is required and must be a string');
  }
  if (!body.dropoff_address || typeof body.dropoff_address !== 'string') {
    errors.push('dropoff_address is required and must be a string');
  }
  if (!body.pickup_datetime || typeof body.pickup_datetime !== 'string') {
    errors.push('pickup_datetime is required and must be an ISO 8601 string');
  }
  if (body.passengers && (!Number.isInteger(body.passengers) || body.passengers < 1 || body.passengers > 8)) {
    errors.push('passengers must be an integer between 1 and 8');
  }
  
  return errors;
}

function validateBookingRequest(body) {
  const errors = [];
  
  if (!body.name || typeof body.name !== 'string') {
    errors.push('name is required and must be a string');
  }
  if (!body.phone || typeof body.phone !== 'string') {
    errors.push('phone is required and must be a string');
  }
  if (!body.pickup_address || typeof body.pickup_address !== 'string') {
    errors.push('pickup_address is required and must be a string');
  }
  if (!body.dropoff_address || typeof body.dropoff_address !== 'string') {
    errors.push('dropoff_address is required and must be a string');
  }
  if (!body.pickup_datetime || typeof body.pickup_datetime !== 'string') {
    errors.push('pickup_datetime is required and must be an ISO 8601 string');
  }
  if (!body.passengers || !Number.isInteger(body.passengers)) {
    errors.push('passengers is required and must be an integer');
  }
  if (!body.service_type || typeof body.service_type !== 'string') {
    errors.push('service_type is required and must be a string');
  }
  
  return errors;
}

function sanitizeString(str, maxLength = 500) {
  if (typeof str !== 'string') return '';
  return str.trim().substring(0, maxLength);
}

// ============================================================================
// Helper Functions
// ============================================================================

// Calculate night surcharge (trips between 22:00 and 06:00)
function isNightTrip(datetime) {
  const date = new Date(datetime);
  const hour = date.getHours();
  return hour >= 22 || hour < 6;
}

// Calculate price with night surcharge
function calculatePriceWithSurcharge(basePrice, datetime) {
  const nightSurcharge = isNightTrip(datetime) ? 5 : 0;
  return basePrice + nightSurcharge;
}

// ============================================================================
// API Routes
// ============================================================================

// Health check endpoint - Test Chiron credentials
app.get('/api/health', async (req, res) => {
  try {
    // Test Pitane Chiron API connectivity
    const result = await pitaneRequest('/pitaneChironCredentialTest', { method: 'GET' });
    
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      pitane: {
        connected: true,
        baseUrl: PITANE_BASE_URL,
        chiron_test: result.data
      }
    });
  } catch (error) {
    log('error', 'Health check failed', { error: error.message });
    res.status(503).json({
      status: 'error',
      timestamp: new Date().toISOString(),
      pitane: {
        connected: false,
        error: 'Unable to connect to Pitane API'
      }
    });
  }
});

// Get service types
app.get('/api/service-types', async (req, res) => {
  try {
    const result = await pitaneRequest('/pitaneDataTripTypes', { method: 'GET' });
    
    res.json({
      success: true,
      service_types: result.data
    });
  } catch (error) {
    log('error', 'Failed to fetch service types', { error: error.message });
    res.status(500).json({
      error: 'Failed to fetch service types',
      message: error.message
    });
  }
});

// Price calculation endpoint
app.post('/api/calculate-price', async (req, res) => {
  const requestId = uuidv4();
  
  log('info', 'Price calculation request received', {
    requestId,
    ip: req.ip
  });

  try {
    const params = {
      pickup_address: req.body.pickup_address,
      dropoff_address: req.body.dropoff_address,
      pickup_datetime: req.body.pickup_datetime,
      passengers: parseInt(req.body.passengers) || 1,
      distance_km: parseFloat(req.body.distance_km),
      duration_min: parseInt(req.body.duration_min)
    };

    const validationErrors = validatePriceRequest(params);
    if (validationErrors.length > 0) {
      return res.status(400).json({
        error: 'Validation failed',
        details: validationErrors
      });
    }

    // Call Pitane Calculate Tariff API
    const tariffPayload = {
      pickup_address: sanitizeString(params.pickup_address),
      dropoff_address: sanitizeString(params.dropoff_address),
      distance_km: params.distance_km,
      duration_min: params.duration_min,
      passengers: params.passengers
    };

    const result = await pitaneRequest('/pitaneCalculateTariff', {
      method: 'POST',
      body: tariffPayload
    });

    let basePrice = result.data?.price || result.data?.amount || 0;
    
    // Add night surcharge if applicable
    const finalPrice = calculatePriceWithSurcharge(basePrice, params.pickup_datetime);
    const nightSurcharge = isNightTrip(params.pickup_datetime) ? 5 : 0;
    
    log('info', 'Price calculation successful', {
      requestId,
      basePrice,
      nightSurcharge,
      finalPrice
    });

    res.json({
      success: true,
      base_price: basePrice,
      night_surcharge: nightSurcharge,
      final_price: finalPrice,
      currency: 'EUR',
      distance_km: params.distance_km,
      duration_min: params.duration_min,
      is_night_trip: nightSurcharge > 0
    });

  } catch (error) {
    log('error', 'Price calculation failed', {
      requestId,
      error: error.message || error,
      status: error.status
    });

    res.status(500).json({
      error: 'Price calculation failed',
      message: error.data?.message || 'Unable to calculate price'
    });
  }
});

// Create or update customer
app.post('/api/customer', async (req, res) => {
  const requestId = uuidv4();
  
  try {
    const customerData = {
      name: sanitizeString(req.body.name),
      phone: sanitizeString(req.body.phone, 50),
      email: sanitizeString(req.body.email, 255)
    };

    // Try to create customer
    const result = await pitaneRequest('/pitaneCreateCustomer', {
      method: 'POST',
      body: customerData
    });

    log('info', 'Customer created', {
      requestId,
      customerId: result.data?.customer_id || result.data?.id
    });

    res.json({
      success: true,
      customer_id: result.data?.customer_id || result.data?.id,
      customer: result.data
    });

  } catch (error) {
    log('error', 'Customer creation failed', {
      requestId,
      error: error.message || error
    });

    res.status(500).json({
      error: 'Customer creation failed',
      message: error.data?.message || 'Unable to create customer'
    });
  }
});

// Main booking endpoint using Chiron
app.post('/api/book', async (req, res) => {
  const requestId = uuidv4();
  
  log('info', 'Booking request received', {
    requestId,
    ip: req.ip
  });

  try {
    // Validate request body
    const validationErrors = validateBookingRequest(req.body);
    if (validationErrors.length > 0) {
      return res.status(400).json({
        error: 'Validation failed',
        details: validationErrors
      });
    }

    // Sanitize inputs
    const bookingData = {
      name: sanitizeString(req.body.name),
      phone: sanitizeString(req.body.phone, 50),
      pickup_address: sanitizeString(req.body.pickup_address),
      dropoff_address: sanitizeString(req.body.dropoff_address),
      pickup_datetime: req.body.pickup_datetime,
      passengers: parseInt(req.body.passengers),
      service_type: mapServiceType(req.body.service_type),
      notes: sanitizeString(req.body.notes || '', 1000),
      distance_km: parseFloat(req.body.distance_km) || 0,
      duration_min: parseInt(req.body.duration_min) || 0,
      price_estimate: parseFloat(req.body.price_estimate) || 0
    };

    // Step 1: Create customer
    let customerId = null;
    try {
      const customerResult = await pitaneRequest('/pitaneCreateCustomer', {
        method: 'POST',
        body: {
          name: bookingData.name,
          phone: bookingData.phone
        }
      });
      customerId = customerResult.data?.customer_id || customerResult.data?.id;
      log('info', 'Customer created', { requestId, customerId });
    } catch (error) {
      log('warn', 'Customer creation failed, continuing without customer ID', {
        requestId,
        error: error.message
      });
    }

    // Step 2: Create reservation via Chiron
    const reservationPayload = {
      customer_id: customerId,
      customer_name: bookingData.name,
      customer_phone: bookingData.phone,
      pickup_address: bookingData.pickup_address,
      destination_address: bookingData.dropoff_address,
      pickup_datetime: bookingData.pickup_datetime,
      passengers: bookingData.passengers,
      service_type: bookingData.service_type,
      notes: bookingData.notes,
      distance_km: bookingData.distance_km,
      duration_min: bookingData.duration_min,
      price_estimate: bookingData.price_estimate
    };

    const reservationResult = await pitaneRequest('/pitaneChironSendReservation', {
      method: 'POST',
      body: reservationPayload
    });

    const bookingResponse = reservationResult.data;
    
    log('info', 'Booking successful via Chiron', {
      requestId,
      reservationId: bookingResponse.reservation_id || bookingResponse.id
    });

    // Return standardized response
    res.json({
      success: true,
      booking_id: bookingResponse.reservation_id || bookingResponse.id,
      customer_id: customerId,
      status: bookingResponse.status || 'confirmed',
      pickup_address: bookingData.pickup_address,
      dropoff_address: bookingData.dropoff_address,
      pickup_datetime: bookingData.pickup_datetime,
      passengers: bookingData.passengers,
      service_type: bookingData.service_type,
      price_estimate: bookingData.price_estimate,
      confirmation_code: bookingResponse.confirmation_code || bookingResponse.reference,
      message: 'Booking created successfully'
    });

  } catch (error) {
    log('error', 'Booking failed', {
      requestId,
      error: error.message || error,
      status: error.status,
      data: error.data
    });

    if (error.status === 400 || error.status === 422) {
      return res.status(400).json({
        error: 'Invalid booking parameters',
        message: error.data?.message || 'Please check your booking details',
        details: error.data
      });
    }

    if (error.status >= 500 || !error.status) {
      return res.status(503).json({
        error: 'Service temporarily unavailable',
        message: 'Unable to create booking at this time. Please try again in a few minutes.'
      });
    }

    res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred',
      details: error.data
    });
  }
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Global error handler
app.use((err, req, res, next) => {
  log('error', 'Unhandled error', {
    error: err.message,
    stack: err.stack
  });
  
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'An unexpected error occurred'
  });
});

// ============================================================================
// Server Startup
// ============================================================================

if (!PITANE_API_KEY) {
  console.error('ERROR: PITANE_API_KEY environment variable is required');
  process.exit(1);
}

app.listen(PORT, () => {
  log('info', `Pitane Mobility API server running on port ${PORT}`, {
    nodeEnv: process.env.NODE_ENV,
    pitaneBaseUrl: PITANE_BASE_URL
  });
});
