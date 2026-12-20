// ════════════════════════════════════════════════════════════════
// COMPLIANCENG — WHATSAPP AUTOMATION (Vercel serverless function)
// Deploy path: /api/whatsapp.js
//
// Handles WhatsApp's Cloud API webhook (GET for the verification
// handshake, POST for incoming messages). Basic automation only:
// greeting → FAQ menu → matched answer, or hand off to a human for
// anything it doesn't recognize. No AI, no free-form understanding —
// that's a deliberate scope choice for v1, not a limitation to work
// around.
//
// Also exports sendPurchaseThankYou() for other endpoints (checkout.js,
// share-certificates.js) to call right after a successful payment —
// this is a SEPARATE thing from the webhook logic above, since a
// business-initiated message outside an active 24-hour conversation
// window requires a pre-approved Meta message template, not a free-form
// message like the FAQ replies use.
//
// Required environment variables:
//   AIRTABLE_KEY, AIRTABLE_BASE          same as the rest of the project
//   WHATSAPP_TOKEN                        permanent access token from Meta
//   WHATSAPP_PHONE_NUMBER_ID               from Meta's WhatsApp setup
//   WHATSAPP_VERIFY_TOKEN                  a secret YOU choose, entered into
//                                          Meta's webhook config to prove
//                                          requests are really from Meta
// ════════════════════════════════════════════════════════════════

const GRAPH_URL = 'https://graph.facebook.com/v20.0';
const MESSAGES_TABLE = 'WhatsApp Messages';

// ── Airtable logging (best-effort — never blocks a reply on a log failure) ──

async function logMessage(fields) {
  try {
    await fetch(`https://api.airtable.com/v0/${process.env.AIRTABLE_BASE}/${encodeURIComponent(MESSAGES_TABLE)}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${process.env.AIRTABLE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    });
  } catch (e) {
    console.warn('WhatsApp message log failed:', e.message);
  }
}

// ── Sending messages via the Cloud API ──────────────────────────────

async function sendText(to, body) {
  return fetch(`${GRAPH_URL}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body } }),
  });
}

