import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scrypt = promisify(scryptCallback);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.ECHO_AUTH_PATH || path.join(root, 'storage', 'auth.json');
const empty = () => ({ organizations: [], users: [], sessions: [], google: [] });
let queue = Promise.resolve();
const emailOf = value => String(value || '').trim().toLowerCase();
const publicUser = user => ({ id: user.id, name: user.name, email: user.email, role: user.role, organizationId: user.organizationId });

async function read() {
  try { return { ...empty(), ...JSON.parse(await fs.readFile(file, 'utf8')) }; }
  catch (error) { if (error.code === 'ENOENT') return empty(); throw error; }
}
async function change(fn) {
  const next = queue.then(async () => {
    const state = await read();
    const result = await fn(state);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    await fs.writeFile(temp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    for (let attempt = 0; ; attempt++) {
      try { await fs.rename(temp, file); break; }
      catch (error) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 8) throw error;
        await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
      }
    }
    return result;
  });
  queue = next.catch(() => {});
  return next;
}
async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
async function verifyPassword(password, stored) {
  const [salt, hex] = String(stored).split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return timingSafeEqual(expected, actual);
}
function validateUser(name, email, password) {
  if (String(name || '').trim().length < 2 || !/^\S+@\S+\.\S+$/.test(emailOf(email)) || String(password || '').length < 10) throw Object.assign(new Error('Enter a name, valid email, and password of at least 10 characters.'), { status: 400 });
}
function createSession(state, user) {
  const token = randomBytes(32).toString('base64url');
  state.sessions = state.sessions.filter(item => item.expires > Date.now());
  state.sessions.push({ hash: createHash('sha256').update(token).digest('hex'), userId: user.id, expires: Date.now() + 7 * 86400000 });
  return { token, user: publicUser(user), organization: state.organizations.find(item => item.id === user.organizationId) };
}
export async function register({ organization, name, email, password }) {
  validateUser(name, email, password);
  if (String(organization || '').trim().length < 2) throw Object.assign(new Error('Enter an organization name.'), { status: 400 });
  const passwordHash = await hashPassword(password);
  return change(state => {
    if (state.users.some(item => item.email === emailOf(email))) throw Object.assign(new Error('Email already registered.'), { status: 409 });
    const org = { id: randomUUID(), name: String(organization).trim().slice(0, 100), createdAt: new Date().toISOString() };
    const user = { id: randomUUID(), organizationId: org.id, name: String(name).trim().slice(0, 100), email: emailOf(email), role: 'admin', passwordHash };
    const first = state.organizations.length === 0;
    state.organizations.push(org); state.users.push(user);
    return { ...createSession(state, user), first };
  });
}
export async function login({ email, password }) {
  const state = await read();
  const user = state.users.find(item => item.email === emailOf(email));
  if (!user || !(await verifyPassword(String(password || ''), user.passwordHash))) throw Object.assign(new Error('Incorrect email or password.'), { status: 401 });
  return change(current => createSession(current, current.users.find(item => item.id === user.id)));
}
export async function sessionFromRequest(request) {
  const token = /(?:^|;\s*)echo_session=([^;]+)/.exec(request.headers.cookie || '')?.[1];
  if (!token) return null;
  const state = await read();
  const hash = createHash('sha256').update(token).digest('hex');
  const session = state.sessions.find(item => item.hash === hash && item.expires > Date.now());
  const user = state.users.find(item => item.id === session?.userId);
  return user ? { user: publicUser(user), organization: state.organizations.find(item => item.id === user.organizationId) } : null;
}
export async function logout(request) {
  const token = /(?:^|;\s*)echo_session=([^;]+)/.exec(request.headers.cookie || '')?.[1];
  if (token) await change(state => { state.sessions = state.sessions.filter(item => item.hash !== createHash('sha256').update(token).digest('hex')); });
}
export async function listStaff(organizationId) { return (await read()).users.filter(item => item.organizationId === organizationId).map(publicUser); }
export async function addStaff(organizationId, { name, email, password }) {
  validateUser(name, email, password);
  const passwordHash = await hashPassword(password);
  return change(state => {
    if (state.users.some(item => item.email === emailOf(email))) throw Object.assign(new Error('Email already registered.'), { status: 409 });
    const user = { id: randomUUID(), organizationId, name: String(name).trim().slice(0, 100), email: emailOf(email), role: 'staff', passwordHash };
    state.users.push(user); return publicUser(user);
  });
}
export async function changePassword(userId, currentPassword, newPassword) {
  if (String(newPassword || '').length < 10) throw Object.assign(new Error('New password must be at least 10 characters.'), { status: 400 });
  const state = await read();
  const user = state.users.find(item => item.id === userId);
  if (!user || !(await verifyPassword(String(currentPassword || ''), user.passwordHash))) throw Object.assign(new Error('Current password is incorrect.'), { status: 400 });
  const passwordHash = await hashPassword(newPassword);
  await change(current => { const account = current.users.find(item => item.id === userId); account.passwordHash = passwordHash; current.sessions = current.sessions.filter(item => item.userId !== userId); });
}
function googleOwner(state, connection) { return connection.userId || state.users.find(item => item.organizationId === connection.organizationId && item.role === 'admin')?.id; }
export async function getGoogle(organizationId, userId) { const state = await read(); const connection = state.google.find(item => item.organizationId === organizationId && googleOwner(state, item) === userId); return connection ? { ...connection, userId } : null; }
export async function setGoogle(organizationId, userId, connection) { return change(state => { state.google = state.google.filter(item => !(item.organizationId === organizationId && googleOwner(state, item) === userId)); if (connection) state.google.push({ ...connection, organizationId, userId }); }); }
export async function googleAccounts() { const state = await read(); return state.google.map(item => ({ organizationId: item.organizationId, userId: googleOwner(state, item) })).filter(item => item.userId); }
export async function googleConnectionCount(organizationId) { return (await googleAccounts()).filter(item => item.organizationId === organizationId).length; }
