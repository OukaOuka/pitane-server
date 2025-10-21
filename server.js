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
const PITANE_API_KEY_LOWER = PITANE_API_KEY ? PITANE_API_KEY.toLowerCase() : null;
const USE_HEADER_AUTH = process.env.USE_HEADER_AUTH !== 'false'; // Default to header auth
const PITANE_BASE_URL = USE_HEADER_AUTH 
  ? 'https://api.pitane.dev/pitane/rest/TPV3/Service'
  : `https://api.pitane.dev/pitane/rest/TPV3/Service/${PITANE_API_KEY}/json`;
const PITANE_LINK_URL = 'https://tp.pitanelink.eu';
const COMPANY_KBO_NUMBER = process.env.COMPANY_KBO_NUMBER || '';
const COMPANY_KBO_NAME = process.env.COMPANY_KBO_NAME || 'Nomadia Group';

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
  const baseDelay = 5000; // 5 seconds as per documentation

  try {
    const url = `${PITANE_BASE_URL}${endpoint}`;
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...options.headers
    };
    
    // Add API key to header if using header auth
    if (USE_HEADER_AUTH) {
      headers['pitane-key'] = PITANE_API_KEY;
    }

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
      // Extract error information from response
      const errorInfo = {
        status: response.status,
        statusText: response.statusText,
        errorstatus: data.errorstatus || response.status,
        errormessage: data.errormessage || data.message || response.statusText,
        data
      };
      throw errorInfo;
    }

    // Check for transaction status in response
    if (data.transactionstatus && data.transactionstatus >= 203) {
      log('warn', 'Transaction error in response', {
        transactionstatus: data.transactionstatus,
        transactionmessage: data.transactionmessage
      });
    }

    return { status: response.status, data };
    
  } catch (error) {
    log('error', 'Pitane API request failed', {
      endpoint,
      attempt,
      status: error.status,
      errorstatus: error.errorstatus,
      errormessage: error.errormessage,
      error: error.message || error
    });

    // Retry logic: Only retry 500-series errors, up to 3 times with 5 second delay
    if (attempt < maxAttempts && error.status >= 500) {
      log('warn', `Server error (${error.status}), retrying in ${baseDelay}ms`, { 
        attempt: attempt + 1,
        maxAttempts 
      });
      await new Promise(resolve => setTimeout(resolve, baseDelay));
      return pitaneRequest(endpoint, options, attempt + 1);
    }

    // Don't retry 4xx errors (client errors) except 429
    if (error.status === 429) {
      log('warn', 'Rate limit exceeded, waiting before retry');
      if (attempt < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, baseDelay));
        return pitaneRequest(endpoint, options, attempt + 1);
      }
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

  if (!body.name || typeof body.name !== 'string' || body.name.trim().length === 0) {
    errors.push('name is required');
  }

  if (!body.phone || typeof body.phone !== 'string' || body.phone.trim().length === 0) {
    errors.push('phone is required');
  }

  if (!body.email || typeof body.email !== 'string' || body.email.trim().length === 0) {
    errors.push('email is required for customer identification');
  }

  if (!body.pickup_address || typeof body.pickup_address !== 'string' || body.pickup_address.trim().length === 0) {
    errors.push('pickup_address is required');
  }

  if (!body.dropoff_address || typeof body.dropoff_address !== 'string' || body.dropoff_address.trim().length === 0) {
    errors.push('dropoff_address is required');
  }

  if (!body.pickup_datetime || typeof body.pickup_datetime !== 'string') {
    errors.push('pickup_datetime is required');
  }

  if (!body.passengers || isNaN(parseInt(body.passengers)) || parseInt(body.passengers) < 1) {
    errors.push('passengers must be a positive number');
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

// Parse address into components for Pitane Link
function parseAddress(address) {
  // Simple address parser - can be enhanced
  const parts = address.split(',').map(s => s.trim());
  
  if (parts.length >= 2) {
    const streetPart = parts[0];
    const cityPart = parts[parts.length - 1];
    
    // Try to extract street number
    const streetMatch = streetPart.match(/^(.+?)\s+(\d+[a-zA-Z]*)$/);
    
    if (streetMatch) {
      return {
        street: streetMatch[1],
        number: streetMatch[2],
        city: cityPart,
        postcode: '',
        country: 'BE'
      };
    }
    
    return {
      street: streetPart,
      number: '',
      city: cityPart,
      postcode: '',
      country: 'BE'
    };
  }
  
  return {
    street: address,
    number: '',
    city: '',
    postcode: '',
    country: 'BE'
  };
}

// Generate Pitane Link URL with pre-filled booking data
function generatePitaneLinkURL(bookingData) {
  const pickupAddr = parseAddress(bookingData.pickup_address);
  const dropoffAddr = parseAddress(bookingData.dropoff_address);
  
  const params = new URLSearchParams({
    anoniem: 'customer', // Anonymous mode for taxi rides (no login required)
    // Pickup address
    pla_ophstraat: pickupAddr.street,
    pla_ophnummer: pickupAddr.number,
    pla_ophpostcode: pickupAddr.postcode,
    pla_ophstad: pickupAddr.city,
    pla_oph_syn: bookingData.pickup_address,
    pla_oph_land: pickupAddr.country,
    // Destination address
    pla_besstraat: dropoffAddr.street,
    pla_bestnummer: dropoffAddr.number,
    pla_bestpostcode: dropoffAddr.postcode,
    pla_beststad: dropoffAddr.city,
    pla_best_syn: bookingData.dropoff_address,
    pla_best_land: dropoffAddr.country,
    // Customer info
    pla_email: bookingData.email || '',
    pla_telefoon: bookingData.phone || '',
    pla_name_traveler: bookingData.name || '',
    pla_opmerk: bookingData.notes || '',
    // Trip details
    pla_lopers: bookingData.passengers || 1,
    pla_rollers: 0,
    pla_soortwagen: 'T',
    pla_soortvervoer: 'P'
  });
  
  return `${PITANE_LINK_URL}?${params.toString()}`;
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
      duration_min: parseInt(req.body.duration_min),
      service_type: req.body.service_type || 'standard'
    };

    const validationErrors = validatePriceRequest(params);
    if (validationErrors.length > 0) {
      return res.status(400).json({
        error: 'Validation failed',
        details: validationErrors
      });
    }

    // First, get trip types to find rei_id
    let tripTypeData = null;
    try {
      const tripTypesResult = await pitaneRequest('/pitaneDataTripTypes', { method: 'GET' });
      // Find matching trip type or use first one
      const mappedType = mapServiceType(params.service_type);
      tripTypeData = Array.isArray(tripTypesResult.data) 
        ? tripTypesResult.data.find(t => t.code === mappedType || t.type === mappedType) || tripTypesResult.data[0]
        : tripTypesResult.data;
    } catch (error) {
      log('warn', 'Failed to fetch trip types, using defaults', { error: error.message });
    }

    // Call Pitane Calculate Tariff API with correct parameters
    const tariffPayload = {
      from_address: sanitizeString(params.pickup_address),
      to_address: sanitizeString(params.dropoff_address),
      rei_id: tripTypeData?.rei_id || tripTypeData?.id || 1,
      rei_vor_id: tripTypeData?.rei_vor_id || 'P',
      rei_wso_id: tripTypeData?.rei_wso_id || 'T',
      pla_lopers: params.passengers,
      pla_rollers: 0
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

// Generate Pitane Link URL endpoint
app.post('/api/generate-pitane-link', async (req, res) => {
  const requestId = uuidv4();
  
  log('info', 'Pitane Link URL generation request', {
    requestId,
    ip: req.ip
  });

  try {
    const bookingData = {
      name: sanitizeString(req.body.name || ''),
      phone: sanitizeString(req.body.phone || '', 50),
      email: sanitizeString(req.body.email || '', 255),
      pickup_address: sanitizeString(req.body.pickup_address || ''),
      dropoff_address: sanitizeString(req.body.dropoff_address || ''),
      passengers: parseInt(req.body.passengers) || 1,
      notes: sanitizeString(req.body.notes || '', 1000)
    };

    const pitaneLinkURL = generatePitaneLinkURL(bookingData);
    
    log('info', 'Pitane Link URL generated', { requestId });

    res.json({
      success: true,
      pitane_link_url: pitaneLinkURL,
      message: 'Pitane Link URL generated successfully'
    });

  } catch (error) {
    log('error', 'Pitane Link URL generation failed', {
      requestId,
      error: error.message || error
    });

    res.status(500).json({
      error: 'URL generation failed',
      message: 'Unable to generate Pitane Link URL'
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

    // Step 1: Get or create customer ID
    let customerId = null;
    try {
      // Try to create customer with email
      const customerResult = await pitaneRequest('/pitaneCreateCustomer', {
        method: 'POST',
        body: {
          name: bookingData.name,
          email: req.body.email,
          phone: bookingData.phone
        }
      });
      
      // Extract customer ID from response (field name is 'id')
      customerId = customerResult.data?.id;
      log('info', 'Customer created', { requestId, customerId });
      
    } catch (error) {
      // If customer already exists (409), retrieve by email
      if (error.errorstatus === 409 || error.status === 409) {
        log('info', 'Customer already exists, retrieving by email', { requestId });
        try {
          const retrieveResult = await pitaneRequest(`/pitaneCustomerRetrieveByEmail?email=${encodeURIComponent(req.body.email)}`, {
            method: 'GET'
          });
          customerId = retrieveResult.data?.id;
          log('info', 'Customer retrieved', { requestId, customerId });
        } catch (retrieveError) {
          log('error', 'Failed to retrieve existing customer', {
            requestId,
            error: retrieveError.message
          });
          throw new Error('Unable to create or retrieve customer. Please ensure email is valid.');
        }
      } else {
        log('error', 'Customer creation failed', {
          requestId,
          error: error.message,
          errorstatus: error.errorstatus
        });
        throw new Error('Unable to create customer. Please try again.');
      }
    }
    
    // Ensure we have a customer ID before proceeding
    if (!customerId) {
      throw new Error('Failed to obtain customer ID. Cannot create booking.');
    }

    // Step 2: Generate unique trip number
    const tripNumber = `TRIP-${Date.now()}-${Math.random().toString(36).substring(2, 9).toUpperCase()}`;

    // Step 3: Create reservation via Chiron - ONLY send required fields per documentation
    const reservationPayload = {
      pitaneCustomer: customerId, // Must be valid customer ID, not name
      tripNumber: tripNumber,
      kboNumber: COMPANY_KBO_NUMBER,
      kboName: COMPANY_KBO_NAME
    };
    
    log('debug', 'Sending reservation with required fields only', {
      requestId,
      payload: reservationPayload
    });

    const reservationResult = await pitaneRequest('/pitaneChironSendReservation', {
      method: 'POST',
      body: reservationPayload
    });

    const bookingResponse = reservationResult.data;
    
    // Extract transaction information
    const transactionStatus = bookingResponse.transactionstatus || 200;
    const transactionMessage = bookingResponse.transactionmessage || 'Success';
    
    log('info', 'Booking successful via Chiron', {
      requestId,
      transactionStatus,
      transactionMessage,
      reservationId: bookingResponse.reservation_id || bookingResponse.id
    });

    // Generate Pitane Link URL for customer to manage booking
    const pitaneLinkURL = generatePitaneLinkURL({
      ...bookingData,
      email: req.body.email
    });

    // Return standardized response
    res.json({
      success: true,
      booking_id: bookingResponse.reservation_id || bookingResponse.id || tripNumber,
      trip_number: tripNumber,
      customer_id: customerId,
      status: transactionStatus === 201 ? 'confirmed' : 'pending',
      transaction_status: transactionStatus,
      transaction_message: transactionMessage,
      pickup_address: bookingData.pickup_address,
      dropoff_address: bookingData.dropoff_address,
      pickup_datetime: bookingData.pickup_datetime,
      passengers: bookingData.passengers,
      service_type: bookingData.service_type,
      price_estimate: bookingData.price_estimate,
      confirmation_code: bookingResponse.confirmation_code || bookingResponse.reference || tripNumber,
      pitane_link_url: pitaneLinkURL,
      message: transactionMessage || 'Booking created successfully',
      raw_response: bookingResponse
    });

  } catch (error) {
    log('error', 'Booking failed', {
      requestId,
      error: error.message || error,
      status: error.status,
      errorstatus: error.errorstatus,
      errormessage: error.errormessage,
      data: error.data
    });

    // Handle specific error codes per Pitane documentation
    const statusCode = error.status || 500;
    const errorMessage = error.errormessage || error.message || 'An error occurred';
    
    // 203 = DATA NOT ACCEPTED, 204 = FIELDS INCOMPLETE
    if (error.errorstatus === 203 || error.errorstatus === 204 || statusCode === 400 || statusCode === 422) {
      return res.status(400).json({
        error: 'Invalid booking parameters',
        message: errorMessage,
        error_code: error.errorstatus,
        details: error.data
      });
    }

    // 409 = CONFLICT
    if (statusCode === 409 || error.errorstatus === 409) {
      return res.status(409).json({
        error: 'Booking conflict',
        message: errorMessage,
        error_code: error.errorstatus
      });
    }

    // 429 or OVERQUERYLIMIT
    if (statusCode === 429) {
      return res.status(429).json({
        error: 'Rate limit exceeded',
        message: 'Too many requests. Please try again in a moment.'
      });
    }

    // 500-series errors
    if (statusCode >= 500) {
      return res.status(503).json({
        error: 'Service temporarily unavailable',
        message: 'Unable to create booking at this time. Please try again in a few minutes.',
        error_code: error.errorstatus
      });
    }

    // Default error response
    res.status(statusCode).json({
      error: 'Booking failed',
      message: errorMessage,
      error_code: error.errorstatus,
      details: error.data
    });
  }
});

// Cancel booking endpoint
app.post('/api/booking/cancel', async (req, res) => {
  const requestId = uuidv4();
  
  log('info', 'Booking cancellation request', {
    requestId,
    ip: req.ip
  });

  try {
    const { pla_guid, pla_opmerking } = req.body;

    if (!pla_guid) {
      return res.status(400).json({
        error: 'Validation failed',
        message: 'pla_guid is required'
      });
    }

    const result = await pitaneRequest('/pitaneSendTripCancelbyGUID', {
      method: 'POST',
      body: {
        pla_guid: sanitizeString(pla_guid),
        pla_opmerking: sanitizeString(pla_opmerking || '', 500)
      }
    });

    log('info', 'Booking cancelled successfully', { requestId, pla_guid });

    res.json({
      success: true,
      message: 'Booking cancelled successfully',
      transaction_status: result.data.transactionstatus,
      transaction_message: result.data.transactionmessage,
      data: result.data
    });

  } catch (error) {
    log('error', 'Booking cancellation failed', {
      requestId,
      error: error.message || error,
      status: error.status
    });

    res.status(error.status || 500).json({
      error: 'Cancellation failed',
      message: error.errormessage || 'Unable to cancel booking',
      error_code: error.errorstatus
    });
  }
});

// Get booking status endpoint
app.get('/api/booking/status/:pla_guid', async (req, res) => {
  const requestId = uuidv4();
  const { pla_guid } = req.params;
  
  log('info', 'Booking status request', {
    requestId,
    pla_guid,
    ip: req.ip
  });

  try {
    if (!pla_guid) {
      return res.status(400).json({
        error: 'Validation failed',
        message: 'pla_guid is required'
      });
    }

    const result = await pitaneRequest(`/pitaneTripStatusRetrieveByGUID?pla_guid=${encodeURIComponent(pla_guid)}`, {
      method: 'GET'
    });

    log('info', 'Booking status retrieved', { requestId, pla_guid });

    res.json({
      success: true,
      pla_guid: pla_guid,
      status: result.data
    });

  } catch (error) {
    log('error', 'Booking status retrieval failed', {
      requestId,
      pla_guid,
      error: error.message || error,
      status: error.status
    });

    res.status(error.status || 500).json({
      error: 'Status retrieval failed',
      message: error.errormessage || 'Unable to retrieve booking status',
      error_code: error.errorstatus
    });
  }
});

// Get booking details endpoint
app.get('/api/booking/:pla_guid', async (req, res) => {
  const requestId = uuidv4();
  const { pla_guid } = req.params;
  
  log('info', 'Booking details request', {
    requestId,
    pla_guid,
    ip: req.ip
  });

  try {
    if (!pla_guid) {
      return res.status(400).json({
        error: 'Validation failed',
        message: 'pla_guid is required'
      });
    }

    const result = await pitaneRequest(`/pitaneTripRetrieveByGUID?pla_guid=${encodeURIComponent(pla_guid)}`, {
      method: 'GET'
    });

    log('info', 'Booking details retrieved', { requestId, pla_guid });

    res.json({
      success: true,
      pla_guid: pla_guid,
      booking: result.data
    });

  } catch (error) {
    log('error', 'Booking details retrieval failed', {
      requestId,
      pla_guid,
      error: error.message || error,
      status: error.status
    });

    res.status(error.status || 500).json({
      error: 'Retrieval failed',
      message: error.errormessage || 'Unable to retrieve booking details',
      error_code: error.errorstatus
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
