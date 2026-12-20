// ════════════════════════════════════════════════════════════════
// COMPLIANCENG — CENTRAL CONFIG
// Include this FIRST on every page, before any other script.
//
// IMPORTANT: The Airtable token and admin password no longer live here.
// They live server-side only, as environment variables on the two
// serverless functions in /api (api/airtable.js and api/admin-login.js).
// This file only holds values that are safe to expose in the browser.
// ════════════════════════════════════════════════════════════════

const CNG_CONFIG = {

  // ── API PROXY ────────────────────────────────────────────────
  // Every Airtable call goes through this serverless endpoint instead
  // of hitting api.airtable.com directly, so the real token is never
  // shipped to the browser. See /api/airtable.js.
  API_BASE: '/api',

  // ── TABLE NAMES ───────────────────────────────────────────────
  // Safe to expose — these are just table names, not credentials.
  TABLE_AGENTS:      'Agents',
  TABLE_APPS:        'Applications',
  TABLE_PAYMENTS:    'Confirmed Payments',
  TABLE_WITHDRAWALS: 'Withdrawals',
  TABLE_CATEGORIES:  'Categories',
  TABLE_SERVICES:    'Services',
  TABLE_PACKAGES:    'Addon Packages',
  TABLE_INQUIRIES:   'Inquiries',

  // ── PAYSTACK ─────────────────────────────────────────────────
  // Public keys are meant to be client-side — this one is fine here.
  // Get from: dashboard.paystack.com → Settings → API Keys
  PAYSTACK_KEY: 'pk_test_YOUR_KEY_HERE',     // ← paste your Paystack public key

  // ── SITE ─────────────────────────────────────────────────────
  SITE_URL: 'https://compliance.ng',
  WA_NUMBER: '2347047381886',

  // ── REFERRAL ─────────────────────────────────────────────────
  REFERRAL_TTL_DAYS: 30,
  DEFAULT_COMMISSION_RATE: 0.30,             // 30% of ComplianceNG's cut

};

// ── AIRTABLE HELPER ───────────────────────────────────────────────
// Single fetch wrapper used by all pages. Calls our own serverless proxy
// (never Airtable directly), and automatically attaches the admin session
// token when one exists — see /api/admin-login.js for how that's issued.
async function airtableFetch(path, options = {}) {
  const adminToken = sessionStorage.getItem('cng_admin_token');

  const res = await fetch(`${CNG_CONFIG.API_BASE}/airtable?path=${encodeURIComponent(path)}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
      ...(options.headers || {})
    },
    body: options.body
  });

  let body;
  try { body = await res.json(); } catch(e) { body = {}; }

  if (!res.ok) {
    const msg = body?.error?.message || body?.error || `HTTP ${res.status}`;
    throw new Error(`API ${res.status}: ${msg}`);
  }

  return body;
}

// ── ADMIN SESSION ─────────────────────────────────────────────────
// Checks the password server-side via /api/admin-login and stores the
// short-lived signed token it returns. The password itself never lives
// in this file or anywhere else in the browser.
async function adminLogin(password) {
  const res = await fetch(`${CNG_CONFIG.API_BASE}/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Login failed');
  sessionStorage.setItem('cng_admin_token', body.token);
  return true;
}

function adminLogout() {
  sessionStorage.removeItem('cng_admin_token');
}

function isAdminLoggedIn() {
  return !!sessionStorage.getItem('cng_admin_token');
}

// ── QUICK CHECK ───────────────────────────────────────────────────
(function checkConfig() {
  if (CNG_CONFIG.PAYSTACK_KEY === 'pk_test_YOUR_KEY_HERE') {
    console.warn(
      '%c⚠ ComplianceNG: Paystack key not set.\nOpen config.js and paste your public key into PAYSTACK_KEY.',
      'color:#C0392B; font-weight:bold; font-size:13px'
    );
  }
})();
