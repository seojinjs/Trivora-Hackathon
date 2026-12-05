import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = await mkdtemp(path.join(os.tmpdir(), 'echo-api-test-'));
const mock = http.createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  let output_text;
  if (body.instructions.includes('Extract organizational memory')) output_text = JSON.stringify({ summary: 'A documented authentication issue.', decisions: body.input.includes('approved') ? [{ title: 'Use session caching', reason: 'Repeated reads were slow.', status: 'Current', date: '2026-04-18' }] : [], meetingReport: body.input.includes('SOURCE TYPE: Meeting notes') ? { overview: 'The team reviewed the launch checklist.', actionItems: [{ task: 'Review launch checklist', owner: 'Sam', dueDate: '2026-12-10' }] } : null });
  else if (body.instructions.includes('Decide if an older organizational record')) output_text = JSON.stringify({ relevant: true, candidate: 'C1', title: 'Earlier login fix may help', summary: 'An older project documented a fix for repeated session lookups.', why: 'Both records mention repeated session lookups and latency.', kind: 'Historical match' });
  else output_text = 'The older report approved caching for repeated session lookups. [S1]';
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ output_text }));
});
await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
const mockPort = mock.address().port;
const appPort = 5188;
const app = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, NODE_ENV: 'production', PORT: String(appPort), SUPABASE_URL: '', SUPABASE_SECRET_KEY: '', ECHO_STORAGE_PATH: path.join(temp, 'memory.json'), ECHO_AUTH_PATH: path.join(temp, 'auth.json'), KNOT_FILES_PATH: path.join(temp, 'files'), ADAPTION_API_KEY: 'test-key', ADAPTION_API_URL: `http://127.0.0.1:${mockPort}/api/v1/responses` },
  stdio: 'pipe'
});
let logs = '';
app.stderr.on('data', chunk => { logs += chunk.toString(); });
const base = `http://127.0.0.1:${appPort}`;
let sessionCookie = '';
async function request(url, method = 'GET', body) {
  const response = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json', Cookie: sessionCookie }, body: body && JSON.stringify(body) });
  if (response.headers.get('set-cookie')) sessionCookie = response.headers.get('set-cookie').split(';')[0];
  const json = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(json)}`);
  return json;
}
async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { const result = await predicate(); if (result) return result; } catch { /* Server may still be starting */ }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${label}. ${logs}`);
}

try {
  await waitFor(() => request('/api/session'), 'server');
  assert.equal((await request('/api/session')).user, null);
  const owner = await request('/api/register', 'POST', { organization: 'Northstar', name: 'Owner', email: 'owner@northstar.test', password: 'secure-pass-123' });
  assert.equal(owner.user.role, 'admin');
  await request('/api/staff', 'POST', { name: 'Sam Staff', email: 'sam@northstar.test', password: 'staff-pass-123' });
  assert.equal((await request('/api/staff')).staff.length, 2);
  assert.equal((await request('/api/memory')).sources.length, 0);
  const oldText = await readFile(path.join(root, 'demo-data', '02-atlas-login-incident.md'), 'utf8');
  const newText = await readFile(path.join(root, 'demo-data', '05-orion-current-issue.md'), 'utf8');
  await request('/api/sources', 'POST', { title: 'Atlas report', project: 'Atlas', date: '2026-04-18', text: oldText });
  await request('/api/sources', 'POST', { title: 'Orion issue', project: 'Orion', date: '2026-10-26', text: newText });
  await waitFor(async () => { const memory = await request('/api/memory'); return memory.sources.every(source => source.status === 'ready') && memory.discoveries.length && memory.decisions.length && memory; }, 'AI processing');
  assert.ok((await request('/api/memory')).sources.every(source => source.uploadedBy === 'Owner' && source.channel === 'Web'));
  const answer = await request('/api/ask', 'POST', { question: 'Why was session caching used?' });
  assert.match(answer.text, /\[S1\]/);
  assert.equal(answer.citations.length, 1);
  assert.equal((await request('/api/memory')).sources.length, 2);
  await request('/api/sources', 'POST', { title: 'Launch sync', project: 'Northstar', type: 'Meeting notes', date: '2026-12-01', text: 'The team reviewed the launch checklist. Sam will review the checklist before December 10.' });
  await waitFor(async () => (await request('/api/memory')).sources.find(item => item.title === 'Launch sync')?.status === 'ready', 'meeting report');
  assert.equal((await request('/api/memory')).sources.find(item => item.title === 'Launch sync').meetingReport.actionItems[0].owner, 'Sam');
  const sourceId = (await request('/api/memory')).sources.find(item => item.title === 'Atlas report').id;
  const fileId = randomUUID();
  const fileDir = path.join(temp, 'files', owner.organization.id);
  await mkdir(fileDir, { recursive: true });
  await writeFile(path.join(fileDir, fileId), 'Private attachment');
  const storedMemory = JSON.parse(await readFile(path.join(temp, 'memory.json'), 'utf8'));
  storedMemory.sources.find(item => item.id === sourceId).attachment = { id: fileId, name: 'private.txt', mimeType: 'text/plain', size: 18 };
  await writeFile(path.join(temp, 'memory.json'), JSON.stringify(storedMemory));
  const fileResponse = await fetch(`${base}/api/sources/${sourceId}/attachment`, { headers: { Cookie: sessionCookie } });
  assert.equal(fileResponse.status, 200);
  assert.equal(await fileResponse.text(), 'Private attachment');
  const northstarCookie = sessionCookie;
  const second = await request('/api/register', 'POST', { organization: 'Another Team', name: 'Other Owner', email: 'owner@other.test', password: 'another-pass-123' });
  assert.notEqual(second.organization.id, owner.organization.id);
  assert.equal((await request('/api/memory')).sources.length, 0);
  assert.equal((await fetch(`${base}/api/sources/${sourceId}/attachment`, { headers: { Cookie: sessionCookie } })).status, 404);
  sessionCookie = northstarCookie;
  assert.equal((await request('/api/memory')).sources.length, 3);
  await request('/api/logout', 'POST');
  await request('/api/login', 'POST', { email: 'sam@northstar.test', password: 'staff-pass-123' });
  assert.equal((await request('/api/session')).user.role, 'staff');
  assert.equal((await request('/api/memory')).sources.length, 3);
  await assert.rejects(request('/api/staff', 'POST', { name: 'No', email: 'no@northstar.test', password: 'password1234' }), /403/);
  await request('/api/password', 'POST', { currentPassword: 'staff-pass-123', newPassword: 'new-staff-pass-123' });
  await assert.rejects(request('/api/login', 'POST', { email: 'sam@northstar.test', password: 'staff-pass-123' }), /401/);
  await request('/api/login', 'POST', { email: 'sam@northstar.test', password: 'new-staff-pass-123' });
  assert.equal((await request('/api/session')).user.email, 'sam@northstar.test');
  console.log('API integration test passed: staff login, organization isolation, upload, AI extraction, Radar, cited answer.');
} finally {
  app.kill();
  await new Promise(resolve => mock.close(resolve));
  await rm(temp, { recursive: true, force: true });
}
