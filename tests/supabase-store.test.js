import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { changeState, readState, seedRemoteRow } from '../server/state-store.js';
import { addStaff, getGoogle, login, register, setGoogle } from '../server/auth.js';
import { mutateMemory, readMemory } from '../server/memory.js';

const previous = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY, authPath: process.env.ECHO_AUTH_PATH, storagePath: process.env.ECHO_STORAGE_PATH, fetch: globalThis.fetch };
process.env.SUPABASE_URL = 'https://knot-test.supabase.co';
process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
const rows = new Map();
const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  assert.equal(url.host, 'knot-test.supabase.co');
  assert.equal(init.headers.apikey, 'sb_secret_test');
  assert.equal(init.headers.Authorization, undefined);
  const method = init.method || 'GET';
  const id = url.searchParams.get('id')?.slice(3) || JSON.parse(init.body || '{}').id;
  if (method === 'GET') return json(200, rows.has(id) ? [rows.get(id)] : []);
  if (method === 'POST') {
    const body = JSON.parse(init.body);
    if (rows.has(body.id)) return json(409, { message: 'duplicate' });
    rows.set(body.id, body);
    return json(201, [body]);
  }
  if (method === 'PATCH') {
    const body = JSON.parse(init.body);
    const row = rows.get(id);
    if (!row || String(row.revision) !== url.searchParams.get('revision')?.slice(3)) return json(200, []);
    const next = { ...row, ...body };
    rows.set(id, next);
    return json(200, [next]);
  }
  throw new Error(`Unexpected method ${method}`);
};

let temp;
try {
  const empty = () => ({ users: [] });
  process.env.SUPABASE_URL = 'https://project.supabase.co.pooler.supabase.com:6543/postgres';
  await assert.rejects(readState('auth', empty, 'unused'), /not a Postgres pooler address/);
  process.env.SUPABASE_URL = 'https://knot-test.supabase.co';
  temp = await mkdtemp(path.join(os.tmpdir(), 'knot-supabase-test-'));
  const local = path.join(temp, 'auth.json');
  await writeFile(local, JSON.stringify({ users: [{ id: 'existing' }] }));
  await assert.rejects(readState('auth', empty, local), /run npm run migrate:supabase/);
  await assert.rejects(changeState('auth', empty, local, state => state.users.push('new')), /run npm run migrate:supabase/);
  const results = await Promise.all([
    changeState('auth', empty, 'unused', state => { state.users.push('A'); return 'A'; }),
    changeState('auth', empty, 'unused', state => { state.users.push('B'); return 'B'; })
  ]);
  assert.deepEqual(results.sort(), ['A', 'B']);
  assert.deepEqual((await readState('auth', empty, 'unused')).users.sort(), ['A', 'B']);
  assert.equal(rows.get('auth').revision, 2);
  assert.equal(await seedRemoteRow('auth', { users: rows.get('auth').data.users }), 'already imported');
  await assert.rejects(seedRemoteRow('auth', { users: [] }), /already exists/);
  assert.equal(await seedRemoteRow('memory', { sources: [] }), 'imported');
  rows.clear();
  process.env.ECHO_AUTH_PATH = path.join(temp, 'new-auth.json');
  process.env.ECHO_STORAGE_PATH = path.join(temp, 'new-memory.json');
  const owner = await register({ organization: 'KNOT Test', name: 'Owner', email: 'owner@example.test', password: 'test-password-123' });
  const staff = await addStaff(owner.organization.id, { name: 'Staff', email: 'staff@example.test', password: 'another-password-123' });
  assert.equal((await login({ email: 'owner@example.test', password: 'test-password-123' })).user.id, owner.user.id);
  await setGoogle(owner.organization.id, staff.id, { refreshToken: 'encrypted-test-token', scopes: 'read' });
  assert.equal((await getGoogle(owner.organization.id, staff.id)).refreshToken, 'encrypted-test-token');
  await mutateMemory(memory => { memory.sources.push({ id: 'source-1', organizationId: owner.organization.id, text: 'Test source' }); });
  assert.equal((await readMemory()).sources[0].id, 'source-1');
  globalThis.fetch = async () => json(503, { message: 'unavailable' });
  await assert.rejects(readState('memory', () => ({}), 'unused'), /Supabase storage failed/);
  console.log('Supabase storage test passed: account and document persistence, version checked writes, migration guard, and no local fallback.');
} finally {
  if (temp) await rm(temp, { recursive: true, force: true });
  globalThis.fetch = previous.fetch;
  if (previous.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previous.url;
  if (previous.key === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = previous.key;
  if (previous.authPath === undefined) delete process.env.ECHO_AUTH_PATH; else process.env.ECHO_AUTH_PATH = previous.authPath;
  if (previous.storagePath === undefined) delete process.env.ECHO_STORAGE_PATH; else process.env.ECHO_STORAGE_PATH = previous.storagePath;
}