async function sendFaqMenu(to) {
  return fetch(`${GRAPH_URL}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to, type: 'interactive',
      interactive: {
        type: 'list',
        header: { type: 'text', text: 'ComplianceNG' },
        body: { text: "Hi! 👋 I'm the ComplianceNG assistant. What can I help with?" },
        footer: { text: 'Pick an option or just type your question' },
        action: {
          button: 'View Options',
          sections: [{
            title: 'Common Questions',
            rows: [
              { id: 'faq_services', title: 'Our Services', description: 'What we help with' },
              { id: 'faq_pricing', title: 'Pricing', description: 'How much things cost' },
              { id: 'faq_timing', title: 'How Long It Takes', description: 'Typical turnaround times' },
              { id: 'faq_payment', title: 'How to Pay', description: 'Full payment or installments' },
              { id: 'faq_track', title: 'Track My Application', description: 'Check your application status' },
              { id: 'faq_human', title: 'Talk to a Human', description: 'Connect with our team' },
            ],
          }],
        },
      },
    }),
  });
}

// ── FAQ content — edit freely, this is just a starting set ──────────

const FAQ_ANSWERS = {
  faq_services: "We handle business registration (CAC), NGO/Incorporated Trustees registration, tax & TIN, immigration & travel documents, vehicle particulars, and personal document compliance. Anything specific I can help with?",
  faq_pricing: "Pricing depends on the specific service — you can see live pricing and get started at compliance.ng, or tell me which service you're interested in and I'll point you in the right direction.",
  faq_timing: "Turnaround varies by service — some things (like TIN registration) are usually quick, others (like NGO/Incorporated Trustees registration) take longer due to CAC's own publication requirements. Let me know which service and I'll give you a better estimate.",
  faq_payment: "You can pay securely with Paystack — either in full, or in installments if that works better for you. Payment happens right on our site when you start your application.",
  faq_track: "You can track your application anytime at compliance.ng/track-application.html — just enter your reference number and the phone/email you used at checkout.",
};

const GREETING_KEYWORDS = ['hi', 'hello', 'hey', 'good morning', 'good afternoon', 'good evening', 'start', 'menu'];
const HANDOFF_MESSAGE = "Got it — let me connect you with our team, they'll follow up with you here shortly. In the meantime, you can also reach us on WhatsApp directly or check compliance.ng.";

function isGreeting(text) {
  const t = text.trim().toLowerCase();
  return GREETING_KEYWORDS.some(k => t === k || t.startsWith(k));
}

// ── Incoming message handling ────────────────────────────────────────

async function handleIncomingMessage(message, contactName) {
  const from = message.from;

  if (message.type === 'interactive' && message.interactive?.type === 'list_reply') {
    const id = message.interactive.list_reply.id;
    await logMessage({ 'From': from, 'Contact Name': contactName || '', 'Direction': 'Inbound', 'Type': 'Menu Selection', 'Content': message.interactive.list_reply.title, 'Timestamp': new Date().toISOString() });

    if (id === 'faq_human') {
      await sendText(from, HANDOFF_MESSAGE);
      await logMessage({ 'From': from, 'Contact Name': contactName || '', 'Direction': 'Outbound', 'Type': 'Handoff', 'Content': HANDOFF_MESSAGE, 'Timestamp': new Date().toISOString(), 'Needs Human': true });
      return;
    }
    const answer = FAQ_ANSWERS[id];
    if (answer) {
      await sendText(from, answer);
      await logMessage({ 'From': from, 'Contact Name': contactName || '', 'Direction': 'Outbound', 'Type': 'FAQ Answer', 'Content': answer, 'Timestamp': new Date().toISOString() });
    }
    return;
  }

  if (message.type === 'text') {
    const body = message.text?.body || '';
    await logMessage({ 'From': from, 'Contact Name': contactName || '', 'Direction': 'Inbound', 'Type': 'Text', 'Content': body, 'Timestamp': new Date().toISOString() });

    if (isGreeting(body)) {
      await sendFaqMenu(from);
      await logMessage({ 'From': from, 'Contact Name': contactName || '', 'Direction': 'Outbound', 'Type': 'FAQ Menu', 'Content': '[FAQ menu sent]', 'Timestamp': new Date().toISOString() });
      return;
    }

    // No keyword/AI matching on free-form text beyond greetings — anything
    // else is a deliberate hand-off, not a guess at what they meant.
    await sendText(from, HANDOFF_MESSAGE);
    await logMessage({ 'From': from, 'Contact Name': contactName || '', 'Direction': 'Outbound', 'Type': 'Handoff', 'Content': HANDOFF_MESSAGE, 'Timestamp': new Date().toISOString(), 'Needs Human': true });
    return;
  }

  // Any other message type (image, audio, location, etc.) — always hand off,
  // never guess at unstructured content.
  await sendText(from, HANDOFF_MESSAGE);
  await logMessage({ 'From': from, 'Contact Name': contactName || '', 'Direction': 'Outbound', 'Type': 'Handoff', 'Content': HANDOFF_MESSAGE, 'Timestamp': new Date().toISOString(), 'Needs Human': true });
}

// ── Purchase thank-you (called by OTHER endpoints, not the webhook) ──
// Requires a Meta-approved message template, since this fires outside any
// active customer-initiated conversation window. Template name/params
// below assume a template called "purchase_confirmation" with two body
// variables ({{1}} = customer name, {{2}} = reference) — adjust to match
// whatever you actually get approved.
async function sendPurchaseThankYou(phone, { customerName, reference }) {
  if (!process.env.WHATSAPP_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) {
    console.warn('WhatsApp not configured — skipping purchase thank-you message');
    return { skipped: true };
  }
  try {
    const r = await fetch(`${GRAPH_URL}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: phone, type: 'template',
        template: {
          name: 'purchase_confirmation', language: { code: 'en' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: customerName || 'there' }, { type: 'text', text: reference }] }],
        },
      }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) console.warn('Purchase thank-you send failed:', JSON.stringify(body));
    return { ok: r.ok, body };
  } catch (e) {
    console.warn('Purchase thank-you send error:', e.message);
    return { ok: false, error: e.message };
  }
}

// ── ENTRY POINT ───────────────────────────────────────────────────────

const handler = async (req, res) => {
  // Meta's webhook verification handshake
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('Verification failed');
  }

  if (req.method !== 'POST') return res.status(405).send('Method not allowed');
  if (!process.env.WHATSAPP_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) {
    return res.status(500).json({ error: 'Server is not configured' });
  }

  // Always acknowledge quickly — Meta retries aggressively if it doesn't
  // get a fast 200, which can cause duplicate processing.
  res.status(200).json({ received: true });

  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const messages = value?.messages;
    if (!messages || !messages.length) return; // status updates (delivered/read) etc. — nothing to do

    const contactName = value?.contacts?.[0]?.profile?.name;
    for (const message of messages) {
      await handleIncomingMessage(message, contactName);
    }
  } catch (e) {
    console.error('WhatsApp webhook processing error:', e.message);
  }
};

handler.sendPurchaseThankYou = sendPurchaseThankYou;
module.exports = handler;
