// Direct test of Pitane API to see exact error
import dotenv from 'dotenv';
dotenv.config();

const PITANE_API_KEY = process.env.PITANE_API_KEY;
const PITANE_BASE_URL = process.env.PITANE_BASE_URL || 'https://api.pitane.dev/pitane/rest/TPV3/Service';

async function testPitaneAPI() {
  console.log('\n🔍 Testing Pitane API Direct Connection\n');
  console.log('API Key:', PITANE_API_KEY ? PITANE_API_KEY.substring(0, 10) + '...' : 'MISSING');
  console.log('Base URL:', PITANE_BASE_URL);
  console.log('\n---\n');

  // Test payload matching the spec you provided
  const payload = {
    from: {
      physicalAddress: {
        streetAddress: "Marinus van Meelweg 12",
        postalCode: "5657 EN",
        country: "NL"
      }
    },
    to: {
      physicalAddress: {
        streetAddress: "Bahialaan 400",
        postalCode: "3063 CB",
        country: "NL"
      }
    },
    customer: {
      firstName: "John",
      lastName: "Doe",
      email: "john.doe@example.com"
    },
    departureTime: "2025-10-15T14:30:00"
  };

  console.log('📤 Request Payload:');
  console.log(JSON.stringify(payload, null, 2));
  console.log('\n---\n');

  // Try different endpoint variations
  const endpoints = [
    '/bookings/json/',
    '/bookings',
    '/booking/json/',
    '/booking',
    '/api/bookings',
    '/v3/bookings'
  ];

  for (const endpoint of endpoints) {
    const url = `${PITANE_BASE_URL}${endpoint}`;
    console.log(`\n🔗 Testing: ${url}`);
    
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'pitane-key': PITANE_API_KEY
        },
        body: JSON.stringify(payload)
      });

      console.log(`   Status: ${response.status} ${response.statusText}`);
      
      const contentType = response.headers.get('content-type');
      console.log(`   Content-Type: ${contentType}`);
      
      let data;
      if (contentType && contentType.includes('application/json')) {
        data = await response.json();
      } else {
        const text = await response.text();
        data = { raw: text.substring(0, 500) };
      }
      
      console.log('   Response:', JSON.stringify(data, null, 2));
      
      if (response.ok) {
        console.log('\n✅ SUCCESS! This endpoint works!');
        console.log('Use this endpoint:', endpoint);
        break;
      }
      
    } catch (error) {
      console.log(`   ❌ Error: ${error.message}`);
    }
  }

  // Also test with tp.pitanelink.eu
  console.log('\n\n🔗 Testing alternative base URL: https://tp.pitanelink.eu');
  
  try {
    const response = await fetch('https://tp.pitanelink.eu/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'pitane-key': PITANE_API_KEY
      },
      body: JSON.stringify(payload)
    });

    console.log(`   Status: ${response.status} ${response.statusText}`);
    const data = await response.json().catch(() => ({ raw: 'Not JSON' }));
    console.log('   Response:', JSON.stringify(data, null, 2));
    
  } catch (error) {
    console.log(`   ❌ Error: ${error.message}`);
  }

  console.log('\n\n✅ Test complete!\n');
}

testPitaneAPI().catch(console.error);
