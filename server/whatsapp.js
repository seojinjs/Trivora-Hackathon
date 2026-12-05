import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { answerFromEvidence, answerGeneralQuestion } from './adaption.js';
import { claimWhatsAppLink, clearLegacyWhatsAppToken, getStaffMember, getWhatsApp, getWhatsAppByPhoneId, getWhatsAppLink, getWhatsAppLinkBySender, markWhatsAppMessage, setWhatsApp, unlinkWhatsAppSender, updateWhatsAppLink, whatsappOrganizationEligible } from './auth.js';
import { deleteAttachment, putAttachment } from './file-store.js';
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
const maxMediaBytes = 10 * 1024 * 1024;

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
    chatReady: /^\d{8,15}$/.test(digits),
    linked: Boolean(active && link?.senderHash),
    linkedName: active && link?.senderHash ? link.profileName || null : null,
    linkedNumber: active && link?.senderHash ? link.maskedNumber || null : null,
    linkedAt: active && link?.senderHash ? link.linkedAt || null : null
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
async function markRead(connection, messageId) {
  await graphRequest(graphUrl(connection.phoneNumberId, '/messages'), accessToken(), 'POST', {
    messaging_product: 'whatsapp', status: 'read', message_id: messageId
  });
}

async function downloadMedia(connection, mediaId) {
  if (!/^\d{5,30}$/.test(mediaId || '')) throw new Error('Invalid WhatsApp media ID.');
  const metadata = await graphRequest(`${graphUrl(mediaId)}?phone_number_id=${connection.phoneNumberId}`, accessToken());
  const url = new URL(metadata.url);
  if (url.protocol !== 'https:' || !['lookaside.fbsbx.com', 'graph.facebook.com'].includes(url.hostname)) throw new Error('WhatsApp returned an unexpected media host.');
  if (Number(metadata.file_size) > maxMediaBytes) throw new Error('File exceeds the 10 MB WhatsApp import limit.');
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken()}` }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`WhatsApp media download failed (${response.status}).`);
  if (Number(response.headers.get('content-length')) > maxMediaBytes) throw new Error('File exceeds the 10 MB WhatsApp import limit.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('WhatsApp media download returned no content.');
  const parts = []; let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxMediaBytes) { await reader.cancel(); throw new Error('File exceeds the 10 MB WhatsApp import limit.'); }
    parts.push(value);
  }
  return { bytes: Buffer.concat(parts.map(part => Buffer.from(part))), mimeType: String(metadata.mime_type || response.headers.get('content-type') || 'application/octet-stream').split(';')[0].slice(0, 100) };
}

async function extractMediaText(bytes, name, mimeType) {
  const lower = name.toLowerCase();
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
    try {
      const pages = [];
      for (let number = 1; number <= Math.min(pdf.numPages, 40); number++) {
        const page = await pdf.getPage(number);
        pages.push((await page.getTextContent()).items.map(item => item.str || '').join(' '));
      }
      return pages.join('\n\n').trim();
    } finally { await pdf.destroy(); }
  }
  if (mimeType.startsWith('text/') || mimeType === 'application/json' || /\.(txt|md|markdown|csv|tsv|json)$/i.test(lower)) return new TextDecoder().decode(bytes).trim();
  return null;
}

async function importMedia(connection, sender, member, message, saveSource) {
  const media = message[message.type];
  if (!media?.id || !saveSource) return;
  const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'video/mp4': 'mp4', 'application/pdf': 'pdf' };
  const fallback = `${message.type}-${new Date().toISOString().slice(0, 10)}.${extensions[media.mime_type] || 'bin'}`;
  const name = String(media.filename || fallback).replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 160) || fallback;
  const { bytes, mimeType } = await downloadMedia(connection, media.id);
  const text = await extractMediaText(bytes, name, mimeType).catch(error => { console.error(`WhatsApp text extraction: ${error.message}`); return null; });
  const fileId = randomUUID();
  await putAttachment(connection.organizationId, fileId, bytes, mimeType);
  try {
    const saved = await saveSource({
      organizationId: connection.organizationId, createdBy: member.id, channel: 'WhatsApp', externalId: `whatsapp:${message.id}`,
      title: name, project: 'WhatsApp uploads', date: new Date().toISOString().slice(0, 10), type: message.type === 'document' ? 'WhatsApp file' : `WhatsApp ${message.type}`,
      text: text?.slice(0, 300000) || `Attachment ${name} received from WhatsApp.`, indexed: Boolean(text && text.length >= 20),
      attachment: { id: fileId, name, mimeType, size: bytes.length }
    });
    if (!saved) await deleteAttachment(connection.organizationId, fileId);
    await sendText(connection, sender, saved ? `Saved “${name}” to Documents${text && text.length >= 20 ? ' and started analysis' : '. You can download it there; text analysis is unavailable for this file type'}. Uploaded by ${member.name}.` : `“${name}” was already added to Documents.`);
  } catch (error) {
    await deleteAttachment(connection.organizationId, fileId).catch(() => {});
    throw error;
  }
}

const recent = (sources, count = 3) => [...sources].sort((a, b) => String(b.uploadedAt || b.date || '').localeCompare(String(a.uploadedAt || a.date || ''))).slice(0, count);
async function replyToMessage(phoneNumberId, message, saveSource, profileName = '') {
  if (!/^\d{6,20}$/.test(message.from || '')) return;
  const connection = await getWhatsAppByPhoneId(phoneNumberId);
  if (!connection || !await whatsappOrganizationEligible(connection.organizationId)) { console.info('WhatsApp message ignored: Business number is not attached to this workspace.'); return; }
  await markRead(connection, message.id).catch(error => console.error(`WhatsApp read receipt failed: ${error.message}`));
  const sender = message.from;
  const senderHash = digest(`${phoneNumberId}:${sender}`);
  const body = message.type === 'text' ? String(message.text?.body || '').trim().slice(0, 500) : '';
  const code = /^LINK\s+([A-F0-9]{5}-?[A-F0-9]{5})$/i.exec(body)?.[1]?.replace('-', '').toUpperCase();
  if (code) {
    const formatted = `${code.slice(0, 5)}-${code.slice(5)}`;
    if (await claimWhatsAppLink(phoneNumberId, digest(formatted), senderHash, { maskedNumber: `•••• ${sender.slice(-4)}`, profileName })) {
      console.info('WhatsApp staff number linked.');
      await sendText(connection, sender, 'Your WhatsApp chat is linked to your KNOT staff account. Ask a question, send a file, or type /help.');
    } else console.info('WhatsApp link code rejected: invalid, expired, or already used.');
    return;
  }
  const link = await getWhatsAppLinkBySender(connection.organizationId, senderHash);
  if (!link) { console.info('WhatsApp message ignored: sender is not linked.'); return; }
  const member = await getStaffMember(connection.organizationId, link.userId);
  if (!member) { console.info('WhatsApp message ignored: staff account was removed.'); return; }
  if (['document', 'image', 'audio', 'video'].includes(message.type)) {
    try { await importMedia(connection, sender, member, message, saveSource); }
    catch (error) { console.error(`WhatsApp file import failed: ${error.message}`); await sendText(connection, sender, `I could not save that file: ${error.message}`); }
    return;
  }
  if (message.type !== 'text' || !body) return;
  if (/^\/unlink$/i.test(body)) {
    await unlinkWhatsAppSender(phoneNumberId, senderHash);
    await sendText(connection, sender, 'Your WhatsApp chat is unlinked from KNOT.');
    return;
  }
  if (/^\/help$/i.test(body)) {
    await sendText(connection, sender, 'Ask a question about your team documents, or send a file to add it.\n\n/recent — latest documents\n/decisions — recorded decisions\n/status — your link and document count\n/unlink — disconnect this chat');
    return;
  }
  const memory = await readMemory();
  const sources = memory.sources.filter(item => item.organizationId === connection.organizationId);
  if (/^\/(recent|files)$/i.test(body)) {
    const items = recent(sources);
    await sendText(connection, sender, items.length ? `Recent documents:\n${items.map((item, index) => `${index + 1}. ${item.title} · ${item.uploadedBy || 'Team member'}`).join('\n')}` : 'No documents have been added yet.');
    return;
  }
  if (/^\/decisions$/i.test(body)) {
    const ids = new Set(sources.map(item => item.id));
    const items = recent(memory.decisions.filter(item => ids.has(item.sourceId)));
    await sendText(connection, sender, items.length ? `Recorded decisions:\n${items.map((item, index) => `${index + 1}. ${item.title}`).join('\n')}` : 'No decisions have been recorded yet.');
    return;
  }
  if (/^\/status$/i.test(body)) { await sendText(connection, sender, `Linked as ${member.name}. ${sources.length} document${sources.length === 1 ? '' : 's'} in your workspace.`); return; }
  if (body.startsWith('/')) { await sendText(connection, sender, 'Unknown command. Send /help to see the available commands.'); return; }
  const windowKey = `${phoneNumberId}:${senderHash}`;
  const window = questionWindows.get(windowKey);
  const now = Date.now();
  if (window && window.until > now && window.count >= 6) { await sendText(connection, sender, 'Please wait a minute before asking another question.'); return; }
  questionWindows.set(windowKey, window?.until > now ? { until: window.until, count: window.count + 1 } : { until: now + 60000, count: 1 });
  const hits = retrieve(body, sources.filter(item => item.status === 'ready'), { limit: 5 });
  if (!hits.length) {
    try { await sendText(connection, sender, await answerGeneralQuestion(body)); }
    catch (error) { console.error(`WhatsApp general answer failed: ${error.message}`); await sendText(connection, sender, 'I could not answer right now. Please try again shortly.'); }
    return;
  }
  try {
    const answer = await answerFromEvidence(body, hits);
    const sourcesText = answer.citations.length ? `\n\nSources: ${answer.citations.map(item => `[${item.marker}] ${item.sourceTitle}`).join('; ')}` : '';
    await sendText(connection, sender, `${answer.text}${sourcesText}`);
  } catch (error) {
    console.error(`WhatsApp answer failed for ${phoneNumberId}: ${error.message}`);
    await sendText(connection, sender, 'I could not answer right now. Please try again shortly.');
  }
}

export async function processWhatsAppWebhook(payload, saveSource) {
  if (payload?.object !== 'whatsapp_business_account') return;
  console.info('WhatsApp signed webhook received.');
  for (const entry of payload.entry || []) for (const change of entry.changes || []) {
    if (change.field !== 'messages') continue;
    const phoneNumberId = String(change.value?.metadata?.phone_number_id || '');
    if (!/^\d{5,30}$/.test(phoneNumberId)) continue;
    for (const message of change.value?.messages || []) {
      if (!/^wamid\.[A-Za-z0-9_+=/.-]{10,250}$/.test(message.id || '')) continue;
      if (!await markWhatsAppMessage(digest(message.id))) continue;
      const profileName = change.value?.contacts?.find(contact => contact.wa_id === message.from)?.profile?.name || '';
      await replyToMessage(phoneNumberId, message, saveSource, profileName);
    }
  }
}

export async function handleWhatsAppWebhook(request, response, url, saveSource) {
  if (request.method === 'GET') {
    const valid = whatsappConfigured() && url.searchParams.get('hub.mode') === 'subscribe' && safeEqual(url.searchParams.get('hub.verify_token') || '', process.env.WHATSAPP_VERIFY_TOKEN);
    console.info(`WhatsApp webhook verification ${valid ? 'accepted' : 'rejected'}.`);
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
  if (!verifyWhatsAppSignature(raw, request.headers['x-hub-signature-256'])) { console.error('WhatsApp webhook signature rejected.'); throw errorWithStatus('Invalid WhatsApp webhook signature.', 403); }
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { throw errorWithStatus('Invalid WhatsApp webhook JSON.'); }
  response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('EVENT_RECEIVED');
  processWhatsAppWebhook(payload, saveSource).catch(error => console.error(`WhatsApp webhook processing: ${error.message}`));
}
