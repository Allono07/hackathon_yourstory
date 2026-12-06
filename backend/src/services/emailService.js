const emailjs = require('@emailjs/nodejs');
const {
  EMAILJS_SERVICE_ID,
  EMAILJS_PUBLIC_KEY,
  EMAILJS_PRIVATE_KEY,
  EMAILJS_OTP_TEMPLATE_ID,
  EMAILJS_ADMIN_TEMPLATE_ID,
  ADMIN_NOTIFY_EMAIL,
} = require('../config/constants');

function ensureEmailJsConfigured() {
  if (!EMAILJS_SERVICE_ID || !EMAILJS_PUBLIC_KEY || !EMAILJS_PRIVATE_KEY) {
    throw new Error('EmailJS is not configured');
  }
}

function toEmailJsError(error) {
  let message =
    error?.text ||
    error?.message ||
    (typeof error === 'string' ? error : 'EmailJS request failed');

  if (/recipient.*address is empty/i.test(message)) {
    message +=
      ' — In EmailJS template settings, set "To Email" to {{user_email}} (OTP template) or {{to_email}} (admin template), then save.';
  }

  const wrapped = new Error(message);
  if (error?.status) {
    wrapped.statusCode = error.status;
  }
  return wrapped;
}

async function sendEmailJs(templateId, templateParams) {
  try {
    await emailjs.send(EMAILJS_SERVICE_ID, templateId, templateParams, {
      publicKey: EMAILJS_PUBLIC_KEY,
      privateKey: EMAILJS_PRIVATE_KEY,
    });
  } catch (error) {
    console.error('[EmailJS] Send failed:', error?.status, error?.text || error?.message || error);
    throw toEmailJsError(error);
  }
}

async function sendOtpEmail({ email, name, otp }) {
  ensureEmailJsConfigured();
  if (!EMAILJS_OTP_TEMPLATE_ID) {
    throw new Error('EMAILJS_OTP_TEMPLATE_ID is not configured');
  }

  await sendEmailJs(EMAILJS_OTP_TEMPLATE_ID, {
    to_email: email,
    user_email: email,
    email,
    to_name: name,
    user_name: name,
    name,
    otp,
    message: `Your Trash Buddy beta verification code is ${otp}. It expires in 5 minutes.`,
  });
}

async function sendAdminSubmissionEmail({ name, email, location, pincode }) {
  ensureEmailJsConfigured();
  if (!EMAILJS_ADMIN_TEMPLATE_ID) {
    console.warn('[EmailJS] Admin template not configured — skipping admin notification');
    return;
  }
  if (!ADMIN_NOTIFY_EMAIL) {
    console.warn('[EmailJS] ADMIN_NOTIFY_EMAIL not set — skipping admin notification');
    return;
  }

  await sendEmailJs(EMAILJS_ADMIN_TEMPLATE_ID, {
      to_email: ADMIN_NOTIFY_EMAIL,
      admin_email: ADMIN_NOTIFY_EMAIL,
      name,
      user_name: name,
      email,
      user_email: email,
      location,
      pincode,
      message: `New beta signup: ${name} (${email}) — ${location}, ${pincode}`,
    });
}

module.exports = { sendOtpEmail, sendAdminSubmissionEmail };
