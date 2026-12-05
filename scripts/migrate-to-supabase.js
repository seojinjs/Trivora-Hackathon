import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedRemoteRow, supabaseEnabled } from '../server/state-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const lines = (await fs.readFile(path.join(root, '.env.local'), 'utf8')).split(/\r?\n/);
  for (const line of lines) {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(?:"|')|(?:"|')$/g, '');
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }

if (!supabaseEnabled()) throw new Error('Set SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local first.');

const paths = {
  auth: process.env.ECHO_AUTH_PATH || path.join(root, 'storage', 'auth.json'),
  memory: process.env.ECHO_STORAGE_PATH || path.join(root, 'storage', 'memory.json')
};
const local = {};
for (const [id, file] of Object.entries(paths)) {
  try { local[id] = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' && id === 'memory') { local[id] = { sources: [], decisions: [], discoveries: [] }; continue; }
    throw new Error(`Could not read local ${id} data at ${file}: ${error.message}`);
  }
}
if (!Array.isArray(local.auth.users) || !Array.isArray(local.memory.sources)) throw new Error('Local storage does not have the expected KNOT data shape.');

for (const id of ['auth', 'memory']) {
  const outcome = await seedRemoteRow(id, local[id]);
  console.log(`${id}: ${outcome}`);
}
console.log('Migration finished. Local JSON files were kept as a backup. Keep GOOGLE_TOKEN_SECRET unchanged so Google connections remain readable.');
