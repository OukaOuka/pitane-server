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
const PITANE_BASE_URL = process.env.PITANE_BASE_URL || 'https://tp.pitanelink.eu';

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
// Helper Functions - Parse Address
// ============================================================================

function parseAddress(addressString) {
  // Try to parse address into components
  // Format: "Street Number, Postcode City" or "Street Number, City"
  const parts = addressString.split(',').map(s => s.trim());
  
  let street = '', number = '', postcode = '', city = '';
  
  if (parts.length >= 2) {
    // Parse first part (street + number)
    const streetPart = parts[0];
    const streetMatch = streetPart.match(/^(.+?)\s+(\d+[a-zA-Z]*)$/);
    if (streetMatch) {
      street = streetMatch[1];
      number = streetMatch[2];
    } else {
      street = streetPart;
    }
    
    // Parse second part (postcode + city or just city)
    const locationPart = parts[parts.length - 1];
    const postcodeMatch = locationPart.match(/^(\d{4}\s*[A-Z]{2})\s+(.+)$/);
    if (postcodeMatch) {
      postcode = postcodeMatch[1].replace(/\s/g, '');
      city = postcodeMatch[2];
    } else {
      city = locationPart;
    }
  } else {
    // Just use the whole address as description
    street = addressString;
  }
  
  return { street, number, postcode, city };
}

// ============================================================================
// Build Pitane URL
// ============================================================================

function buildPitaneBookingURL(bookingData) {
  const params = new URLSearchParams();
  
  // Set action/anonymous mode
  if (bookingData.anonymous) {
    params.append('anoniem', 'customer');
  } else {
    params.append('action', 'customer');
  }
  
  // Add API key
  if (PITANE_API_KEY) {
    params.append('apiKey', PITANE_API_KEY);
  }
  
  // Parse pickup address
  const pickup = parseAddress(bookingData.pickup_address);
  if (pickup.street) params.append('pla_ophstraat', pickup.street);
  if (pickup.number) params.append('pla_ophnummer', pickup.number);
  if (pickup.postcode) params.append('pla_ophpostcode', pickup.postcode);
  if (pickup.city) params.append('pla_ophstad', pickup.city);
  params.append('pla_oph_syn', bookingData.pickup_address); // Full address as description
  params.append('pla_oph_land', 'BE'); // Default to Belgium
  
  // Parse dropoff address
  const dropoff = parseAddress(bookingData.dropoff_address);
  if (dropoff.street) params.append('pla_besstraat', dropoff.street);
  if (dropoff.number) params.append('pla_bestnummer', dropoff.number);
  if (dropoff.postcode) params.append('pla_bestpostcode', dropoff.postcode);
  if (dropoff.city) params.append('pla_beststad', dropoff.city);
  params.append('pla_best_syn', bookingData.dropoff_address); // Full address as description
  params.append('pla_best_land', 'BE'); // Default to Belgium
  
  // Add traveler info if not anonymous
  if (!bookingData.anonymous) {
    if (bookingData.name) params.append('pla_name_traveler', bookingData.name);
    if (bookingData.phone) params.append('pla_telefoon', bookingData.phone);
    if (bookingData.email) params.append('pla_email', bookingData.email);
  } else if (bookingData.phone) {
    params.append('pla_telefoon', bookingData.phone);
  }
  
  // Add notes
  if (bookingData.notes) {
    params.append('pla_opmerk', bookingData.notes);
  }
  
  // Add passengers/luggage info as notes if needed
  if (bookingData.passengers > 1 || bookingData.luggage > 0) {
    const extraInfo = [];
    if (bookingData.passengers) extraInfo.push(`${bookingData.passengers} passengers`);
    if (bookingData.luggage) extraInfo.push(`${bookingData.luggage} luggage`);
    const existingNotes = params.get('pla_opmerk') || '';
    params.set('pla_opmerk', existingNotes + ' ' + extraInfo.join(', '));
  }
  
  return `${PITANE_BASE_URL}?${params.toString()}`;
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
      method: 'URL-based'
    }
  });
});

// Price quote endpoint
app.get('/api/price', (req, res) => {
  const requestId = uuidv4();
  
  log('info', 'Price quote request received', { requestId, ip: req.ip });

  try {
    // For Pitane URL-based system, we don't have a price API
    // Return a booking URL that user can visit
    const bookingData = {
      pickup_address: req.query.pickup_address || '',
      dropoff_address: req.query.dropoff_address || '',
      passengers: parseInt(req.query.passengers) || 1,
      luggage: parseInt(req.query.luggage) || 0,
      anonymous: true
    };
    
    if (!bookingData.pickup_address || !bookingData.dropoff_address) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['pickup_address and dropoff_address are required']
      });
    }
    
    const pitaneURL = buildPitaneBookingURL(bookingData);
    
    log('info', 'Price quote URL generated', { requestId });
    
    // Return URL for user to get quote
    res.json({
      message: 'Pitane uses URL-based booking. Visit the booking_url to get a quote.',
      booking_url: pitaneURL,
      quote_id: requestId,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      note: 'Price will be shown on Pitane booking page'
    });

  } catch (error) {
    log('error', 'Price quote failed', { requestId, error: error.message });
    res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred'
    });
  }
});

// Booking endpoint
app.post('/api/book', (req, res) => {
  const requestId = uuidv4();
  
  log('info', 'Booking request received', {
    requestId,
    ip: req.ip,
    anonymous: !!req.body.anonymous
  });

  try {
    // Validate
    if (!req.body.pickup_address || !req.body.dropoff_address) {
      return res.status(400).json({
        error: 'Validation failed',
        details: ['pickup_address and dropoff_address are required']
      });
    }
    
    // Build booking data
    const bookingData = {
      pickup_address: req.body.pickup_address,
      dropoff_address: req.body.dropoff_address,
      pickup_datetime: req.body.pickup_datetime,
      passengers: parseInt(req.body.passengers) || 1,
      luggage: parseInt(req.body.luggage) || 0,
      anonymous: !!req.body.anonymous,
      name: req.body.name,
      phone: req.body.phone,
      email: req.body.email,
      notes: req.body.notes
    };
    
    // Generate Pitane booking URL
    const pitaneURL = buildPitaneBookingURL(bookingData);
    
    log('info', 'Booking URL generated', { requestId });
    
    // Return booking URL for user to complete on Pitane
    res.json({
      success: true,
      booking_id: requestId,
      status: 'pending',
      message: 'Please complete your booking on Pitane',
      booking_url: pitaneURL,
      pickup_address: bookingData.pickup_address,
      dropoff_address: bookingData.dropoff_address,
      note: 'User will be directed to Pitane to complete the booking'
    });

  } catch (error) {
    log('error', 'Booking failed', { requestId, error: error.message });
    res.status(500).json({
      error: 'Internal server error',
      message: 'An unexpected error occurred'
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
  log('info', `Pitane URL-based API server running on port ${PORT}`, {
    nodeEnv: process.env.NODE_ENV,
    pitaneBaseUrl: PITANE_BASE_URL
  });
});
