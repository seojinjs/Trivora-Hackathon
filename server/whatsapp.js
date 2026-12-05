import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { answerFromEvidence } from './adaption.js';
import { claimWhatsAppLink, clearLegacyWhatsAppToken, getWhatsApp, getWhatsAppByPhoneId, getWhatsAppLink, getWhatsAppLinkBySender, markWhatsAppMessage, setWhatsApp, unlinkWhatsAppSender, updateWhatsAppLink, whatsappOrganizationEligible } from './auth.js';
import { readMemory, retrieve } from './memory.js';

const apiVersion = () => /^v\d+\.\d+$/.test(process.env.WHATSAPP_GRAPH_VERSION || '') ? process.env.WHATSAPP_GRAPH_VERSION : 'v27.0';
const questionWindows = new Map();
const appSecret = () => process.env.WHATSAPP_APP_SECRET || '';
const tokenSecret = () => process.env.WHATSAPP_TOKEN_SECRET || '';
const phoneNumberId = () => process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const accessToken = () => process.env.WHATSAPP_ACCESS_TOKEN || '';
const key = () => createHash('sha256').update(tokenSecret()).digest();
const digest = value => createHmac('sha256', key()).update(value).digest('hex');
const errorWithStatus = (message, status = 400) => Object.assign(new Error(message), { status });

export function whatsappConfigured() {
  return Boolean(appSecret() && process.env.WHATSAPP_VERIFY_TOKEN && tokenSecret().length >= 32 && /^\d{5,30}$/.test(phoneNumberId()) && accessToken().length >= 20);
}
function requireConfigured() {
  if (!whatsappConfigured()) throw errorWithStatus('Set the WhatsApp server environment variables before connecting.', 503);
}
function safeEqual(left, right) {
  const a = Buffer.from(String(left)); const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}
