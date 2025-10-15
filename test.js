/**
 * Pitane API Integration Test Suite
 * Run with: node test.js
 */

import dotenv from 'dotenv';
dotenv.config();

const API_BASE = `http://localhost:${process.env.PORT || 3001}`;

async function runTests() {
  console.log('Starting Pitane API Tests...\n');
  
  try {
    // Test 1: Health Check
    console.log('1. Testing health check...');
    const health = await fetch(`${API_BASE}/api/health`);
    const healthData = await health.json();
    console.log('✅ Health:', healthData.status);
    
    // Test 2: Price Quote
    console.log('\n2. Testing price quote...');
    const params = new URLSearchParams({
      pickup_address: 'Brussels Airport',
      dropoff_address: 'Grand Place Brussels',
      pickup_datetime: '2025-10-15T14:30:00+02:00',
      passengers: 2
    });
    const price = await fetch(`${API_BASE}/api/price?${params}`);
    const priceData = await price.json();
    console.log('✅ Quote:', priceData);
    
    // Test 3: Booking validation
    console.log('\n3. Testing booking validation...');
    const invalid = await fetch(`${API_BASE}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickup_address: 'Test' })
    });
    console.log('✅ Validation returns 400:', invalid.status === 400);
    
    console.log('\n✅ All tests completed!');
  } catch (error) {
    console.error('❌ Test failed:', error.message);
  }
}

runTests();
