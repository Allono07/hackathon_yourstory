const NodeGeocoder = require('node-geocoder');

/**
 * Reverse Geocoding Service using OpenStreetMap Nominatim
 */
class ReverseGeocodingService {
  constructor() {
    this.geocoder = NodeGeocoder({
      provider: 'openstreetmap',
      formatter: null,
      httpAdapter: 'https',
      apiKey: null, // OSM doesn't require API key
      language: 'en'
    });
  }

  /**
   * Get address details from coordinates
   * @param {number} latitude 
   * @param {number} longitude 
   * @returns {Object} Address details including street, cross, area
   */
  async reverseGeocode(latitude, longitude) {
    try {
      console.log(`🗺️  Reverse geocoding: ${latitude}, ${longitude}`);
      
      const results = await this.geocoder.reverse({ lat: latitude, lon: longitude });
      
      if (!results || results.length === 0) {
        console.log('⚠️  No results found for coordinates');
        return null;
      }

      const location = results[0];
      
      const addressDetails = {
        street: location.streetName || location.formattedAddress || 'Unknown Street',
        streetNumber: location.streetNumber || '',
        city: location.city || location.county || '',
        state: location.state || location.administrativeLevels?.level1long || '',
        country: location.country || '',
        countryCode: location.countryCode || '',
        zipcode: location.zipcode || '',
        formattedAddress: location.formattedAddress || '',
        extra: {
          neighbourhood: location.extra?.neighbourhood || '',
          suburb: location.extra?.suburb || '',
          quarter: location.extra?.quarter || ''
        }
      };

      console.log(`✅ Geocoded address: ${addressDetails.formattedAddress}`);
      
      return addressDetails;
    } catch (error) {
      console.error('❌ Error in reverse geocoding:', error.message);
      return null;
    }
  }

  /**
   * Extract street/cross information for matching
   * @param {Object} addressDetails 
   * @returns {string} Street identifier for matching
   */
  getStreetIdentifier(addressDetails) {
    if (!addressDetails) return '';
    
    // Create a normalized street identifier
    const parts = [
      addressDetails.street,
      addressDetails.extra?.neighbourhood,
      addressDetails.extra?.suburb
    ].filter(Boolean);
    
    return parts.join(' | ').toLowerCase();
  }
}

module.exports = new ReverseGeocodingService();
