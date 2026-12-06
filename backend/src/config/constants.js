module.exports = {
  PORT: process.env.PORT || 3000,

  PROXIMITY_THRESHOLD: parseInt(process.env.PROXIMITY_THRESHOLD, 10) || 50,
  INACTIVITY_THRESHOLD: (parseInt(process.env.INACTIVITY_THRESHOLD, 10) || 5 * 60) * 1000,

  // Cooldown between alerts per resident (minutes)
  ALERT_COOLDOWN: parseInt(process.env.ALERT_COOLDOWN, 10) || 3,
  WEB_PUSH_ENABLED: process.env.WEB_PUSH_ENABLED === 'true',
  MOCK_OTP_TTL_MS: 3 * 60 * 1000,
  MOCK_OTP_PHONE_RATE_WINDOW_MINUTES: 15,
  MOCK_OTP_PHONE_RATE_LIMIT: 5,

  TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
  TWILIO_PHONE_NUMBER: process.env.TWILIO_PHONE_NUMBER,

  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',

  ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'admin',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  ADMIN_SESSION_TTL_MS: (parseInt(process.env.ADMIN_SESSION_TTL_HOURS, 10) || 24) * 60 * 60 * 1000,

  // Beta signup
  OTP_TTL_MS: 5 * 60 * 1000,
  OTP_RESEND_COOLDOWN_MS: 5 * 60 * 1000,

  SUPABASE_URL: process.env.SUPABASE_URL || 'https://bwxifutyfqbcvvizwzpm.supabase.co',
  // Publishable = anon/public key | Secret = service_role key (use secret on backend for writes)
  SUPABASE_PUBLISHABLE_KEY:
    process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || 'sb_publishable_kQbdOOUzF5iCNHWwH12bog_FFzgOG91',
  SUPABASE_SECRET_KEY:
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,

  EMAILJS_SERVICE_ID: process.env.EMAILJS_SERVICE_ID || 'service_7agl7zb',
  EMAILJS_PUBLIC_KEY: process.env.EMAILJS_PUBLIC_KEY || 'ckyHbsirYhlSysn',
  EMAILJS_PRIVATE_KEY: process.env.EMAILJS_PRIVATE_KEY,
  EMAILJS_OTP_TEMPLATE_ID: process.env.EMAILJS_OTP_TEMPLATE_ID || 'template_lz8briu',
  EMAILJS_ADMIN_TEMPLATE_ID: process.env.EMAILJS_ADMIN_TEMPLATE_ID || 'template_qobwmoc',
  ADMIN_NOTIFY_EMAIL: process.env.ADMIN_NOTIFY_EMAIL || 'allono.at@gmail.com',
  SUPPORT_WHATSAPP: '+918129445708',

  GA_MEASUREMENT_ID: process.env.GA_MEASUREMENT_ID || 'G-285E706VWH',

  SIMULATION_DASHBOARD_URL:
    process.env.SIMULATION_DASHBOARD_URL || 'https://www.trashbuddy.in/simulationdashboard/',
};
