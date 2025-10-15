// Get raw response from Pitane API
import dotenv from 'dotenv';
dotenv.config();

const PITANE_API_KEY = process.env.PITANE_API_KEY;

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

async function test() {
  const url = 'https://api.pitane.dev/pitane/rest/TPV3/Service/bookings/json/';
  
  console.log('Testing:', url);
  console.log('\nPayload:', JSON.stringify(payload, null, 2));
  
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'pitane-key': PITANE_API_KEY
    },
    body: JSON.stringify(payload)
  });

  console.log('\nStatus:', response.status);
  console.log('Headers:', Object.fromEntries(response.headers));
  
  const text = await response.text();
  console.log('\nRaw Response:');
  console.log(text);
  
  // Try to parse it
  try {
    const cleaned = text.replace(/,\s*}/g, '}').replace(/,\s*]/g, ']');
    const json = JSON.parse(cleaned);
    console.log('\nParsed (cleaned):');
    console.log(JSON.stringify(json, null, 2));
  } catch (e) {
    console.log('\nCould not parse even after cleaning:', e.message);
  }
}

test().catch(console.error);
