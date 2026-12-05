import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { answerFromEvidence } from './adaption.js';
import { claimWhatsAppLink, getWhatsApp, getWhatsAppByPhoneId, getWhatsAppLink, getWhatsAppLinkBySender, markWhatsAppMessage, setWhatsApp, unlinkWhatsAppSender, updateWhatsAppLink } from './auth.js';
import { readMemory, retrieve } from './memory.js';

const apiVersion = () => /^v\d+\.\d+$/.test(process.env.WHATSAPP_GRAPH_VERSION || '') ? process.env.WHATSAPP_GRAPH_VERSION : 'v27.0';
const questionWindows = new Map();
const appSecret = () => process.env.WHATSAPP_APP_SECRET || '';
const tokenSecret = () => process.env.WHATSAPP_TOKEN_SECRET || '';
const key = () => createHash('sha256').update(tokenSecret()).digest();
const digest = value => createHmac('sha256', key()).update(value).digest('hex');
const errorWithStatus = (message, status = 400) => Object.assign(new Error(message), { status });

export function whatsappConfigured() {
  return Boolean(appSecret() && process.env.WHATSAPP_VERIFY_TOKEN && tokenSecret().length >= 32);
}
function requireConfigured() {
  if (!whatsappConfigured()) throw errorWithStatus('Set WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN, and a 32-character WHATSAPP_TOKEN_SECRET on the server.', 503);
}
function safeEqual(left, right) {
  const a = Buffer.from(String(left)); const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}
function seal(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}
function unseal(value) {
  const [iv, tag, ciphertext] = String(value).split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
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

export async function whatsappStatus(organizationId, userId) {
  const [connection, link] = await Promise.all([getWhatsApp(organizationId), getWhatsAppLink(organizationId, userId)]);
  return {
    configured: whatsappConfigured(),
    connected: Boolean(connection),
    phoneNumberId: connection?.phoneNumberId || null,
    displayPhoneNumber: connection?.displayPhoneNumber || null,
    verifiedName: connection?.verifiedName || null,
    linked: Boolean(connection && link?.senderHash),
    connectedAt: connection?.connectedAt || null
  };
}

export async function connectWhatsApp(organizationId, userId, input) {
  requireConfigured();
  const phoneNumberId = String(input.phoneNumberId || '').trim();
  const accessToken = String(input.accessToken || '').trim();
  if (!/^\d{5,30}$/.test(phoneNumberId) || accessToken.length < 20 || accessToken.length > 2000) throw errorWithStatus('Enter a valid Meta Phone Number ID and access token.');
  const metadata = await graphRequest(`${graphUrl(phoneNumberId)}?fields=id,display_phone_number,verified_name`, accessToken);
  if (String(metadata.id) !== phoneNumberId) throw errorWithStatus('Meta returned a different Phone Number ID.', 502);
  await setWhatsApp(organizationId, userId, {
    phoneNumberId,
    displayPhoneNumber: String(metadata.display_phone_number || '').slice(0, 40),
    verifiedName: String(metadata.verified_name || '').slice(0, 100),
    encryptedToken: seal(accessToken),
    connectedAt: new Date().toISOString()
  });
  return whatsappStatus(organizationId, userId);
}

export async function disconnectWhatsApp(organizationId, userId) {
  await setWhatsApp(organizationId, userId, null);
  return { ok: true };
}

export async function createWhatsAppLinkCode(organizationId, userId) {
  requireConfigured();
  const raw = randomBytes(5).toString('hex').toUpperCase();
  const code = `${raw.slice(0, 5)}-${raw.slice(5)}`;
  await updateWhatsAppLink(organizationId, userId, digest(code), Date.now() + 10 * 60 * 1000);
  return { code, expiresInSeconds: 600 };
}

export function verifyWhatsAppSignature(body, signature) {
  if (!appSecret() || !/^sha256=[0-9a-f]{64}$/.test(signature || '')) return false;
  const expected = `sha256=${createHmac('sha256', appSecret()).update(body).digest('hex')}`;
  return safeEqual(expected, signature);
}

async function sendText(connection, recipient, text) {
  await graphRequest(graphUrl(connection.phoneNumberId, '/messages'), unseal(connection.encryptedToken), 'POST', {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: 'text', text: { preview_url: false, body: text.slice(0, 3900) }
  });
}

const recent = (sources, count = 3) => [...sources].sort((a, b) => b.date.localeCompare(a.date)).slice(0, count);
async function replyToMessage(phoneNumberId, message) {
  if (message.type !== 'text' || !/^\d{6,20}$/.test(message.from || '') || typeof message.text?.body !== 'string') return;
  const connection = await getWhatsAppByPhoneId(phoneNumberId);
  if (!connection) return;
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
