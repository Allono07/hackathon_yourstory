// Simple Node.js/Express server for testing resident registration
// Install: npm install express cors body-parser
// Run: node test_server.js

const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');

const app = express();
const PORT = 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());

// In-memory storage for testing
const residents = [];

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'Server is running', timestamp: new Date() });
});

// Get all residents
app.get('/api/residents', (req, res) => {
  res.json({
    success: true,
    count: residents.length,
    data: residents
  });
});

// Register a new resident
app.post('/api/residents', (req, res) => {
  try {
    const { id, name, latitude, longitude, street, laneNumber, crossNumber, pincode } = req.body;

    // Validation
    if (!id || !name || !latitude || !longitude || !street || !laneNumber || !crossNumber || !pincode) {
      return res.status(400).json({
        success: false,
        message: 'All fields are required'
      });
    }

    // Check if resident already exists
    const existingResident = residents.find(r => r.id === id);
    if (existingResident) {
      return res.status(409).json({
        success: false,
        message: 'Resident with this ID already exists'
      });
    }

    // Create resident object
    const resident = {
      id,
      name,
      latitude: parseFloat(latitude),
      longitude: parseFloat(longitude),
      street,
      laneNumber,
      crossNumber,
      pincode,
      registeredAt: new Date().toISOString()
    };

    // Store resident
    residents.push(resident);

    console.log('✅ New resident registered:', resident);

    res.status(201).json({
      success: true,
      message: 'Resident registered successfully',
      data: resident
    });

  } catch (error) {
    console.error('❌ Error registering resident:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error.message
    });
  }
});

// Get resident by ID
app.get('/api/residents/:id', (req, res) => {
  const resident = residents.find(r => r.id === req.params.id);
  
  if (!resident) {
    return res.status(404).json({
      success: false,
      message: 'Resident not found'
    });
  }

  res.json({
    success: true,
    data: resident
  });
});

// Update resident
app.put('/api/residents/:id', (req, res) => {
  const index = residents.findIndex(r => r.id === req.params.id);
  
  if (index === -1) {
    return res.status(404).json({
      success: false,
      message: 'Resident not found'
    });
  }

  const updatedResident = {
    ...residents[index],
    ...req.body,
    updatedAt: new Date().toISOString()
  };

  residents[index] = updatedResident;

  console.log('✅ Resident updated:', updatedResident);

  res.json({
    success: true,
    message: 'Resident updated successfully',
    data: updatedResident
  });
});

// Delete resident
app.delete('/api/residents/:id', (req, res) => {
  const index = residents.findIndex(r => r.id === req.params.id);
  
  if (index === -1) {
    return res.status(404).json({
      success: false,
      message: 'Resident not found'
    });
  }

  const deleted = residents.splice(index, 1)[0];

  console.log('✅ Resident deleted:', deleted);

  res.json({
    success: true,
    message: 'Resident deleted successfully',
    data: deleted
  });
});

// Start server
app.listen(PORT, () => {
  console.log('🚀 Test Server Started');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`📡 Server running on http://localhost:${PORT}`);
  console.log(`🔍 Health check: http://localhost:${PORT}/health`);
  console.log(`📍 API endpoint: http://localhost:${PORT}/api/residents`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('\n📝 Sample curl command:');
  console.log(`curl -X POST 'http://localhost:${PORT}/api/residents' \\`);
  console.log(`  -H 'Content-Type: application/json' \\`);
  console.log(`  -d '{`);
  console.log(`    "id": "R1001",`);
  console.log(`    "name": "John Doe",`);
  console.log(`    "latitude": 12.932156,`);
  console.log(`    "longitude": 77.608923,`);
  console.log(`    "street": "5th Main",`);
  console.log(`    "laneNumber": "3rd Cross",`);
  console.log(`    "crossNumber": "A Block",`);
  console.log(`    "pincode": "560001"`);
  console.log(`  }'`);
  console.log('\n📱 Use in Flutter app:');
  console.log('   Update endpoint to your machine\'s IP address');
  console.log(`   Example: http://192.168.1.100:${PORT}/api/residents`);
  console.log('\n⚠️  To get your IP address:');
  console.log('   macOS/Linux: ifconfig | grep "inet "');
  console.log('   Windows: ipconfig\n');
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n\n👋 Shutting down server...');
  console.log(`📊 Total residents registered: ${residents.length}`);
  process.exit(0);
});
