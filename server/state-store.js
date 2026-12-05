import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const localQueues = new Map();
const urlOf = () => process.env.SUPABASE_URL?.trim();
const keyOf = () => process.env.SUPABASE_SECRET_KEY?.trim();

export function supabaseEnabled() {
  const url = urlOf();
  const key = keyOf();
  if (!url && !key) return false;
  if (!url || !key) throw new Error('Set both SUPABASE_URL and SUPABASE_SECRET_KEY.');
  let parsed;
  try { parsed = new URL(url); }
  catch { throw new Error('SUPABASE_URL must be the HTTPS project API URL, such as https://project-ref.supabase.co.'); }
  if (parsed.protocol !== 'https:' || parsed.port || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password || parsed.hostname.includes('pooler')) {
    throw new Error('SUPABASE_URL must be the HTTPS project API URL (https://project-ref.supabase.co), not a Postgres pooler address or connection string.');
  }
  return true;
}

function endpoint(id, extra = '') {
  if (!['auth', 'memory'].includes(id)) throw new Error('Invalid state ID.');
  return `${urlOf().replace(/\/$/, '')}/rest/v1/knot_state?id=eq.${id}${extra}`;
}

async function request(url, method = 'GET', body, prefer) {
  const response = await fetch(url, {
    method,
    headers: {
      apikey: keyOf(),
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    if (response.status === 409) return { conflict: true };
    let detail = '';
    try { detail = (await response.json()).message || ''; } catch { /* Ignore non-JSON errors. */ }
    throw new Error(`Supabase storage failed (${response.status})${detail ? `: ${detail.slice(0, 160)}` : ''}. Check the table, URL, and server key.`);
  }
  return { rows: response.status === 204 ? [] : await response.json() };
}

export async function readRemoteRow(id) {
  if (!supabaseEnabled()) throw new Error('Supabase is not configured.');
  const result = await request(endpoint(id, '&select=revision,data'));
  return result.rows[0] || null;
}

async function readLocal(file, empty) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return empty(); throw error; }
}

async function requireMigrationIfLocalDataExists(id, file) {
  let data;
  try { data = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const keys = id === 'auth' ? ['organizations', 'users', 'sessions', 'google'] : ['sources', 'decisions', 'discoveries'];
  if (keys.some(key => Array.isArray(data[key]) && data[key].length)) {
    throw new Error(`Local ${id} data exists but Supabase is empty. Stop KNOT and run npm run migrate:supabase before starting it with Supabase.`);
  }
}

async function writeLocal(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  for (let attempt = 0; ; attempt++) {
    try { await fs.rename(temporary, file); return; }
    catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 8) throw error;
      await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
    }
  }
}

export async function readState(id, empty, file) {
  if (supabaseEnabled()) {
    const row = await readRemoteRow(id);
    if (row) return row.data;
    await requireMigrationIfLocalDataExists(id, file);
    return empty();
  }
  return readLocal(file, empty);
}

export async function changeState(id, empty, file, change) {
  if (supabaseEnabled()) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const row = await readRemoteRow(id);
      if (!row) await requireMigrationIfLocalDataExists(id, file);
      const data = row ? structuredClone(row.data) : empty();
      const value = await change(data);
      const result = row
        ? await request(endpoint(id, `&revision=eq.${row.revision}&select=revision`), 'PATCH', { data, revision: Number(row.revision) + 1, updated_at: new Date().toISOString() }, 'return=representation')
        : await request(`${urlOf().replace(/\/$/, '')}/rest/v1/knot_state?select=revision`, 'POST', { id, data, revision: 1 }, 'return=representation');
      if (!result.conflict && result.rows.length) return value;
      await new Promise(resolve => setTimeout(resolve, Math.min(20 * (attempt + 1), 150)));
    }
    throw new Error('Supabase storage is busy. Retry the request.');
  }
  const previous = localQueues.get(file) || Promise.resolve();
  const pending = previous.then(async () => { const data = await readLocal(file, empty); const value = await change(data); await writeLocal(file, data); return value; });
  localQueues.set(file, pending.catch(() => {}));
  return pending;
}

export async function seedRemoteRow(id, data) {
  const current = await readRemoteRow(id);
  if (current) {
    if (isDeepStrictEqual(current.data, data)) return 'already imported';
    throw new Error(`Supabase ${id} data already exists and differs from the local file. Nothing was overwritten.`);
  }
  const result = await request(`${urlOf().replace(/\/$/, '')}/rest/v1/knot_state?select=revision`, 'POST', { id, data, revision: 1 }, 'return=representation');
  if (result.conflict || !result.rows.length) throw new Error(`Supabase ${id} data changed during migration. Nothing was overwritten.`);
  return 'imported';
}