function graphUrl(phoneNumberId, suffix = '') {
  return `https://graph.facebook.com/${apiVersion()}/${phoneNumberId}${suffix}`;
}
async function graphRequest(url, token, method = 'GET', body) {
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(12000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw errorWithStatus(`WhatsApp API: ${String(data.error?.message || response.status).slice(0, 180)}`, response.status === 401 || response.status === 403 ? 403 : 502);
  return data;
}

async function ensureWhatsAppConnection(organizationId) {
  if (!whatsappConfigured() || !await whatsappOrganizationEligible(organizationId)) return null;
  const existing = await getWhatsApp(organizationId);
  if (existing?.phoneNumberId === phoneNumberId()) {
    if (existing.encryptedToken) await clearLegacyWhatsAppToken(organizationId);
    return existing;
  }
  const id = phoneNumberId();
  const metadata = await graphRequest(`${graphUrl(id)}?fields=id,display_phone_number,verified_name`, accessToken());
  if (String(metadata.id) !== id) throw errorWithStatus('Meta returned a different Phone Number ID.', 502);
  await setWhatsApp(organizationId, null, {
    phoneNumberId: id,
    displayPhoneNumber: String(metadata.display_phone_number || '').slice(0, 40),
    verifiedName: String(metadata.verified_name || '').slice(0, 100),
    connectedAt: new Date().toISOString()
  });
  return getWhatsApp(organizationId);
}

export async function whatsappStatus(organizationId, userId) {
  const connection = await ensureWhatsAppConnection(organizationId);
  const link = await getWhatsAppLink(organizationId, userId);
  const active = Boolean(connection);
  const digits = String(connection?.displayPhoneNumber || '').replace(/\D/g, '');
  return {
    configured: whatsappConfigured() && await whatsappOrganizationEligible(organizationId),
    connected: active,
    displayPhoneNumber: active ? connection.displayPhoneNumber : null,
    verifiedName: active ? connection.verifiedName : null,
    chatReady: /^\d{8,15}$/.test(digits),
    linked: Boolean(active && link?.senderHash),
    connectedAt: active ? connection.connectedAt : null
  };
}

export async function createWhatsAppLinkCode(organizationId, userId) {
  requireConfigured();
  const connection = await ensureWhatsAppConnection(organizationId);
  if (!connection) throw errorWithStatus('WhatsApp is not configured for this workspace.');
  const digits = String(connection.displayPhoneNumber || '').replace(/\D/g, '');
  if (!/^\d{8,15}$/.test(digits)) throw errorWithStatus('Meta did not provide a usable Business phone number.');
  const raw = randomBytes(5).toString('hex').toUpperCase();
  const code = `${raw.slice(0, 5)}-${raw.slice(5)}`;
  await updateWhatsAppLink(organizationId, userId, digest(code), Date.now() + 10 * 60 * 1000);
  return { code, url: `https://wa.me/${digits}?text=${encodeURIComponent(`LINK ${code}`)}`, expiresInSeconds: 600 };
}

export function verifyWhatsAppSignature(body, signature) {
  if (!appSecret() || !/^sha256=[0-9a-f]{64}$/.test(signature || '')) return false;
  const expected = `sha256=${createHmac('sha256', appSecret()).update(body).digest('hex')}`;
  return safeEqual(expected, signature);
}

async function sendText(connection, recipient, text) {
  if (connection.phoneNumberId !== phoneNumberId()) throw errorWithStatus('WhatsApp Phone Number ID changed on the server. Reconnect this workspace.', 503);
  await graphRequest(graphUrl(connection.phoneNumberId, '/messages'), accessToken(), 'POST', {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: 'text', text: { preview_url: false, body: text.slice(0, 3900) }
  });
}

const recent = (sources, count = 3) => [...sources].sort((a, b) => b.date.localeCompare(a.date)).slice(0, count);
async function replyToMessage(phoneNumberId, message) {
  if (message.type !== 'text' || !/^\d{6,20}$/.test(message.from || '') || typeof message.text?.body !== 'string') return;
  const connection = await getWhatsAppByPhoneId(phoneNumberId);
  if (!connection || !await whatsappOrganizationEligible(connection.organizationId)) return;
  const sender = message.from;
  const senderHash = digest(`${phoneNumberId}:${sender}`);
  const body = message.text.body.trim().slice(0, 500);
  const code = /^LINK\s+([A-F0-9]{5}-?[A-F0-9]{5})$/i.exec(body)?.[1]?.replace('-', '').toUpperCase();
  if (code) {
    const formatted = `${code.slice(0, 5)}-${code.slice(5)}`;
    if (await claimWhatsAppLink(phoneNumberId, digest(formatted), senderHash)) await sendText(connection, sender, 'Your WhatsApp chat is linked to your KNOT staff account. Ask about your team documents, or send HELP.');
    return;
  }
  if (!await getWhatsAppLinkBySender(connection.organizationId, senderHash)) return;
  if (/^UNLINK$/i.test(body)) {
    await unlinkWhatsAppSender(phoneNumberId, senderHash);
    await sendText(connection, sender, 'Your WhatsApp chat is unlinked from KNOT.');
    return;
  }
  if (/^HELP$/i.test(body)) {
    await sendText(connection, sender, 'KNOT commands: ask a question about your team documents, RECENT for recent documents, DECISIONS for recorded decisions, or UNLINK to remove access.');
    return;
  }
  const memory = await readMemory();
  const sources = memory.sources.filter(item => item.organizationId === connection.organizationId);
  if (/^RECENT$/i.test(body)) {
    const items = recent(sources);
    await sendText(connection, sender, items.length ? `Recent documents:\n${items.map((item, index) => `${index + 1}. ${item.title}`).join('\n')}` : 'No documents have been added yet.');
    return;
  }
  if (/^DECISIONS$/i.test(body)) {
    const ids = new Set(sources.map(item => item.id));
    const items = recent(memory.decisions.filter(item => ids.has(item.sourceId)));
    await sendText(connection, sender, items.length ? `Recorded decisions:\n${items.map((item, index) => `${index + 1}. ${item.title}`).join('\n')}` : 'No decisions have been recorded yet.');
    return;
  }
  if (body.length < 4) return;
  const windowKey = `${phoneNumberId}:${senderHash}`;
  const window = questionWindows.get(windowKey);
  const now = Date.now();
  if (window && window.until > now && window.count >= 6) { await sendText(connection, sender, 'Please wait a minute before asking another question.'); return; }
  questionWindows.set(windowKey, window?.until > now ? { until: window.until, count: window.count + 1 } : { until: now + 60000, count: 1 });
  const hits = retrieve(body, sources.filter(item => item.status === 'ready'), { limit: 5 });
  if (!hits.length) { await sendText(connection, sender, 'I could not find that in your team documents. Try a more specific question.'); return; }
  try {
    const answer = await answerFromEvidence(body, hits);
    const sourcesText = answer.citations.length ? `\n\nSources: ${answer.citations.map(item => `[${item.marker}] ${item.sourceTitle}`).join('; ')}` : '';
    await sendText(connection, sender, `${answer.text}${sourcesText}`);
  } catch (error) {
    console.error(`WhatsApp answer failed for ${phoneNumberId}: ${error.message}`);
    await sendText(connection, sender, 'I could not answer right now. Please try again shortly.');
  }
}

export async function processWhatsAppWebhook(payload) {
  if (payload?.object !== 'whatsapp_business_account') return;
  for (const entry of payload.entry || []) for (const change of entry.changes || []) {
    if (change.field !== 'messages') continue;
    const phoneNumberId = String(change.value?.metadata?.phone_number_id || '');
    if (!/^\d{5,30}$/.test(phoneNumberId)) continue;
    for (const message of change.value?.messages || []) {
      if (!/^wamid\.[A-Za-z0-9_+=/.-]{10,250}$/.test(message.id || '')) continue;
      if (!await markWhatsAppMessage(digest(message.id))) continue;
      await replyToMessage(phoneNumberId, message);
    }
  }
}

export async function handleWhatsAppWebhook(request, response, url) {
  if (request.method === 'GET') {
    const valid = whatsappConfigured() && url.searchParams.get('hub.mode') === 'subscribe' && safeEqual(url.searchParams.get('hub.verify_token') || '', process.env.WHATSAPP_VERIFY_TOKEN);
    response.writeHead(valid ? 200 : 403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(valid ? String(url.searchParams.get('hub.challenge') || '') : 'Forbidden');
    return;
  }
  if (request.method !== 'POST') { response.writeHead(405); response.end(); return; }
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256000) throw errorWithStatus('Webhook payload is too large.', 413);
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  if (!verifyWhatsAppSignature(raw, request.headers['x-hub-signature-256'])) throw errorWithStatus('Invalid WhatsApp webhook signature.', 403);
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { throw errorWithStatus('Invalid WhatsApp webhook JSON.'); }
  response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('EVENT_RECEIVED');
  processWhatsAppWebhook(payload).catch(error => console.error(`WhatsApp webhook processing: ${error.message}`));
}
