import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseEnabled } from './state-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bucket = 'knot-attachments';
const localRoot = () => process.env.KNOT_FILES_PATH || path.join(root, 'storage', 'files');
let bucketReady = false;
const validId = value => /^[a-f0-9-]{36}$/.test(value || '');
function fileKey(organizationId, fileId) {
  if (!validId(organizationId) || !validId(fileId)) throw new Error('Invalid attachment ID.');
  return `${organizationId}/${fileId}`;
}
function storageHeaders(extra = {}) {
  const key = process.env.SUPABASE_SECRET_KEY;
  return { apikey: key, ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }), ...extra };
}
function storageUrl(suffix) { return `${process.env.SUPABASE_URL.replace(/\/$/, '')}/storage/v1/${suffix}`; }
async function storageError(response) {
  const body = await response.json().catch(() => ({}));
  throw new Error(`Attachment storage failed (${response.status}): ${String(body.message || body.error || response.status).slice(0, 140)}`);
}
async function ensureBucket() {
  if (bucketReady) return;
  const response = await fetch(storageUrl('bucket'), {
    method: 'POST', headers: storageHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: bucket, name: bucket, public: false }), signal: AbortSignal.timeout(15000)
  });
  if (!response.ok && response.status !== 409) await storageError(response);
  bucketReady = true;
}

export async function putAttachment(organizationId, fileId, bytes, mimeType = 'application/octet-stream') {
  const key = fileKey(organizationId, fileId);
  if (supabaseEnabled()) {
    await ensureBucket();
    const response = await fetch(storageUrl(`object/${bucket}/${key}`), {
      method: 'POST', headers: storageHeaders({ 'Content-Type': mimeType, 'x-upsert': 'false' }),
      body: bytes, signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) await storageError(response);
  } else {
    const target = path.join(localRoot(), key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
  }
  return key;
}

export async function getAttachment(organizationId, fileId) {
  const key = fileKey(organizationId, fileId);
  if (supabaseEnabled()) {
    const response = await fetch(storageUrl(`object/authenticated/${bucket}/${key}`), { headers: storageHeaders(), signal: AbortSignal.timeout(30000) });
    if (!response.ok) await storageError(response);
    return Buffer.from(await response.arrayBuffer());
  }
  return fs.readFile(path.join(localRoot(), key));
}

export async function deleteAttachment(organizationId, fileId) {
  const key = fileKey(organizationId, fileId);
  if (supabaseEnabled()) {
    const response = await fetch(storageUrl(`object/${bucket}/${key}`), { method: 'DELETE', headers: storageHeaders(), signal: AbortSignal.timeout(15000) });
    if (!response.ok && response.status !== 404) await storageError(response);
  } else await fs.rm(path.join(localRoot(), key), { force: true });
}
