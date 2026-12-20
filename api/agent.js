// ════════════════════════════════════════════════════════════════
// COMPLIANCENG — AGENT (Vercel serverless function)
// Deploy path: /api/agent.js
//
// One file handling login, signup, password change, and registration
// fee payment — dispatched by `action` in the POST body (same pattern
// as checkout.js's `stage` and share-certificates.js's `stage`).
// Combines what was previously agent-login.js + agent-signup.js +
// agent-change-password.js + agent-fee-payment.js into a single
// serverless function, to stay under Vercel's per-plan function count limit.
//
// action: 'login'            — public
// action: 'signup'           — public
// action: 'change-password'  — requires X-Agent-Token
// action: 'fee-payment'      — requires X-Agent-Token
//
// Required environment variables:
//   AIRTABLE_KEY, AIRTABLE_BASE, SESSION_SECRET     (all actions)
//   PAYSTACK_SECRET_KEY                              (fee-payment only)
// ════════════════════════════════════════════════════════════════

const crypto = require('crypto');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Keep in sync with FEE_DIGITAL / FEE_PHYSICAL in agent.html's config.
const FEE_DIGITAL = 5000;
const FEE_PHYSICAL = 5000;
const RECRUITMENT_BONUS = 1500;

// ── Shared crypto/auth helpers ──────────────────────────────────────

function scryptHash(password, saltHex) {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}
function sha256Hex(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}
function safeEqual(a, b) {
  const bufA = Buffer.from(a || ''), bufB = Buffer.from(b || '');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}
function verifyAgentToken(token) {
  if (!token || !process.env.SESSION_SECRET) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expected = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(payloadB64).digest('hex');
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64').toString());
    if (payload.type !== 'agent') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null;
    return payload;
  } catch (e) { return null; }
}
function signAgentToken(code, recordId) {
  const payload = Buffer.from(JSON.stringify({ type: 'agent', code, recordId, exp: Date.now() + SESSION_TTL_MS })).toString('base64');
  const sig = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}
