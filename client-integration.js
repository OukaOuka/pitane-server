/**
 * Pitane Mobility Client-Side Integration Script
 * 
 * This script attaches to the existing booking form without modifying DOM structure.
 * It intercepts form submissions and integrates with the Pitane API proxy server.
 * 
 * Usage:
 * 1. Include this script in your HTML: <script src="/pitane-integration.js"></script>
 * 2. Configure API_BASE_URL to point to your proxy server
 * 3. The script will automatically attach to forms with data-pitane-form attribute
 */

(function() {
  'use strict';

  // ============================================================================
  // Configuration
  // ============================================================================
  
  const CONFIG = {
    API_BASE_URL: window.PITANE_API_URL || 'http://localhost:3001',
    AUTO_PRICE_QUOTE: true,
    DEBOUNCE_MS: 1000,
    LOCALES: {
      en: {
        processing: 'Processing...',
        calculatingPrice: 'Calculating price...',
        priceEstimate: 'Estimated price',
        bookingSuccess: 'Booking confirmed! You will receive a confirmation shortly.',
        bookingError: 'Unable to process booking. Please try again or contact us.',
        priceError: 'Unable to calculate price at this time.',
        networkError: 'Network error - please check your connection or contact support.',
        validationError: 'Please fill in all required fields correctly.'
      },
      fr: {
        processing: 'Traitement en cours...',
        calculatingPrice: 'Calcul du prix...',
        priceEstimate: 'Prix estimé',
        bookingSuccess: 'Réservation confirmée ! Vous recevrez une confirmation sous peu.',
        bookingError: 'Impossible de traiter la réservation. Veuillez réessayer ou nous contacter.',
        priceError: 'Impossible de calculer le prix actuellement.',
        networkError: 'Erreur réseau - veuillez vérifier votre connexion ou contacter le support.',
        validationError: 'Veuillez remplir tous les champs obligatoires correctement.'
      },
      nl: {
        processing: 'Verwerking...',
        calculatingPrice: 'Prijs berekenen...',
        priceEstimate: 'Geschatte prijs',
        bookingSuccess: 'Boeking bevestigd! U ontvangt spoedig een bevestiging.',
        bookingError: 'Kan boeking niet verwerken. Probeer het opnieuw of neem contact met ons op.',
        priceError: 'Kan prijs momenteel niet berekenen.',
        networkError: 'Netwerkfout - controleer uw verbinding of neem contact op met de ondersteuning.',
        validationError: 'Vul alle verplichte velden correct in.'
      }
    }
  };

  // ============================================================================
  // State Management
  // ============================================================================
  
  const state = {
    currentQuote: null,
    isSubmitting: false,
    priceDebounceTimer: null,
    locale: 'fr' // Default locale
  };

  // ============================================================================
  // Utility Functions
  // ============================================================================
  
  function t(key) {
    const messages = CONFIG.LOCALES[state.locale] || CONFIG.LOCALES.fr;
    return messages[key] || key;
  }

  function detectLocale() {
    // Try to detect from HTML lang attribute
    const htmlLang = document.documentElement.lang;
    if (htmlLang && CONFIG.LOCALES[htmlLang.split('-')[0]]) {
      state.locale = htmlLang.split('-')[0];
      return;
    }
    
    // Try to detect from localStorage (common pattern in React apps)
    try {
      const stored = localStorage.getItem('language') || localStorage.getItem('locale');
      if (stored && CONFIG.LOCALES[stored]) {
        state.locale = stored;
        return;
      }
    } catch (e) {}
    
    // Default to browser language
    const browserLang = navigator.language || navigator.userLanguage;
    if (browserLang && CONFIG.LOCALES[browserLang.split('-')[0]]) {
      state.locale = browserLang.split('-')[0];
    }
  }

  function showMessage(element, message, type = 'info') {
    if (!element) return;
    
    element.textContent = message;
    element.className = `pitane-message pitane-message-${type}`;
    element.style.display = 'block';
  }

  function hideMessage(element) {
    if (!element) return;
    element.style.display = 'none';
  }

  function setButtonState(button, disabled, text) {
    if (!button) return;
    
    button.disabled = disabled;
    if (text) {
      const originalText = button.getAttribute('data-original-text') || button.textContent;
      if (!button.getAttribute('data-original-text')) {
        button.setAttribute('data-original-text', originalText);
      }
      button.textContent = disabled ? text : originalText;
    }
  }

  // ============================================================================
  // API Communication
  // ============================================================================
  
  async function apiRequest(endpoint, options = {}) {
    const url = `${CONFIG.API_BASE_URL}${endpoint}`;
    
    const fetchOptions = {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...options.headers
      },
      ...options
    };

    if (options.body && fetchOptions.method !== 'GET') {
      fetchOptions.body = JSON.stringify(options.body);
    }

    try {
      const response = await fetch(url, fetchOptions);
      const data = await response.json();

      if (!response.ok) {
        throw {
          status: response.status,
          message: data.message || data.error || 'Request failed',
          data
        };
      }

      return data;
    } catch (error) {
      if (!error.status) {
        // Network error
        throw {
          status: 0,
          message: t('networkError'),
          isNetworkError: true
        };
      }
      throw error;
    }
  }

  async function getPriceQuote(formData) {
    const params = new URLSearchParams({
      pickup_address: formData.pickup_address,
      dropoff_address: formData.dropoff_address,
      pickup_datetime: formData.pickup_datetime,
      passengers: formData.passengers || 1,
      luggage: formData.luggage || 0,
      vehicle_type: formData.vehicle_type || 'standard'
    });

    return await apiRequest(`/api/price?${params.toString()}`);
  }

  async function createBooking(formData, idempotencyKey) {
    return await apiRequest('/api/book', {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey
      },
      body: formData
    });
  }

  // ============================================================================
  // Form Data Extraction
  // ============================================================================
  
  function extractFormData(form) {
    const data = {};
    const formElements = form.elements;

    for (let i = 0; i < formElements.length; i++) {
      const element = formElements[i];
      if (!element.name || !element.value) continue;

      const name = element.name;
      const value = element.value;

      // Map form field names to API field names
      switch (name.toLowerCase()) {
        case 'pickup':
        case 'pickup_address':
        case 'adresse de prise en charge':
          data.pickup_address = value;
          break;
        case 'destination':
        case 'dropoff_address':
        case 'adresse de destination':
          data.dropoff_address = value;
          break;
        case 'name':
        case 'nom complet':
          data.name = value;
          break;
        case 'phone':
        case 'téléphone':
          data.phone = value;
          break;
        case 'email':
          data.email = value;
          break;
        case 'date':
          data.date = value;
          break;
        case 'time':
          data.time = value;
          break;
        case 'passengers':
        case 'nombre de passagers':
          data.passengers = parseInt(value) || 1;
          break;
        case 'luggage':
        case 'bagages':
          data.luggage = parseInt(value) || 0;
          break;
        case 'servicetype':
        case 'vehicle_type':
        case 'type de service':
          data.vehicle_type = value;
          break;
        case 'anonymous':
          data.anonymous = element.checked || element.value === 'true';
          break;
        case 'client_profile_id':
          data.client_profile_id = value;
          break;
      }
    }

    // Combine date and time into pickup_datetime
    if (data.date && data.time) {
      data.pickup_datetime = `${data.date}T${data.time}:00+02:00`;
    } else if (data.date) {
      data.pickup_datetime = `${data.date}T09:00:00+02:00`;
    }

    // Add quote_id if available
    if (state.currentQuote && state.currentQuote.quote_id) {
      data.quote_id = state.currentQuote.quote_id;
    }

    return data;
  }

  // ============================================================================
  // Price Quote Integration
  // ============================================================================
  
  function setupPriceQuote(form) {
    if (!CONFIG.AUTO_PRICE_QUOTE) return;

    const pickupField = form.querySelector('[name="pickup"], [name="pickup_address"], #pickup');
    const dropoffField = form.querySelector('[name="destination"], [name="dropoff_address"], #destination');
    
    if (!pickupField || !dropoffField) return;

    // Find or create price display element
    let priceContainer = form.querySelector('[data-pitane-price]');
    if (!priceContainer) {
      priceContainer = document.createElement('div');
      priceContainer.setAttribute('data-pitane-price', '');
      priceContainer.className = 'pitane-price-container';
      priceContainer.style.display = 'none';
      
      // Try to insert after dropoff field
      const insertPoint = dropoffField.closest('.space-y-2') || dropoffField.parentElement;
      if (insertPoint && insertPoint.parentElement) {
        insertPoint.parentElement.insertBefore(priceContainer, insertPoint.nextSibling);
      }
    }

    function handleAddressChange() {
      clearTimeout(state.priceDebounceTimer);
      
      state.priceDebounceTimer = setTimeout(async () => {
        const formData = extractFormData(form);
        
        if (!formData.pickup_address || !formData.dropoff_address) {
          priceContainer.style.display = 'none';
          return;
        }

        if (!formData.pickup_datetime) {
          formData.pickup_datetime = new Date(Date.now() + 3600000).toISOString();
        }

        try {
          priceContainer.innerHTML = `<div class="pitane-price-loading">${t('calculatingPrice')}</div>`;
          priceContainer.style.display = 'block';

          const quote = await getPriceQuote(formData);
          state.currentQuote = quote;

          priceContainer.innerHTML = `
            <div class="pitane-price-result">
              <strong>${t('priceEstimate')}:</strong> 
              <span class="pitane-price-amount">${quote.price} ${quote.currency}</span>
              ${quote.distance_km ? `<span class="pitane-price-details">(${quote.distance_km} km)</span>` : ''}
            </div>
          `;
        } catch (error) {
          console.error('Price quote error:', error);
          priceContainer.innerHTML = `<div class="pitane-price-error">${t('priceError')}</div>`;
        }
      }, CONFIG.DEBOUNCE_MS);
    }

    pickupField.addEventListener('input', handleAddressChange);
    pickupField.addEventListener('change', handleAddressChange);
    dropoffField.addEventListener('input', handleAddressChange);
    dropoffField.addEventListener('change', handleAddressChange);
  }

  // ============================================================================
  // Form Submission Handler
  // ============================================================================
  
  async function handleFormSubmit(event, form) {
    event.preventDefault();
    
    if (state.isSubmitting) return;

    const submitButton = form.querySelector('[type="submit"]');
    const messageContainer = form.querySelector('[data-pitane-message]') || createMessageContainer(form);

    try {
      state.isSubmitting = true;
      setButtonState(submitButton, true, t('processing'));
      hideMessage(messageContainer);

      // Extract and validate form data
      const formData = extractFormData(form);
      
      if (!formData.pickup_address || !formData.dropoff_address || !formData.pickup_datetime) {
        throw new Error(t('validationError'));
      }

      // Generate idempotency key for duplicate prevention
      const idempotencyKey = `${formData.pickup_address}-${formData.dropoff_address}-${formData.pickup_datetime}-${Date.now()}`;

      // Create booking
      const response = await createBooking(formData, idempotencyKey);

      // Show success message
      showMessage(messageContainer, t('bookingSuccess'), 'success');

      // Reset form
      form.reset();
      state.currentQuote = null;
      
      // Hide price container if exists
      const priceContainer = form.querySelector('[data-pitane-price]');
      if (priceContainer) {
        priceContainer.style.display = 'none';
      }

      // Optional: Trigger custom event for analytics or further processing
      window.dispatchEvent(new CustomEvent('pitane-booking-success', {
        detail: { response }
      }));

    } catch (error) {
      console.error('Booking error:', error);
      
      let errorMessage = t('bookingError');
      if (error.isNetworkError) {
        errorMessage = error.message;
      } else if (error.status === 400 || error.status === 422) {
        errorMessage = error.message || t('validationError');
      } else if (error.status === 503) {
        errorMessage = error.message || t('bookingError');
      }

      showMessage(messageContainer, errorMessage, 'error');

      // Optional: Trigger custom event for error tracking
      window.dispatchEvent(new CustomEvent('pitane-booking-error', {
        detail: { error }
      }));

    } finally {
      state.isSubmitting = false;
      setButtonState(submitButton, false);
    }
  }

  function createMessageContainer(form) {
    const container = document.createElement('div');
    container.setAttribute('data-pitane-message', '');
    container.className = 'pitane-message';
    container.style.display = 'none';
    
    const submitButton = form.querySelector('[type="submit"]');
    if (submitButton && submitButton.parentElement) {
      submitButton.parentElement.insertBefore(container, submitButton);
    } else {
      form.appendChild(container);
    }
    
    return container;
  }

  // ============================================================================
  // Initialization
  // ============================================================================
  
  function initializeForms() {
    detectLocale();

    // Find all forms with Pitane integration
    const forms = document.querySelectorAll('[data-pitane-form], form[data-booking-form]');
    
    // If no explicit markers, try to find booking forms by structure
    if (forms.length === 0) {
      const allForms = document.querySelectorAll('form');
      allForms.forEach(form => {
        // Check if form has booking-related fields
        const hasPickup = form.querySelector('[name="pickup"], [name="pickup_address"], #pickup');
        const hasDropoff = form.querySelector('[name="destination"], [name="dropoff_address"], #destination');
        
        if (hasPickup && hasDropoff) {
          initializeForm(form);
        }
      });
    } else {
      forms.forEach(initializeForm);
    }

    console.log('[Pitane] Integration initialized:', forms.length, 'forms');
  }

  function initializeForm(form) {
    // Prevent multiple initialization
    if (form.hasAttribute('data-pitane-initialized')) return;
    form.setAttribute('data-pitane-initialized', 'true');

    // Setup price quote functionality
    setupPriceQuote(form);

    // Attach submit handler
    form.addEventListener('submit', (e) => handleFormSubmit(e, form));

    console.log('[Pitane] Form initialized:', form);
  }

  // ============================================================================
  // Inject Minimal Styles
  // ============================================================================
  
  function injectStyles() {
    const styleId = 'pitane-integration-styles';
    if (document.getElementById(styleId)) return;

    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      .pitane-message {
        padding: 12px 16px;
        margin: 16px 0;
        border-radius: 6px;
        font-size: 14px;
        line-height: 1.5;
      }
      .pitane-message-success {
        background-color: #d4edda;
        color: #155724;
        border: 1px solid #c3e6cb;
      }
      .pitane-message-error {
        background-color: #f8d7da;
        color: #721c24;
        border: 1px solid #f5c6cb;
      }
      .pitane-message-info {
        background-color: #d1ecf1;
        color: #0c5460;
        border: 1px solid #bee5eb;
      }
      .pitane-price-container {
        margin: 16px 0;
        padding: 12px 16px;
        background-color: #f8f9fa;
        border: 1px solid #dee2e6;
        border-radius: 6px;
      }
      .pitane-price-result {
        font-size: 16px;
        color: #333;
      }
      .pitane-price-amount {
        font-size: 20px;
        font-weight: bold;
        color: #007bff;
        margin-left: 8px;
      }
      .pitane-price-details {
        font-size: 14px;
        color: #666;
        margin-left: 8px;
      }
      .pitane-price-loading, .pitane-price-error {
        font-size: 14px;
        color: #666;
      }
      .pitane-price-error {
        color: #dc3545;
      }
    `;
    document.head.appendChild(style);
  }

  // ============================================================================
  // Public API
  // ============================================================================
  
  window.PitaneIntegration = {
    init: initializeForms,
    setApiUrl: (url) => { CONFIG.API_BASE_URL = url; },
    setLocale: (locale) => { state.locale = locale; },
    getQuote: getPriceQuote,
    createBooking: createBooking
  };

  // Auto-initialize when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      injectStyles();
      initializeForms();
    });
  } else {
    injectStyles();
    initializeForms();
  }

})();
