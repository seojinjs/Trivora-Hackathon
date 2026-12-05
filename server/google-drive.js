import { driveAccessToken } from './google-meet.js';

const base = 'https://www.googleapis.com/drive/v3/files';
const folderMime = 'application/vnd.google-apps.folder';
const documentMime = 'application/vnd.google-apps.document';
const sheetMime = 'application/vnd.google-apps.spreadsheet';
const slidesMime = 'application/vnd.google-apps.presentation';
const maxTextBytes = 1024 * 1024;
const maxPdfBytes = 8 * 1024 * 1024;

const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(id);
const driveError = (message, status = 400) => Object.assign(new Error(message), { status });
const escapeQuery = text => text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export function supportedDriveFile(file) {
  const mime = file.mimeType || '';
  const name = (file.name || '').toLowerCase();
  return [documentMime, sheetMime, slidesMime, 'application/pdf', 'application/json'].includes(mime)
    || mime.startsWith('text/') || /\.(txt|md|markdown|csv|tsv|json|pdf)$/.test(name);
}

async function googleResponse(url, token) {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw driveError(`Google Drive: ${data.error?.message || response.status}`, response.status === 403 ? 403 : 502);
  }
  return response;
}

async function googleJson(url, token) { return (await googleResponse(url, token)).json(); }

async function limitedBytes(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) throw driveError('This file is too large to import.');
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > limit) throw driveError('This file is too large to import.');
    return bytes;
  }
  const chunks = []; let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { await reader.cancel(); throw driveError('This file is too large to import.'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

async function pdfText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise;
  try {
    const pages = [];
    for (let number = 1; number <= Math.min(pdf.numPages, 40); number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => item.str || '').join(' '));
    }
    return pages.join('\n\n');
  } finally { await pdf.destroy(); }
}

async function fileText(file, token) {
  const mime = file.mimeType;
  const isPdf = mime === 'application/pdf' || file.name?.toLowerCase().endsWith('.pdf');
  const exportMime = mime === documentMime || mime === slidesMime ? 'text/plain' : mime === sheetMime ? 'text/csv' : null;
  const url = new URL(`${base}/${encodeURIComponent(file.id)}${exportMime ? '/export' : ''}`);
  if (exportMime) url.searchParams.set('mimeType', exportMime);
  else url.searchParams.set('alt', 'media');
  const response = await googleResponse(url, token);
  const bytes = await limitedBytes(response, isPdf ? maxPdfBytes : maxTextBytes);
  return isPdf ? pdfText(bytes) : new TextDecoder().decode(bytes);
}

export async function listGoogleDriveFiles(organizationId, userId, options = {}) {
  const folder = options.folder || 'root';
  if (!validId(folder)) throw driveError('Invalid Drive folder.');
  const search = String(options.search || '').trim().slice(0, 80);
  const pageToken = String(options.pageToken || '').slice(0, 1000);
  const token = await driveAccessToken(organizationId, userId);
  const url = new URL(base);
  const terms = [folder === 'shared' ? 'sharedWithMe' : `'${folder}' in parents`, 'trashed = false'];
  if (search) terms.push(`name contains '${escapeQuery(search)}'`);
  url.search = new URLSearchParams({ q: terms.join(' and '), pageSize: '100', orderBy: 'name_natural', fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,size,webViewLink,capabilities(canDownload))', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(pageToken ? { pageToken } : {}) }).toString();
  const data = await googleJson(url, token);
  const files = (data.files || []).map(file => ({ id: file.id, name: file.name, mimeType: file.mimeType, modifiedTime: file.modifiedTime, size: file.size, webViewLink: file.webViewLink, folder: file.mimeType === folderMime, supported: supportedDriveFile(file) && file.capabilities?.canDownload !== false }));
  files.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
  return { files, nextPageToken: data.nextPageToken || null };
}

export async function importGoogleDriveFiles(organizationId, userId, fileIds, saveSource) {
  if (!Array.isArray(fileIds) || !fileIds.length || fileIds.length > 10 || fileIds.some(id => !validId(id))) throw driveError('Select between 1 and 10 Drive files.');
  const token = await driveAccessToken(organizationId, userId);
  const result = { imported: 0, alreadyImported: 0, failed: [] };
  for (const id of new Set(fileIds)) {
    try {
      const url = new URL(`${base}/${encodeURIComponent(id)}`);
      url.search = new URLSearchParams({ fields: 'id,name,mimeType,modifiedTime,size,capabilities(canDownload)', supportsAllDrives: 'true' }).toString();
      const file = await googleJson(url, token);
      if (!supportedDriveFile(file) || file.capabilities?.canDownload === false) throw driveError('This file type cannot be imported.');
      const isPdf = file.mimeType === 'application/pdf' || file.name?.toLowerCase().endsWith('.pdf');
      if (Number(file.size) > (isPdf ? maxPdfBytes : maxTextBytes)) throw driveError('This file is too large to import.');
      const text = (await fileText(file, token)).trim();
      if (text.length < 20) throw driveError('No readable text found in this file.');
      if (text.length > 300000) throw driveError('Extracted text exceeds the 300 KB limit.');
      const type = file.mimeType === sheetMime ? 'Google Sheet' : file.mimeType === slidesMime ? 'Google Slides' : file.mimeType === documentMime ? 'Google Doc' : file.mimeType === 'application/pdf' ? 'PDF' : 'Drive file';
      const saved = await saveSource({ organizationId, createdBy: userId, channel: 'Google Drive', externalId: `drive:${id}`, title: String(file.name || 'Untitled Drive file').slice(0, 200), project: 'Drive imports', date: (file.modifiedTime || new Date().toISOString()).slice(0, 10), type, text });
      if (saved) result.imported++; else result.alreadyImported++;
    } catch (error) { result.failed.push({ id, error: error.message }); }
  }
  return result;
}
