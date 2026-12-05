import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const temp = await mkdtemp(path.join(os.tmpdir(), 'knot-drive-test-'));
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;
process.env.ECHO_AUTH_PATH = path.join(temp, 'auth.json');
process.env.GOOGLE_CLIENT_ID = 'test-client';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
process.env.GOOGLE_TOKEN_SECRET = 'drive-test-encryption-key';
const { authorizationUrl, completeAuthorization } = await import('../server/google-meet.js');
const { importGoogleDriveFiles, listGoogleDriveFiles } = await import('../server/google-drive.js');
const originalFetch = globalThis.fetch;
const queries = [];
function samplePdf() {
  const parts = ['%PDF-1.4\n']; const offsets = [0];
  const add = (number, content) => { offsets[number] = Buffer.byteLength(parts.join('')); parts.push(`${number} 0 obj\n${content}\nendobj\n`); };
  const stream = 'BT /F1 16 Tf 50 100 Td (Drive PDF report confirms the release plan.) Tj ET';
  add(1, '<< /Type /Catalog /Pages 2 0 R >>');
  add(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 700 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  add(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  add(5, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  const xref = Buffer.byteLength(parts.join(''));
  parts.push('xref\n0 6\n0000000000 65535 f \n');
  for (let number = 1; number <= 5; number++) parts.push(`${String(offsets[number]).padStart(10, '0')} 00000 n \n`);
  parts.push(`trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF`);
  return Buffer.from(parts.join(''));
}
globalThis.fetch = async input => {
  const url = new URL(input);
  if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'short-lived-token', refresh_token: 'private-refresh-token' });
  if (url.pathname === '/drive/v3/files') {
    queries.push(url.searchParams.get('q'));
    if (url.searchParams.get('pageToken')) return Response.json({ files: [{ id: 'file-1', name: 'Status.txt', mimeType: 'text/plain' }] });
    return Response.json({ nextPageToken: 'next-page', files: [
      { id: 'doc-1', name: 'Team plan', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-12-01T10:00:00Z' },
      { id: 'folder-1', name: 'Projects', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'image-1', name: 'Photo.png', mimeType: 'image/png' }
    ] });
  }
  if (url.pathname === '/drive/v3/files/doc-1' && url.searchParams.get('fields')) return Response.json({ id: 'doc-1', name: 'Team plan', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-12-01T10:00:00Z' });
  if (url.pathname === '/drive/v3/files/file-1' && url.searchParams.get('fields')) return Response.json({ id: 'file-1', name: 'Status.txt', mimeType: 'text/plain' });
  if (url.pathname === '/drive/v3/files/pdf-1' && url.searchParams.get('fields')) return Response.json({ id: 'pdf-1', name: 'Release.pdf', mimeType: 'application/pdf' });
  if (url.pathname === '/drive/v3/files/image-1') return Response.json({ id: 'image-1', name: 'Photo.png', mimeType: 'image/png' });
  if (url.pathname === '/drive/v3/files/doc-1/export') return new Response('The team decided to review the migration plan before Friday.');
  if (url.pathname === '/drive/v3/files/file-1' && url.searchParams.get('alt') === 'media') return new Response('The implementation is complete and the team has reviewed it.');
  if (url.pathname === '/drive/v3/files/pdf-1' && url.searchParams.get('alt') === 'media') return new Response(samplePdf());
  throw new Error(`Unexpected Google request: ${url}`);
};

try {
  const broad = new URL(authorizationUrl('org-1', 'user-1', true, 'drive'));
  assert.match(broad.searchParams.get('scope'), /auth\/drive\.readonly/);
  assert.match(broad.searchParams.get('scope'), /meetings\.space\.readonly/);
  assert.equal((await completeAuthorization(broad.searchParams.get('state'), 'code')).returnTo, 'drive');
  const root = await listGoogleDriveFiles('org-1', 'user-1');
  assert.equal(root.files[0].name, 'Projects');
  assert.equal(root.files.find(file => file.name === 'Team plan').supported, true);
  assert.equal(root.files.find(file => file.name === 'Photo.png').supported, false);
  assert.equal(root.nextPageToken, 'next-page');
  assert.match(queries[0], /'root' in parents/);
  await listGoogleDriveFiles('org-1', 'user-1', { folder: 'shared', search: "O'Reilly" });
  assert.match(queries[1], /sharedWithMe/);
  assert.match(queries[1], /O\\'Reilly/);
  assert.equal((await listGoogleDriveFiles('org-1', 'user-1', { pageToken: 'next-page' })).files[0].name, 'Status.txt');
  const saved = new Set(); const sources = [];
  const save = async item => { if (saved.has(item.externalId)) return false; saved.add(item.externalId); sources.push(item); return true; };
  const first = await importGoogleDriveFiles('org-1', 'user-1', ['doc-1', 'file-1', 'pdf-1', 'image-1'], save);
  assert.equal(first.imported, 3);
  assert.equal(first.failed.length, 1);
  assert.equal(sources[0].externalId, 'drive:doc-1');
  assert.equal(sources[0].organizationId, 'org-1');
  assert.equal(sources[0].createdBy, 'user-1');
  assert.equal(sources[0].channel, 'Google Drive');
  assert.match(sources[0].text, /migration plan/);
  assert.match(sources.find(item => item.externalId === 'drive:pdf-1').text, /release plan/);
  assert.equal((await importGoogleDriveFiles('org-1', 'user-1', ['doc-1'], save)).alreadyImported, 1);
  await assert.rejects(() => importGoogleDriveFiles('org-1', 'user-1', ['bad/id'], save), /Select between/);
  const narrow = new URL(authorizationUrl('org-2', 'user-2'));
  await completeAuthorization(narrow.searchParams.get('state'), 'code');
  await assert.rejects(() => listGoogleDriveFiles('org-2', 'user-2'), /Reconnect Google/);
  console.log('Google Drive connector test passed: browse, search, explicit import, deduplication, and scope checks.');
} finally {
  globalThis.fetch = originalFetch;
  await rm(temp, { recursive: true, force: true });
}
