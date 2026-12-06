const { createClient } = require('@supabase/supabase-js');
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = require('../config/constants');

let client = null;

function getSupabase() {
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    return null;
  }
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (url, options) => {
        try { return await fetch(url, options); }
        catch (error) {
          const code = error.cause?.code || error.code || 'NETWORK_ERROR';
          throw new Error(`Supabase connection failed (${code}). Check SUPABASE_URL, DNS/network access, and whether the Supabase project is active.`);
        }
      } },
    });
  }
  return client;
}

async function saveBetaSignup({ name, email, location, pincode }) {
  const supabase = getSupabase();
  if (!supabase) {
    throw new Error('Supabase is not configured (SUPABASE_URL and SUPABASE_SECRET_KEY required)');
  }

  const { data, error } = await supabase
    .from('beta_signups')
    .insert({
      name,
      email: email.toLowerCase(),
      location,
      pincode,
    })
    .select()
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new Error('This email is already registered for the beta program');
    }
    throw new Error(error.message);
  }

  return data;
}

module.exports = { saveBetaSignup, getSupabase };
