// ════════════════════════════════════════════════════════════════
// COMPLIANCENG — AIRTABLE PROXY (Vercel serverless function)
// Deploy path: /api/airtable.js  →  reachable at  /api/airtable
//
// This is the ONLY place the real Airtable token should ever exist.
//
// Required environment variables (Vercel dashboard, never in code):
//   AIRTABLE_KEY          your Airtable Personal Access Token
//   AIRTABLE_BASE         your Airtable base ID
//   SESSION_SECRET        long random string — signs BOTH admin and
//                         agent session tokens (see api/admin-login.js
//                         and api/agent-login.js). If you already set
//                         ADMIN_SESSION_SECRET from an earlier setup,
//                         rename it to SESSION_SECRET — same value.
//   ALLOWED_ORIGIN        (optional) restrict which sites may call this
//                         proxy cross-origin. Your own pages call it
//                         same-origin (relative /api/... URLs) so this
//                         is not required for your own site to work —
//                         it only matters for blocking OTHER sites from
//                         calling your API directly.
//
// Two request shapes:
//   /api/airtable?path=<table>?<query>            — normal Data API calls
//   /api/airtable?path=<recId>/<field>/uploadAttachment&target=content&table=<table>
//                                                   — attachment uploads,
//     routed to content.airtable.com instead of api.airtable.com. ?table=
//     is required here since the content-API path has no table name in it —
//     it's used to apply that table's normal POST permission.
// ════════════════════════════════════════════════════════════════

const crypto = require('crypto');