function generateCode() {
  let code = 'AGT-';
  for (let i = 0; i < 6; i++) code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  return code;
}
function esc(str) { return String(str || '').replace(/'/g, "\\'"); }

// ── Shared Airtable helper (Agents table) ───────────────────────────

async function airtableAgents(pathOrQuery, options = {}) {
  const url = `https://api.airtable.com/v0/${process.env.AIRTABLE_BASE}/Agents${pathOrQuery || ''}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Authorization': `Bearer ${process.env.AIRTABLE_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
}

// ── Shared rate limiter (distinct keys per action, so e.g. login
// attempts never count against signup attempts) ────────────────────
const attempts = new Map();
function tooManyAttempts(key, limit, windowMs) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.start > windowMs) { attempts.set(key, { start: now, count: 1 }); return false; }
  entry.count++;
  return entry.count > limit;
}

// ── ACTION: login (formerly agent-login.js) ─────────────────────────

async function handleLogin(req, res, body) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  if (tooManyAttempts('agent-login:' + ip, 15, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts — please try again later' });
  }

  const { email, password } = body;
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const cleanEmail = email.trim().toLowerCase().replace(/'/g, "\\'");

  const formula = encodeURIComponent(`{Email}='${cleanEmail}'`);
  const lookupRes = await airtableAgents(`?filterByFormula=${formula}&maxRecords=1`);
  const data = lookupRes.body;

  const genericError = () => res.status(401).json({ error: 'Incorrect email or password' });
  if (!data.records || !data.records.length) return genericError();

  const record = data.records[0];
  const agent = record.fields;

  let valid = false;
  if (agent['Password Salt']) {
    valid = safeEqual(scryptHash(password, agent['Password Salt']), agent['Password Hash']);
  } else if (agent['Password Hash']) {
    // Legacy unsalted SHA-256 account — transparently upgraded on successful login
    valid = safeEqual(sha256Hex(password), agent['Password Hash']);
    if (valid) {
      const newSalt = crypto.randomBytes(16).toString('hex');
      const newHash = scryptHash(password, newSalt);
      airtableAgents(`/${record.id}`, { method: 'PATCH', body: JSON.stringify({ fields: { 'Password Hash': newHash, 'Password Salt': newSalt } }) }).catch(() => {});
    }
  }

  if (!valid) return genericError();
  if (agent['Status'] !== 'Active') {
    return res.status(403).json({ error: 'Your account is currently inactive. Please contact ComplianceNG.' });
  }

  const token = signAgentToken(agent['Code'], record.id);
  const safeFields = { ...agent };
  delete safeFields['Password Hash'];
  delete safeFields['Password Salt'];

  return res.status(200).json({ token, agent: { ...safeFields, record_id: record.id } });
}

// ── ACTION: signup (formerly agent-signup.js) ───────────────────────

async function handleSignup(req, res, body) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  if (tooManyAttempts('agent-signup:' + ip, 8, 60 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many signup attempts from this connection — please try again later' });
  }

  const name  = (body.name || '').trim();
  const phone = (body.phone || '').trim();
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';
  const agentType = body.agentType === 'physical' ? 'physical' : 'digital';
  const state   = (body.state || '').trim();
  const lga     = (body.lga || '').trim();
  const address = (body.address || '').trim();
  const recruiterCode = (body.recruiterCode || '').trim().toUpperCase();
  const consentGiven = body.consentGiven === true;
  const privacyPolicyVersion = (body.privacyPolicyVersion || '').trim();

  if (!name) return res.status(400).json({ error: 'Name is required' });
  if (phone.length < 8) return res.status(400).json({ error: 'A valid phone number is required' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'A valid email is required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (agentType === 'physical' && (!state || !lga || !address)) {
    return res.status(400).json({ error: 'State, LGA, and Street Address are required for store/kiosk agents' });
  }
  if (!consentGiven) return res.status(400).json({ error: 'Privacy Policy consent is required' });

  const emailFormula = encodeURIComponent(`{Email}='${email.replace(/'/g, "\\'")}'`);
  const existing = await airtableAgents(`?filterByFormula=${emailFormula}&maxRecords=1`);
  if (existing.body?.records?.length) {
    return res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
  }

  let code, codeIsUnique = false;
  for (let i = 0; i < 10 && !codeIsUnique; i++) {
    code = generateCode();
    const codeFormula = encodeURIComponent(`{Code}='${code}'`);
    const check = await airtableAgents(`?filterByFormula=${codeFormula}&maxRecords=1`);
    codeIsUnique = !(check.body?.records?.length);
  }
  if (!codeIsUnique) return res.status(500).json({ error: 'Could not generate a unique agent code — please try again' });

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = scryptHash(password, salt);

  const fields = {
    'Name': name, 'Phone': phone, 'Email': email, 'Password Hash': hash, 'Password Salt': salt,
    'Code': code, 'Agent Type': agentType, 'Commission Rate': 0.30, 'Status': 'Active',
    'Joined': new Date().toISOString(), 'Consent Given': true, 'Consent Timestamp': new Date().toISOString(),
    'Privacy Policy Version': privacyPolicyVersion || 'unspecified',
  };
  if (agentType === 'physical') {
    fields['Store State'] = state; fields['Store LGA'] = lga; fields['Store Address'] = address;
  }
  if (recruiterCode) fields['Recruited By Agent Code'] = recruiterCode;

  const created = await airtableAgents('', { method: 'POST', body: JSON.stringify({ fields }) });
  if (!created.ok) {
    const msg = created.body?.error?.message || created.body?.error || 'Could not create your account';
    return res.status(created.status || 500).json({ error: msg });
  }

  const token = signAgentToken(code, created.body.id);
  return res.status(200).json({
    token,
    agent: { ...fields, record_id: created.body.id, 'Password Hash': undefined, 'Password Salt': undefined },
    code,
  });
}

// ── ACTION: change-password (formerly agent-change-password.js) ────

async function handleChangePassword(req, res, body, agentSession) {
  if (tooManyAttempts('pw-change:' + agentSession.recordId, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts — please try again later' });
  }

  const { currentPassword, newPassword } = body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Current and new password are required' });
  if (newPassword.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });

  const getRes = await airtableAgents(`/${agentSession.recordId}`);
  if (!getRes.ok) return res.status(404).json({ error: 'Account not found' });
  const agent = getRes.body.fields;

  let valid = false;
  if (agent['Password Salt']) {
    valid = safeEqual(scryptHash(currentPassword, agent['Password Salt']), agent['Password Hash']);
  } else if (agent['Password Hash']) {
    valid = safeEqual(sha256Hex(currentPassword), agent['Password Hash']);
  }
  if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });

  const newSalt = crypto.randomBytes(16).toString('hex');
  const newHash = scryptHash(newPassword, newSalt);
  const patchRes = await airtableAgents(`/${agentSession.recordId}`, {
    method: 'PATCH', body: JSON.stringify({ fields: { 'Password Hash': newHash, 'Password Salt': newSalt } }),
  });
  if (!patchRes.ok) return res.status(502).json({ error: 'Could not update password — please try again' });

  return res.status(200).json({ ok: true });
}

// ── ACTION: fee-payment (formerly agent-fee-payment.js) ─────────────

async function handleFeePayment(req, res, body, agentSession) {
  if (!process.env.PAYSTACK_SECRET_KEY) return res.status(500).json({ error: 'Server is not configured' });

  if (tooManyAttempts('fee-payment:' + agentSession.recordId, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many attempts — please try again later' });
  }

  const { paymentReference } = body;
  if (!paymentReference) return res.status(400).json({ error: 'Missing payment reference' });

  const getRes = await airtableAgents(`/${agentSession.recordId}`);
  if (!getRes.ok) return res.status(404).json({ error: 'Account not found' });
  const agent = getRes.body.fields;

  if (agent['Registration Fee Paid'] === true) {
    return res.status(200).json({ ok: true, alreadyPaid: true });
  }

  const expectedFee = agent['Agent Type'] === 'physical' ? FEE_PHYSICAL : FEE_DIGITAL;

  const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(paymentReference)}`, {
    headers: { 'Authorization': `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
  });
  const verifyBody = await verifyRes.json().catch(() => ({}));
  if (!verifyRes.ok || !verifyBody.status || verifyBody.data?.status !== 'success') {
    return res.status(402).json({ error: 'Payment could not be verified' });
  }
  const paidNaira = Number(verifyBody.data.amount || 0) / 100;
  if (Math.abs(paidNaira - expectedFee) > 1) {
    return res.status(402).json({ error: `Paid amount does not match the expected registration fee (₦${expectedFee.toLocaleString()})` });
  }

  const patchRes = await airtableAgents(`/${agentSession.recordId}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields: {
      'Registration Fee Paid': true, 'Reg Fee Reference': paymentReference, 'Reg Fee Paid At': new Date().toISOString(),
    }}),
  });
  if (!patchRes.ok) return res.status(502).json({ error: 'Could not record payment — please contact support' });

  // Credit the recruiter, if any — best-effort, doesn't block the response
  const recruiterCode = agent['Recruited By Agent Code'];
  if (recruiterCode) {
    try {
      const recruiterFormula = encodeURIComponent(`{Code}='${esc(recruiterCode)}'`);
      const recruiterRes = await airtableAgents(`?filterByFormula=${recruiterFormula}&maxRecords=1`);
      const recruiterRecord = recruiterRes.body?.records?.[0];
      if (recruiterRecord) {
        const currentBonus = Number(recruiterRecord.fields['Agent Recruitment Bonus'] || 0);
        await airtableAgents(`/${recruiterRecord.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ fields: {
            'Agent Recruitment Bonus': currentBonus + RECRUITMENT_BONUS,
            'Last Recruited Agent': `${agent['Name'] || ''} (${agent['Code'] || ''})`,
          }}),
        });
      }
    } catch (e) {
      console.warn('Could not credit recruiter bonus:', e.message);
    }
  }

  return res.status(200).json({ ok: true, feePaid: expectedFee });
}

// ── ENTRY POINT ───────────────────────────────────────────────────────

module.exports = async (req, res) => {
  if (process.env.ALLOWED_ORIGIN) res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Agent-Token');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  if (!process.env.AIRTABLE_KEY || !process.env.AIRTABLE_BASE || !process.env.SESSION_SECRET) {
    return res.status(500).json({ error: 'Server is not configured' });
  }

  const body = req.body || {};
  const action = body.action; // 'login' | 'signup' | 'change-password' | 'fee-payment'
  if (!['login', 'signup', 'change-password', 'fee-payment'].includes(action)) {
    return res.status(400).json({ error: 'Invalid action' });
  }

  try {
    if (action === 'login') return await handleLogin(req, res, body);
    if (action === 'signup') return await handleSignup(req, res, body);

    // change-password and fee-payment both require a valid agent session
    const agentSession = verifyAgentToken(req.headers['x-agent-token']);
    if (!agentSession) return res.status(401).json({ error: 'Please log in again' });

    if (action === 'change-password') return await handleChangePassword(req, res, body, agentSession);
    return await handleFeePayment(req, res, body, agentSession);
  } catch (e) {
    console.error('agent.js error:', e.message);
    return res.status(502).json({ error: 'Request failed: ' + e.message });
  }
};
