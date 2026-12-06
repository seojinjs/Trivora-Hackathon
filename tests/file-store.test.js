import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const prior = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY, fetch: globalThis.fetch };
process.env.SUPABASE_URL = 'https://test-files.supabase.co';
process.env.SUPABASE_SECRET_KEY = 'sb_secret_test_file_store';
const calls = [];
const contents = Buffer.from('A private workspace attachment.');
let bucketExists = true;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  calls.push({ path: url.pathname, method: options.method || 'GET', headers: options.headers });
  assert.equal(url.hostname, 'test-files.supabase.co');
  assert.equal(options.headers.apikey, process.env.SUPABASE_SECRET_KEY);
  assert.equal(options.headers.Authorization, undefined, 'new secret keys belong in apikey, not Bearer');
  if (url.pathname === '/storage/v1/bucket') {
    assert.equal(JSON.parse(options.body).public, false);
    if (bucketExists) return new Response(JSON.stringify({ message: 'The resource already exists' }), { status: 400 });
    return new Response(JSON.stringify({ name: 'knot-attachments' }), { status: 200 });
  }
  if (url.pathname === '/storage/v1/bucket/knot-attachments') return new Response(JSON.stringify({ id: 'knot-attachments', public: false }), { status: 200 });
  if (url.pathname.includes('/authenticated/')) return new Response(contents, { status: 200 });
  return new Response(JSON.stringify({ Key: 'saved' }), { status: 200 });
};

try {
  const { putAttachment, getAttachment, deleteAttachment } = await import('../server/file-store.js');
  const organizationId = randomUUID(); const fileId = randomUUID();
  await putAttachment(organizationId, fileId, contents, 'text/plain');
  assert.deepEqual(await getAttachment(organizationId, fileId), contents);
  await deleteAttachment(organizationId, fileId);
  assert.deepEqual(calls.map(call => call.method), ['POST', 'GET', 'POST', 'GET', 'DELETE']);
  assert.match(calls[2].path, new RegExp(`${organizationId}/${fileId}$`));
  bucketExists = false;
  calls.length = 0;
  const freshStore = await import('../server/file-store.js?fresh-bucket');
  await freshStore.putAttachment(randomUUID(), randomUUID(), contents, 'text/plain');
  assert.deepEqual(calls.map(call => call.method), ['POST', 'POST']);
  console.log('Attachment storage test passed: existing and new private buckets, upload, download, deletion, and server-only key.');
} finally {
  globalThis.fetch = prior.fetch;
  for (const [name, value] of [['SUPABASE_URL', prior.url], ['SUPABASE_SECRET_KEY', prior.key]]) if (value === undefined) delete process.env[name]; else process.env[name] = value;
}