// ── Auth tiers ──────────────────────────────────────────────────
// public : anyone, no session — same trust level a website visitor has
// agent  : a logged-in agent (api/agent-login.js) — scoped to their own
//          Agents record and a whitelist of self-service fields
// admin  : a logged-in admin (api/admin-login.js) — full access
function verifySignedToken(token, expectedType) {
  if (!token || !process.env.SESSION_SECRET) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expected = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(payloadB64).digest('hex');
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64').toString());
    if (payload.type !== expectedType) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

function resolveCaller(req) {
  const admin = verifySignedToken(req.headers['x-admin-token'], 'admin');
  if (admin) return { tier: 'admin' };
  const agent = verifySignedToken(req.headers['x-agent-token'], 'agent');
  if (agent) return { tier: 'agent', recordId: agent.recordId, code: agent.code };
  return { tier: 'public' };
}

// ── Table access rules ──────────────────────────────────────────
// requireFilterForPublic: reject public-tier GETs that don't include a
// filterByFormula — stops the laziest "dump the whole table" scraping.
// It's a speed bump, not a guarantee (a crafted always-true formula
// still gets through) — real per-row protection needs the field
// controls below (Agents) or, longer-term, a proper auth+RLS backend.
const TABLE_RULES = {
  'Agents':             { public: ['GET'], agent: ['GET','PATCH'], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: true },
  // GET added for the NGO additional-details form's reference lookup (customer
  // enters their reference, we look up their Applications record to confirm
  // it's them). Combined with PUBLIC_GET_FIELDS below, a public GET only ever
  // gets back Name/Email/Category — never the full record — regardless of
  // what fields the caller asks for.
  'Applications':       { public: ['GET','POST'], agent: ['GET'],  admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: true },
  'Confirmed Payments': { public: ['POST'], agent: ['GET'],        admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: true },
  'Withdrawals':        { public: [],       agent: ['GET','POST'], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: true },
  'Categories':         { public: ['GET'],  agent: ['GET'],        admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: false },
  'Services':           { public: ['GET'],  agent: ['GET'],        admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: false },
  'Addon Packages':     { public: ['GET'],  agent: ['GET'],        admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: false },
  // NGO additional-details form: public can create their submission (POST) and
  // check whether one already exists for their reference / view it back (GET) —
  // both gated by requireFilterForPublic, so you need the exact reference to
  // read anything.
  'NGO Additional Details': { public: ['GET','POST'], agent: ['GET'], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: true },
  // data-capture.html's shared table across services (added alongside, not
  // replacing, "NGO Additional Details" above) — same access shape: public
  // can create their submission (POST) and check/view back their own by
  // reference (GET), gated by requireFilterForPublic.
  'Application Additional Details': { public: ['GET','POST'], agent: ['GET'], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: true },
  // Contains requester PII submitted via data-request.html (writes go through
  // api/data-request.js directly with the real key) — admin-only to read/manage.
  'Data Subject Requests': { public: [], agent: [], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: false },
  // Blog: admin.html's editor is the ONLY thing that talks to this table
  // through this proxy — no public or agent access at all, since public
  // reading of published posts happens through the dedicated SSR functions
  // (api/blog-post.js, api/blog-index.js) which query Airtable directly
  // server-side, not through this proxy. Keeping it out of the proxy's
  // public surface entirely also means Draft posts can never leak via a
  // clever filterByFormula the way a public-readable table could.
  'Blog Posts': { public: [], agent: [], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: false },
  // Share Certificates: customer submission and payment go through
  // api/share-certificates.js directly (own AIRTABLE_KEY access, same
  // pattern as checkout.js) — this proxy only needs to expose these tables
  // to admin.html's staff verification/fulfillment workflow.
  // Landing-page "Chat with an agent" leads (index.html). Public can ONLY create
  // a row (POST) — no public reads at all, so visitors' names/phones can never be
  // listed back. Staff read/manage them as admin.
  'Inquiries': { public: ['POST'], agent: [], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: false },
  'Share Certificate Orders': { public: [], agent: [], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: false },
  'Share Certificates': { public: [], agent: [], admin: ['GET','POST','PATCH','DELETE'], requireFilterForPublic: false },
};

// Fields returned to an UNAUTHENTICATED (public-tier) GET request, per table —
// enforced here server-side regardless of what the caller's fields[] param
// (if any) asks for. Applications records hold a lot more than Name/Email
// (phone, addresses, business details, etc.); since a public GET only needs
// a filterByFormula match on a reference number to succeed, this keeps a
// reference-number lookup from being able to pull the whole applicant record.
const PUBLIC_GET_FIELDS = {
  'Applications': ['Name', 'Email', 'Category', 'Services', 'Critical Data'],
};

// Fields on Agents an agent may update on THEIR OWN record via this
// proxy. Anything money/status/identity related (fees, bonuses, rate,
// status, code, email, password) is deliberately excluded — those only
// change via admin action or the dedicated auth endpoints.
const AGENT_SELF_SERVICE_FIELDS = new Set([
  'Name', 'Phone', 'Legal Name', 'ID Type', 'ID Number', 'ID Document URL', 'ID Document Filename',
  'Profile Photo URL', 'Store Photo URL', 'Store Address', 'Store State', 'Store LGA',
  'Bank Name', 'Account Number', 'Account Name', 'Verification Status',
]);
// 'Verification Status' is writable by the agent but only to these values —
// setting it to 'Verified'/'Approved'/etc is an admin-only action.
const AGENT_ALLOWED_VERIFICATION_VALUES = new Set(['Pending Review', 'Not Submitted']);

// Never sent back to the browser through this proxy, for anyone, ever.
const ALWAYS_STRIP_AGENT_FIELDS = ['Password Hash', 'Password Salt'];
// Sent back only to the record's own agent (agent-tier, matching record)
// or an admin — everyone else gets these fields redacted.
const OWNER_ONLY_AGENT_FIELDS = ['ID Number', 'ID Document URL', 'ID Document Filename', 'Bank Name', 'Account Number', 'Account Name'];

function sanitizeAgentRecord(rec, tier, ownRecordId) {
  const fields = { ...rec.fields };
  ALWAYS_STRIP_AGENT_FIELDS.forEach(f => delete fields[f]);
  const isOwner = tier === 'agent' && rec.id === ownRecordId;
  if (tier !== 'admin' && !isOwner) {
    OWNER_ONLY_AGENT_FIELDS.forEach(f => delete fields[f]);
  }
  return { ...rec, fields };
}

function sanitizeResponseBody(body, tableName, tier, ownRecordId) {
  if (tableName !== 'Agents') return body;
  if (Array.isArray(body?.records)) {
    return { ...body, records: body.records.map(r => sanitizeAgentRecord(r, tier, ownRecordId)) };
  }
  if (body?.fields) {
    return sanitizeAgentRecord(body, tier, ownRecordId);
  }
  return body;
}

// ── Very lightweight in-memory rate limiting ─────────────────────
// Best-effort only: this resets whenever a serverless instance cold-
// starts and isn't shared across instances/regions. It stops naive
// scripted abuse hitting one warm instance repeatedly; it is NOT a
// substitute for a real distributed limiter (e.g. Upstash Redis) if
// this proxy ever sees meaningful traffic.
const hits = new Map();
function tooManyRequests(key, limit, windowMs) {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now - entry.start > windowMs) {
    hits.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count++;
  return entry.count > limit;
}
function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

module.exports = async (req, res) => {
  if (process.env.ALLOWED_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Token, X-Agent-Token');
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (!process.env.AIRTABLE_KEY || !process.env.AIRTABLE_BASE) {
    return res.status(500).json({ error: 'Server is not configured — AIRTABLE_KEY / AIRTABLE_BASE missing' });
  }

  // Generic best-effort rate limit: 120 requests/min per IP against this proxy
  if (tooManyRequests('proxy:' + clientIp(req), 120, 60 * 1000)) {
    return res.status(429).json({ error: 'Too many requests — please slow down' });
  }

  const path = req.query.path;
  if (!path) return res.status(400).json({ error: 'Missing "path" query parameter' });

  const rawTableSegment = Array.isArray(path) ? path[0] : path;

  // ── CONTENT API (attachment uploads) ────────────────────────────
  // Airtable's attachment-upload endpoint lives on a different host and
  // its path shape is "{recordId}/{fieldName}/uploadAttachment" — there's
  // no table name in it — so the caller passes ?table=... and we apply
  // that table's normal POST permission to decide whether this is allowed.
  if (req.query.target === 'content') {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Content uploads must be POST' });
    }
    const tableHint = req.query.table;
    if (!tableHint) {
      return res.status(400).json({ error: 'Missing "table" query parameter for a content upload' });
    }
    const uploadRules = TABLE_RULES[tableHint];
    if (!uploadRules) {
      return res.status(403).json({ error: `Table "${tableHint}" is not accessible through this proxy` });
    }
    const uploadCaller = resolveCaller(req);
    const uploadAllowed = uploadRules[uploadCaller.tier] || [];
    if (!uploadAllowed.includes('POST')) {
      return res.status(403).json({
        error: uploadCaller.tier === 'public'
          ? `Uploading attachments for "${tableHint}" requires a logged-in session`
          : `Uploading attachments for "${tableHint}" is not permitted for your session`,
      });
    }

    // Separate, tighter limit — file uploads are heavier than a normal read/write.
    if (tooManyRequests('upload:' + clientIp(req), 60, 60 * 1000)) {
      return res.status(429).json({ error: 'Too many upload requests — please slow down' });
    }

    try {
      const uploadUrl = `https://content.airtable.com/v0/${process.env.AIRTABLE_BASE}/${rawTableSegment}`;
      const airtableRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.AIRTABLE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(req.body || {}),
      });
      const contentType = airtableRes.headers.get('content-type') || '';
      const body = contentType.includes('application/json') ? await airtableRes.json() : await airtableRes.text();
      return res.status(airtableRes.status).json(typeof body === 'string' ? { raw: body } : body);
    } catch (e) {
      return res.status(502).json({ error: 'Upstream Airtable content request failed: ' + e.message });
    }
  }

  const [pathNoQuery, queryString] = rawTableSegment.split('?');
  const pathParts = pathNoQuery.split('/');
  let tableName;
  try {
    tableName = decodeURIComponent(pathParts[0]);
  } catch (e) {
    return res.status(400).json({ error: 'Malformed path' });
  }
  const targetRecordId = pathParts[1]; // present for Agents/recXXXX style paths

  const rules = TABLE_RULES[tableName];
  if (!rules) {
    return res.status(403).json({ error: `Table "${tableName}" is not accessible through this proxy` });
  }

  const caller = resolveCaller(req);
  const allowedMethods = rules[caller.tier] || [];
  if (!allowedMethods.includes(req.method)) {
    return res.status(403).json({
      error: caller.tier === 'public'
        ? `${req.method} on "${tableName}" requires a logged-in session`
        : `${req.method} on "${tableName}" is not permitted for your session`,
    });
  }

  // Require an explicit filter for unauthenticated list reads
  if (caller.tier === 'public' && rules.requireFilterForPublic && req.method === 'GET' && !targetRecordId) {
    const params = new URLSearchParams(queryString || '');
    if (!params.get('filterByFormula')) {
      return res.status(400).json({ error: `Public reads of "${tableName}" require a filterByFormula` });
    }
  }

  // Agent-tier: PATCH only on their own record, only whitelisted fields
  if (tableName === 'Agents' && req.method === 'PATCH' && caller.tier === 'agent') {
    if (targetRecordId !== caller.recordId) {
      return res.status(403).json({ error: 'You can only update your own agent record' });
    }
    const requestedFields = Object.keys(req.body?.fields || {});
    const disallowed = requestedFields.filter(f => !AGENT_SELF_SERVICE_FIELDS.has(f));
    if (disallowed.length) {
      return res.status(403).json({ error: `Not allowed to change: ${disallowed.join(', ')}` });
    }
    if ('Verification Status' in (req.body?.fields || {})) {
      const val = req.body.fields['Verification Status'];
      if (!AGENT_ALLOWED_VERIFICATION_VALUES.has(val)) {
        return res.status(403).json({ error: 'Not allowed to set Verification Status to that value' });
      }
    }
  }

  // Agent-tier: can only file a withdrawal request under their own agent code
  if (tableName === 'Withdrawals' && req.method === 'POST' && caller.tier === 'agent') {
    const submittedCode = req.body?.fields?.['Agent Code'];
    if (submittedCode !== caller.code) {
      return res.status(403).json({ error: 'Agent Code must match your own logged-in account' });
    }
  }

  try {
    // Enforce the public-tier field whitelist (if configured for this table) —
    // overrides whatever fields[] the caller asked for, so the browser can't
    // just request more fields than it's meant to see.
    let outgoingSegment = rawTableSegment;
    if (caller.tier === 'public' && req.method === 'GET' && PUBLIC_GET_FIELDS[tableName]) {
      const params = new URLSearchParams(queryString || '');
      params.delete('fields[]');
      PUBLIC_GET_FIELDS[tableName].forEach(f => params.append('fields[]', f));
      outgoingSegment = `${pathNoQuery}?${params.toString()}`;
    }

    const url = `https://api.airtable.com/v0/${process.env.AIRTABLE_BASE}/${outgoingSegment}`;
    const airtableRes = await fetch(url, {
      method: req.method,
      headers: {
        'Authorization': `Bearer ${process.env.AIRTABLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: (req.method === 'GET' || req.method === 'DELETE') ? undefined : JSON.stringify(req.body || {}),
    });

    const contentType = airtableRes.headers.get('content-type') || '';
    let body = contentType.includes('application/json') ? await airtableRes.json() : await airtableRes.text();
    if (typeof body !== 'string') {
      body = sanitizeResponseBody(body, tableName, caller.tier, caller.recordId);
    }
    return res.status(airtableRes.status).json(typeof body === 'string' ? { raw: body } : body);
  } catch (e) {
    return res.status(502).json({ error: 'Upstream Airtable request failed: ' + e.message });
  }
};

// ── Migration note ──────────────────────────────────────────────
// Moving to Supabase later replaces this whole file's Airtable-fetch
// block, and the field/ownership rules above become native Row Level
// Security policies enforced by the database instead of hand-written
// checks here. Every page still only talks to /api/airtable, so no
// front-end changes are needed for that migration.
