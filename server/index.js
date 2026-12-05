import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AiConfigurationError, answerFromEvidence, assessDiscovery, extractKnowledge } from './adaption.js';
import { addStaff, changePassword, getGoogle, googleAccounts, googleConnectionCount, listStaff, login, logout, register, sessionFromRequest, setGoogle } from './auth.js';
import { authorizationUrl, completeAuthorization, googleConfigured, syncGoogleMeet } from './google-meet.js';
import { importGoogleDriveFiles, listGoogleDriveFiles } from './google-drive.js';
import { createWhatsAppLinkCode, handleWhatsAppWebhook, whatsappStatus } from './whatsapp.js';
import { deleteAttachment, getAttachment } from './file-store.js';
import { mutateMemory, readMemory, retrieve, splitText } from './memory.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env.local');
try {
  const lines = (await fs.readFile(envPath, 'utf8')).split(/\r?\n/);
  for (const line of lines) {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && !(match[1] in process.env)) process.env[match[1]] = match[2].replace(/^(?:"|')|(?:"|')$/g, '');
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }

let processingQueue = Promise.resolve();
const mutate = mutateMemory;
function json(response, status, body) { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(body)); }
function cookie(response, token, request) { response.setHeader('Set-Cookie', `echo_session=${token || ''}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${token ? 604800 : 0}${request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`); }
function scoped(memory, organizationId, staff = []) {
  const sources = memory.sources.filter(item => item.organizationId === organizationId);
  const ids = new Set(sources.map(item => item.id));
  const names = new Map(staff.map(user => [user.id, user.name]));
  return { sources: sources.map(item => ({ ...item, uploadedBy: item.uploadedBy || names.get(item.createdBy) || 'Unknown uploader' })), decisions: memory.decisions.filter(item => ids.has(item.sourceId)), discoveries: memory.discoveries.filter(item => item.sourceIds?.every(id => ids.has(id))) };
}
function requireAdmin(actor) { if (actor.user.role !== 'admin') throw Object.assign(new Error('Only workspace admins can do that.'), { status: 403 }); }
async function bodyJson(request) {
  const chunks = []; let bytes = 0;
  for await (const chunk of request) { bytes += chunk.length; if (bytes > 350000) throw Object.assign(new Error('Source is too large. Keep extracted text below 300 KB.'), { status: 413 }); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Object.assign(new Error('Invalid JSON request.'), { status: 400 }); }
}

async function processSource(id) {
  try {
    const memory = await readMemory();
    const source = memory.sources.find(item => item.id === id);
    if (!source) return;
    const extraction = await extractKnowledge(source);
    await mutate(current => {
      const stored = current.sources.find(item => item.id === id);
      if (!stored) return;
      stored.summary = extraction.summary;
      stored.meetingReport = extraction.meetingReport;
      stored.status = 'ready';
      stored.error = null;
      current.decisions = current.decisions.filter(item => item.sourceId !== id).concat(extraction.decisions);
    });
    const latest = await readMemory();
    const prior = latest.sources.filter(item => item.organizationId === source.organizationId && item.id !== id && item.status === 'ready' && item.date <= source.date);
    const candidates = retrieve(`${source.title} ${source.text.slice(0, 1400)}`, prior, { limit: 3 });
    if (candidates.length) {
      const discovery = await assessDiscovery(source, candidates);
      if (discovery) await mutate(current => { if (current.sources.some(item => item.id === id)) current.discoveries.unshift(discovery); });
    }
  } catch (error) {
    console.error(`Processing source ${id}:`, error.message);
    await mutate(current => {
      const stored = current.sources.find(item => item.id === id);
      if (stored) { stored.status = error instanceof AiConfigurationError ? 'needs-key' : 'failed'; stored.error = error.message; }
    });
  }
}
function scheduleProcess(id) { processingQueue = processingQueue.then(() => processSource(id)).catch(error => console.error('Processing queue:', error)); }
async function saveMeetSource(input) {
  const uploader = input.createdBy ? (await listStaff(input.organizationId)).find(user => user.id === input.createdBy) : null;
  const indexed = input.indexed !== false;
  const source = { id: crypto.randomUUID(), ...input, uploadedBy: uploader?.name || 'Unknown uploader', uploadedAt: new Date().toISOString(), chunks: indexed ? splitText(input.text) : [], summary: '', status: !indexed ? 'unindexed' : process.env.ADAPTION_API_KEY ? 'processing' : 'needs-key', error: !indexed ? 'Attachment saved. Text analysis is unavailable for this file type.' : process.env.ADAPTION_API_KEY ? null : 'Adaption is not configured.' };
  const inserted = await mutate(memory => { if (memory.sources.some(item => item.organizationId === input.organizationId && (item.externalId === input.externalId || item.driveExternalId === input.externalId || (input.driveExternalId && (item.externalId === input.driveExternalId || item.driveExternalId === input.driveExternalId))))) return false; memory.sources.push(source); return true; });
  if (inserted && source.status === 'processing') scheduleProcess(source.id);
  return inserted;
}
const syncRunning = new Set();
async function syncMeetFor(organizationId, userId) {
  const accountKey = `${organizationId}:${userId}`;
  if (syncRunning.has(accountKey)) return { running: true, imported: 0 };
  syncRunning.add(accountKey);
  try {
    const memory = await readMemory();
    const existing = new Set(memory.sources.filter(item => item.organizationId === organizationId).flatMap(item => [item.externalId, item.driveExternalId].filter(Boolean)));
    return await syncGoogleMeet(organizationId, userId, existing, saveMeetSource);
  } finally { syncRunning.delete(accountKey); }
}

async function handleApi(request, response, url) {
  if (url.pathname === '/api/whatsapp/webhook') return handleWhatsAppWebhook(request, response, url, saveMeetSource);
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.headers.origin && new URL(request.headers.origin).host !== request.headers.host) return json(response, 403, { error: 'Cross-site request blocked.' });
  if (request.method === 'GET' && url.pathname === '/api/google/callback') {
    try { const account = await completeAuthorization(url.searchParams.get('state'), url.searchParams.get('code')); response.writeHead(302, { Location: `/?google=connected&view=${account.returnTo}` }); response.end(); syncMeetFor(account.organizationId, account.userId).catch(error => console.error(`Initial Google Meet sync: ${error.message}`)); }
    catch (error) { response.writeHead(302, { Location: `/?google=${encodeURIComponent(error.message)}&view=integrations` }); response.end(); }
    return;
  }
  if (request.method === 'GET' && url.pathname === '/api/session') return json(response, 200, await sessionFromRequest(request) || { user: null, organization: null });
  if (request.method === 'POST' && url.pathname === '/api/register') {
    const result = await register(await bodyJson(request));
    if (result.first) await mutate(memory => { for (const source of memory.sources) if (!source.organizationId) source.organizationId = result.organization.id; });
    cookie(response, result.token, request); return json(response, 201, { user: result.user, organization: result.organization });
  }
  if (request.method === 'POST' && url.pathname === '/api/login') { const result = await login(await bodyJson(request)); cookie(response, result.token, request); return json(response, 200, { user: result.user, organization: result.organization }); }
  if (request.method === 'POST' && url.pathname === '/api/logout') { await logout(request); cookie(response, null, request); return json(response, 200, { ok: true }); }
  const actor = await sessionFromRequest(request);
  if (!actor) return json(response, 401, { error: 'Sign in to your workspace.' });
  if (request.method === 'GET' && url.pathname === '/api/staff') return json(response, 200, { staff: await listStaff(actor.organization.id) });
  if (request.method === 'POST' && url.pathname === '/api/staff') { requireAdmin(actor); return json(response, 201, { user: await addStaff(actor.organization.id, await bodyJson(request)) }); }
  if (request.method === 'POST' && url.pathname === '/api/password') { const input = await bodyJson(request); await changePassword(actor.user.id, input.currentPassword, input.newPassword); cookie(response, null, request); return json(response, 200, { ok: true }); }
  if (request.method === 'GET' && url.pathname === '/api/google/status') { const connection = await getGoogle(actor.organization.id, actor.user.id); const scopes = new Set(connection?.scopes?.split(/\s+/) || []); const fullDriveAccess = scopes.has('https://www.googleapis.com/auth/drive.readonly'); return json(response, 200, { configured: googleConfigured(), connected: Boolean(connection), connectedCount: await googleConnectionCount(actor.organization.id), needsReconnect: Boolean(connection && !fullDriveAccess && !scopes.has('https://www.googleapis.com/auth/drive.meet.readonly')), fullDriveAccess, connectedAt: connection?.connectedAt || null, lastSyncAt: connection?.lastSyncAt || null, lastError: connection?.lastError || null }); }
  if (request.method === 'GET' && url.pathname === '/api/google/connect') { response.writeHead(302, { Location: authorizationUrl(actor.organization.id, actor.user.id, true, url.searchParams.get('from')) }); response.end(); return; }
  if (request.method === 'POST' && url.pathname === '/api/google/sync') return json(response, 200, await syncMeetFor(actor.organization.id, actor.user.id));
  if (request.method === 'POST' && url.pathname === '/api/google/disconnect') { await setGoogle(actor.organization.id, actor.user.id, null); return json(response, 200, { ok: true }); }
  if (request.method === 'GET' && url.pathname === '/api/google/drive/files') return json(response, 200, await listGoogleDriveFiles(actor.organization.id, actor.user.id, { folder: url.searchParams.get('folder'), search: url.searchParams.get('search'), pageToken: url.searchParams.get('pageToken') }));
  if (request.method === 'POST' && url.pathname === '/api/google/drive/import') return json(response, 200, await importGoogleDriveFiles(actor.organization.id, actor.user.id, (await bodyJson(request)).fileIds, saveMeetSource));
  if (request.method === 'GET' && url.pathname === '/api/whatsapp/status') return json(response, 200, await whatsappStatus(actor.organization.id, actor.user.id));
  if (request.method === 'POST' && url.pathname === '/api/whatsapp/link-code') return json(response, 200, await createWhatsAppLinkCode(actor.organization.id, actor.user.id));
  if (request.method === 'GET' && url.pathname === '/api/status') return json(response, 200, { aiConfigured: Boolean(process.env.ADAPTION_API_KEY), model: process.env.ADAPTION_MODEL || 'gemma-4-31b-it' });
  if (request.method === 'GET' && url.pathname === '/api/memory') return json(response, 200, scoped(await readMemory(), actor.organization.id, await listStaff(actor.organization.id)));
  if (request.method === 'POST' && url.pathname === '/api/sources') {
    const input = await bodyJson(request);
    const title = String(input.title || '').trim().slice(0, 200);
    const project = String(input.project || 'General').trim().slice(0, 80);
    const text = String(input.text || '').trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : new Date().toISOString().slice(0, 10);
    if (!title || text.length < 20) return json(response, 400, { error: 'Add a title and at least 20 characters of document text.' });
    if (text.length > 300000) return json(response, 413, { error: 'Extracted text exceeds the 300 KB limit.' });
    const source = { id: crypto.randomUUID(), organizationId: actor.organization.id, createdBy: actor.user.id, uploadedBy: actor.user.name, uploadedAt: new Date().toISOString(), channel: 'Web', title, project: project || 'General', type: String(input.type || 'Note').slice(0, 50), date, text, chunks: splitText(text), summary: '', status: process.env.ADAPTION_API_KEY ? 'processing' : 'needs-key', error: process.env.ADAPTION_API_KEY ? null : 'Adaption is not configured.' };
    await mutate(memory => { memory.sources.push(source); });
    json(response, 201, { source });
    if (process.env.ADAPTION_API_KEY) scheduleProcess(source.id);
    return;
  }
  const reprocess = /^\/api\/sources\/([^/]+)\/reprocess$/.exec(url.pathname);
  if (request.method === 'POST' && reprocess) {
    if (!process.env.ADAPTION_API_KEY) return json(response, 503, { error: 'Adaption is not configured. Add ADAPTION_API_KEY to .env.local and restart.' });
    const id = reprocess[1];
    const found = await mutate(memory => { const source = memory.sources.find(item => item.id === id && item.organizationId === actor.organization.id); if (source) { source.status = 'processing'; source.error = null; } return Boolean(source); });
    if (!found) return json(response, 404, { error: 'Source not found.' });
    json(response, 202, { status: 'processing' }); scheduleProcess(id); return;
  }
  const sourcePath = /^\/api\/sources\/([^/]+)$/.exec(url.pathname);
  const attachmentPath = /^\/api\/sources\/([^/]+)\/attachment$/.exec(url.pathname);
  if (request.method === 'GET' && attachmentPath) {
    const item = (await readMemory()).sources.find(source => source.id === attachmentPath[1] && source.organizationId === actor.organization.id);
    if (!item?.attachment) return json(response, 404, { error: 'Attachment not found.' });
    const bytes = await getAttachment(actor.organization.id, item.attachment.id);
    response.writeHead(200, { 'Content-Type': item.attachment.mimeType || 'application/octet-stream', 'Content-Length': bytes.length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.attachment.name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    response.end(bytes); return;
  }
  if (request.method === 'DELETE' && sourcePath) {
    const attachment = await mutate(memory => {
      const item = memory.sources.find(item => item.id === sourcePath[1] && item.organizationId === actor.organization.id);
      if (!item) throw Object.assign(new Error('Source not found.'), { status: 404 });
      memory.sources = memory.sources.filter(item => item.id !== sourcePath[1]);
      memory.decisions = memory.decisions.filter(item => item.sourceId !== sourcePath[1]);
      memory.discoveries = memory.discoveries.filter(item => !item.sourceIds.includes(sourcePath[1]));
      return item.attachment;
    });
    if (attachment) await deleteAttachment(actor.organization.id, attachment.id).catch(error => console.error(`Attachment cleanup: ${error.message}`));
    return json(response, 200, { ok: true });
  }
  if (request.method === 'POST' && url.pathname === '/api/ask') {
    const input = await bodyJson(request);
    const question = String(input.question || '').trim().slice(0, 1000);
    if (!question) return json(response, 400, { error: 'Enter a question.' });
    if (!process.env.ADAPTION_API_KEY) return json(response, 503, { error: 'Adaption is not configured. Add ADAPTION_API_KEY to .env.local and restart.' });
    const memory = await readMemory();
    const ready = memory.sources.filter(item => item.organizationId === actor.organization.id && item.status === 'ready');
    const history = Array.isArray(input.history) ? input.history.slice(-4).filter(item => ['user', 'assistant'].includes(item.role)) : [];
    const searchQuery = [question, ...history.filter(item => item.role === 'user').slice(-1).map(item => item.text)].join(' ');
    const hits = retrieve(searchQuery, ready, { limit: 7 });
    if (!hits.length) return json(response, 200, { text: 'I could not find relevant evidence in the uploaded sources.', citations: [] });
    return json(response, 200, await answerFromEvidence(question, hits, history));
  }
  const review = /^\/api\/discoveries\/([^/]+)\/review$/.exec(url.pathname);
  if (request.method === 'POST' && review) {
    await mutate(memory => { const ids = new Set(memory.sources.filter(item => item.organizationId === actor.organization.id).map(item => item.id)); const discovery = memory.discoveries.find(item => item.id === review[1] && item.sourceIds?.every(id => ids.has(id))); if (!discovery) throw Object.assign(new Error('Discovery not found.'), { status: 404 }); discovery.dismissed = true; });
    return json(response, 200, { ok: true });
  }
  return json(response, 404, { error: 'Not found.' });
}

const production = process.env.NODE_ENV === 'production';
let vite;
if (!production) {
  const { createServer } = await import('vite');
  vite = await createServer({ configFile: path.join(root, 'vite.config.js'), server: { middlewareMode: true, hmr: { port: 24678 } }, appType: 'spa' });
}
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(request, response, url);
    if (vite) return vite.middlewares(request, response, () => json(response, 404, { error: 'Not found.' }));
    const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    let file = path.resolve(root, 'dist', relative);
    const distRoot = path.resolve(root, 'dist');
    if (!file.startsWith(distRoot + path.sep)) return json(response, 403, { error: 'Forbidden.' });
    let bytes;
    try { bytes = await fs.readFile(file); } catch { file = path.join(distRoot, 'index.html'); bytes = await fs.readFile(file); }
    response.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }); response.end(bytes);
  } catch (error) {
    console.error(error);
    json(response, error.status || 500, { error: error.message || 'Server error.' });
  }
});
const port = Number(process.env.PORT || 5173);
const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => console.log(`KNOT listening on ${host}:${port} (${process.env.ADAPTION_API_KEY ? 'Adaption connected' : 'Adaption key needed'})`));
const meetTimer = setInterval(async () => {
  if (!googleConfigured()) return;
  for (const account of await googleAccounts()) syncMeetFor(account.organizationId, account.userId).catch(error => console.error(`Google Meet sync for ${account.userId}: ${error.message}`));
}, 5 * 60 * 1000);
meetTimer.unref();
