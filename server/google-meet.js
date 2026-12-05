import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { getGoogle, setGoogle } from './auth.js';

const states = new Map();
const meetScope = 'https://www.googleapis.com/auth/meetings.space.readonly';
const driveScope = 'https://www.googleapis.com/auth/drive.meet.readonly';
const fullDriveScope = 'https://www.googleapis.com/auth/drive.readonly';
const scope = `${meetScope} ${driveScope}`;
const redirectUri = () => process.env.GOOGLE_REDIRECT_URI || `http://127.0.0.1:${process.env.PORT || 5173}/api/google/callback`;
export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_TOKEN_SECRET);
const key = () => createHash('sha256').update(process.env.GOOGLE_TOKEN_SECRET).digest();

function seal(value) {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const bytes = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), bytes].map(item => item.toString('base64url')).join('.');
}
function unseal(value) {
  const [iv, tag, bytes] = value.split('.').map(item => Buffer.from(item, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', key(), iv); cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(bytes), cipher.final()]).toString('utf8');
}
export function authorizationUrl(organizationId, userId, fullDrive = false, returnTo = 'integrations') {
  if (!googleConfigured()) throw Object.assign(new Error('Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_TOKEN_SECRET in .env.local first.'), { status: 503 });
  const state = randomBytes(24).toString('base64url');
  const requestedScope = fullDrive ? `${scope} ${fullDriveScope}` : scope;
  states.set(state, { organizationId, userId, requestedScope, returnTo: returnTo === 'drive' ? 'drive' : 'integrations', expires: Date.now() + 10 * 60000 });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'code', scope: requestedScope, access_type: 'offline', prompt: 'consent', state }).toString();
  return url.toString();
}
async function tokenRequest(parameters) {
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, ...parameters }) });
  const data = await response.json();
  if (!response.ok) throw new Error(`Google authorization failed: ${data.error_description || data.error || response.status}`);
  return data;
}
export async function completeAuthorization(state, code) {
  const pending = states.get(state); states.delete(state);
  if (!pending || pending.expires < Date.now() || !code) throw Object.assign(new Error('Google connection expired. Try connecting again.'), { status: 400 });
  const data = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() });
  if (!data.refresh_token) throw new Error('Google did not return a refresh token. Reconnect and approve offline access.');
  const previous = await getGoogle(pending.organizationId, pending.userId);
  const meetListingRefreshToken = pending.requestedScope.includes(fullDriveScope) ? previous?.meetListingRefreshToken || (previous?.scopes?.includes(driveScope) && !previous.scopes.includes(fullDriveScope) ? previous.refreshToken : null) : null;
  await setGoogle(pending.organizationId, pending.userId, { refreshToken: seal(data.refresh_token), meetListingRefreshToken, scopes: data.scope || pending.requestedScope, connectedAt: new Date().toISOString(), lastSyncAt: null, lastError: null });
  return { organizationId: pending.organizationId, userId: pending.userId, returnTo: pending.returnTo };
}
async function accessToken(organizationId, userId, meetListing = false) {
  const connection = await getGoogle(organizationId, userId);
  if (!connection) throw Object.assign(new Error('Connect Google in Connected apps first.'), { status: 400 });
  const encrypted = meetListing ? connection.meetListingRefreshToken : connection.refreshToken;
  if (!encrypted) return null;
  const data = await tokenRequest({ refresh_token: unseal(encrypted), grant_type: 'refresh_token' });
  return data.access_token;
}
export async function driveAccessToken(organizationId, userId) {
  const connection = await getGoogle(organizationId, userId);
  if (!connection) throw Object.assign(new Error('Connect Google in Connected apps first.'), { status: 400 });
  if (!connection.scopes?.split(/\s+/).includes(fullDriveScope)) throw Object.assign(new Error('Reconnect Google in Connected apps to enable Drive browsing.'), { status: 403 });
  return accessToken(organizationId, userId);
}
async function getJson(path, token, params = {}) {
  const url = new URL(`https://meet.googleapis.com/v2/${path}`);
  for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const data = await response.json();
  if (!response.ok) throw new Error(`Google Meet API: ${data.error?.message || response.status}`);
  return data;
}
async function pages(path, key, token, limit = 10) {
  const items = []; let next;
  for (let page = 0; page < limit; page++) {
    const data = await getJson(path, token, { pageSize: '100', pageToken: next });
    items.push(...(data[key] || [])); next = data.nextPageToken;
    if (!next) break;
  }
  return items;
}
async function driveMeetDocuments(token, knownIds, fullDriveAccess, narrowListingAvailable) {
  if (fullDriveAccess && !narrowListingAvailable) {
    const files = [], errors = [];
    for (const id of knownIds) {
      const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,createdTime,modifiedTime,mimeType`, { headers: { Authorization: `Bearer ${token}` } });
      const file = await response.json();
      if (!response.ok) { errors.push(`Google Drive metadata: ${file.error?.message || response.status}`); continue; }
      if (file.mimeType === 'application/vnd.google-apps.document') files.push(file);
    }
    return { files, errors };
  }
  const files = []; let next;
  for (let page = 0; page < 5; page++) {
    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.search = new URLSearchParams({ q: "mimeType = 'application/vnd.google-apps.document' and (name contains 'Transcript' or name contains 'Notes') and trashed = false", fields: 'nextPageToken,files(id,name,createdTime,modifiedTime)', pageSize: '100', ...(next ? { pageToken: next } : {}) }).toString();
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(`Google Drive API: ${data.error?.message || response.status}`);
    files.push(...(data.files || [])); next = data.nextPageToken;
    if (!next) break;
  }
  return { files, errors: [] };
}
async function exportTranscript(token, fileId) {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export`);
  url.searchParams.set('mimeType', 'text/plain');
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(`Google Drive export: ${data.error?.message || response.status}`); }
  return response.text();
}
export async function syncGoogleMeet(organizationId, userId, existingKeys, saveSource) {
  const result = { imported: 0, conferences: 0, meetTranscripts: 0, smartNotes: 0, driveDocuments: 0, alreadyImported: 0, waitingForText: 0, failedExports: 0, driveNeedsReconnect: false, driveError: null };
  try {
    const token = await accessToken(organizationId, userId);
    const conferences = await pages('conferenceRecords', 'conferenceRecords', token, 3);
    result.conferences = conferences.length;
    const knownMeetDocumentIds = new Set();
    for (const conference of conferences) {
      if (!conference.endTime || !/^conferenceRecords\/[^/]+$/.test(conference.name)) continue;
      const transcripts = await pages(`${conference.name}/transcripts`, 'transcripts', token, 2);
      for (const transcript of transcripts) {
        if (!/^conferenceRecords\/[^/]+\/transcripts\/[^/]+$/.test(transcript.name)) continue;
        result.meetTranscripts++;
        const driveKey = transcript.docsDestination?.document ? `drive:${transcript.docsDestination.document}` : null;
        if (transcript.docsDestination?.document) knownMeetDocumentIds.add(transcript.docsDestination.document);
        if (existingKeys.has(transcript.name) || (driveKey && existingKeys.has(driveKey))) { result.alreadyImported++; continue; }
        const entries = await pages(`${transcript.name}/entries`, 'transcriptEntries', token, 20);
        const text = entries.map(item => `[${item.startTime || conference.startTime}] ${item.participant || 'Speaker'}: ${item.text || ''}`).join('\n');
        if (text.trim().length < 20) { result.waitingForText++; continue; }
        if (await saveSource({ organizationId, createdBy: userId, channel: 'Google Meet', externalId: transcript.name, driveExternalId: driveKey, title: `Google Meet transcript · ${new Date(conference.startTime).toLocaleDateString('en-US')}`, project: 'Meetings', date: conference.startTime.slice(0, 10), type: 'Meeting notes', text: text.slice(0, 300000) }) !== false) result.imported++;
        existingKeys.add(transcript.name); if (driveKey) existingKeys.add(driveKey);
      }
      const notes = await pages(`${conference.name}/smartNotes`, 'smartNotes', token, 2);
      result.smartNotes += notes.length;
      for (const note of notes) if (note.docsDestination?.document) knownMeetDocumentIds.add(note.docsDestination.document);
    }
    const connection = await getGoogle(organizationId, userId);
    if (!connection?.scopes?.includes(driveScope) && !connection?.scopes?.includes(fullDriveScope)) result.driveNeedsReconnect = true;
    else {
      try {
        const fullDriveAccess = connection.scopes.includes(fullDriveScope);
        const narrowListingToken = fullDriveAccess && connection.meetListingRefreshToken ? await accessToken(organizationId, userId, true).catch(() => null) : null;
        const { files, errors } = await driveMeetDocuments(narrowListingToken || token, knownMeetDocumentIds, fullDriveAccess, Boolean(narrowListingToken));
        result.failedExports += errors.length;
        result.driveError ||= errors[0] || null;
        result.driveDocuments = files.length;
        for (const file of files) {
          const key = `drive:${file.id}`;
          if (existingKeys.has(key)) { result.alreadyImported++; continue; }
          try {
            const text = await exportTranscript(token, file.id);
            if (text.trim().length < 20) { result.waitingForText++; continue; }
            if (await saveSource({ organizationId, createdBy: userId, channel: 'Google Meet', externalId: key, title: file.name, project: 'Meetings', date: (file.createdTime || file.modifiedTime || new Date().toISOString()).slice(0, 10), type: 'Meeting notes', text: text.slice(0, 300000) }) !== false) result.imported++;
            existingKeys.add(key);
          } catch (error) { result.failedExports++; result.driveError ||= error.message; }
        }
      } catch (error) { result.driveError = error.message; }
    }
    if (connection) await setGoogle(organizationId, userId, { ...connection, lastSyncAt: new Date().toISOString(), lastError: result.driveError });
    return result;
  } catch (error) {
    const connection = await getGoogle(organizationId, userId);
    if (connection) await setGoogle(organizationId, userId, { ...connection, lastError: error.message });
    throw error;
  }
}
