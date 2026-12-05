import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const temp = await mkdtemp(path.join(os.tmpdir(), 'knot-whatsapp-test-'));
const previousFetch = globalThis.fetch;
const saved = Object.fromEntries(['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'ECHO_AUTH_PATH', 'ECHO_STORAGE_PATH', 'KNOT_FILES_PATH', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_TOKEN_SECRET', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_ORGANIZATION_ID', 'ADAPTION_API_KEY', 'ADAPTION_API_URL'].map(key => [key, process.env[key]]));
Object.assign(process.env, {
  SUPABASE_URL: '', SUPABASE_SECRET_KEY: '',
  ECHO_AUTH_PATH: path.join(temp, 'auth.json'), ECHO_STORAGE_PATH: path.join(temp, 'memory.json'), KNOT_FILES_PATH: path.join(temp, 'files'),
  WHATSAPP_APP_SECRET: 'test-meta-app-secret', WHATSAPP_VERIFY_TOKEN: 'test-verify-token', WHATSAPP_TOKEN_SECRET: 'test-whatsapp-token-secret-at-least-32-chars',
  WHATSAPP_PHONE_NUMBER_ID: '12345678901', WHATSAPP_ACCESS_TOKEN: 'test-system-user-access-token-123456789',
  ADAPTION_API_KEY: 'test-model-key', ADAPTION_API_URL: 'https://adaption.test/api/v1/responses'
});
const outbound = [];
const textReplies = () => outbound.filter(item => item.type === 'text');
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.host === 'adaption.test') return new Response(JSON.stringify({ output_text: JSON.parse(options.body).instructions.includes('No relevant workspace document') ? 'A server is a computer that provides services to other devices.' : 'The team approved session caching. [S1]' }), { status: 200 });
  if (url.host === 'lookaside.fbsbx.com') return url.pathname === '/test-image' ? new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { status: 200, headers: { 'content-type': 'image/jpeg' } }) : new Response('The staff approved a new launch checklist for the team.', { status: 200, headers: { 'content-type': 'text/plain' } });
  assert.equal(url.host, 'graph.facebook.com');
  assert.equal(options.headers.Authorization, 'Bearer test-system-user-access-token-123456789');
  if (options.method === 'POST') {
    outbound.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.reply' }] }), { status: 200 });
  }
  if (url.pathname.endsWith('/9876543210123')) return new Response(JSON.stringify({ url: 'https://lookaside.fbsbx.com/test-file', mime_type: 'text/plain', file_size: 53 }), { status: 200 });
  if (url.pathname.endsWith('/9876543210124')) return new Response(JSON.stringify({ url: 'https://lookaside.fbsbx.com/test-image', mime_type: 'image/jpeg', file_size: 4 }), { status: 200 });
  return new Response(JSON.stringify({ id: '12345678901', display_phone_number: '+1 555 100 0000', verified_name: 'KNOT Test' }), { status: 200 });
};

try {
  const { addStaff, register } = await import('../server/auth.js');
  const { mutateMemory, readMemory } = await import('../server/memory.js');
  const { getAttachment } = await import('../server/file-store.js');
  const { createWhatsAppLinkCode, handleWhatsAppWebhook, processWhatsAppWebhook, verifyWhatsAppSignature, whatsappStatus } = await import('../server/whatsapp.js');
  const owner = await register({ organization: 'Team A', name: 'Owner', email: 'owner@team-a.test', password: 'secure-password-123' });
  const staff = await addStaff(owner.organization.id, { name: 'Staff', email: 'staff@team-a.test', password: 'secure-password-789' });
  const secondStaff = await addStaff(owner.organization.id, { name: 'Second', email: 'second@team-a.test', password: 'secure-password-234' });
  const other = await register({ organization: 'Team B', name: 'Other', email: 'owner@team-b.test', password: 'secure-password-456' });
  process.env.WHATSAPP_ORGANIZATION_ID = owner.organization.id;
  const connection = await whatsappStatus(owner.organization.id, owner.user.id);
  assert.equal(connection.connected, true);
  assert.equal(connection.linked, false);
  assert.equal(connection.chatReady, true);
  assert.equal((await whatsappStatus(other.organization.id, other.user.id)).connected, false);
  assert.doesNotMatch(await readFile(process.env.ECHO_AUTH_PATH, 'utf8'), /test-system-user-access-token-123456789/);
  const { code, url } = await createWhatsAppLinkCode(owner.organization.id, staff.id);
  assert.equal(url, `https://wa.me/15551000000?text=${encodeURIComponent(`LINK ${code}`)}`);
  await assert.rejects(createWhatsAppLinkCode(other.organization.id, other.user.id), /not configured for this workspace/);
  const payload = (id, from, body) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '12345678901' }, contacts: [{ wa_id: from, profile: { name: 'Staff WhatsApp' } }], messages: [{ id, from, type: 'text', text: { body } }] } }] }] });
  const signed = Buffer.from(JSON.stringify(payload('wamid.AAAAAAAAAAAA', '15551234567', `LINK ${code}`)));
  const signature = `sha256=${createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(signed).digest('hex')}`;
  assert.equal(verifyWhatsAppSignature(signed, signature), true);
  assert.equal(verifyWhatsAppSignature(signed, 'sha256=' + '0'.repeat(64)), false);
  const verification = { status: null, body: null, writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
  await handleWhatsAppWebhook({ method: 'GET' }, verification, new URL('https://example.test/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=123456'));
  assert.equal(verification.status, 200);
  assert.equal(verification.body, '123456');
  const invalidVerification = { status: null, writeHead(status) { this.status = status; }, end() {} };
  await handleWhatsAppWebhook({ method: 'GET' }, invalidVerification, new URL('https://example.test/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123456'));
  assert.equal(invalidVerification.status, 403);
  await processWhatsAppWebhook(JSON.parse(signed.toString()));
  const staffStatus = await whatsappStatus(owner.organization.id, staff.id);
  assert.equal(staffStatus.linked, true);
  assert.equal(staffStatus.linkedName, 'Staff WhatsApp');
  assert.equal(staffStatus.linkedNumber, '•••• 4567');
  assert.ok(staffStatus.linkedAt);
  assert.equal('verifiedName' in staffStatus, false);
  assert.equal('displayPhoneNumber' in staffStatus, false);
  assert.equal((await whatsappStatus(owner.organization.id, owner.user.id)).linked, false);
  assert.equal(textReplies().length, 1);
  assert.equal(outbound[0].status, 'read');
  await processWhatsAppWebhook(JSON.parse(signed.toString()));
  assert.equal(textReplies().length, 1, 'duplicate delivery must not send twice');
  await processWhatsAppWebhook(payload('wamid.HHHHHHHHHHHH', '15559999999', `LINK ${code}`));
  assert.equal(textReplies().length, 1, 'a used link code must not link a second chat');
  const secondCode = await createWhatsAppLinkCode(owner.organization.id, secondStaff.id);
  await processWhatsAppWebhook(payload('wamid.GGGGGGGGGGGG', '15557654321', `LINK ${secondCode.code}`));
  assert.equal((await whatsappStatus(owner.organization.id, secondStaff.id)).linked, true);
  await mutateMemory(memory => {
    memory.sources.push({ id: 'a', organizationId: owner.organization.id, title: 'Atlas decision', project: 'Atlas', date: '2026-10-01', status: 'ready', text: 'The team approved session caching to reduce repeated reads.' });
    memory.sources.push({ id: 'b', organizationId: other.organization.id, title: 'Private Team B report', project: 'B', date: '2026-11-01', status: 'ready', text: 'Private unrelated report.' });
    memory.decisions.push({ id: 'd', sourceId: 'a', title: 'Use session caching', date: '2026-10-01' });
  });
  await processWhatsAppWebhook(payload('wamid.BBBBBBBBBBBB', '15559999999', '/recent'));
  assert.equal(textReplies().length, 2, 'unlinked senders must not receive workspace data');
  await processWhatsAppWebhook(payload('wamid.CCCCCCCCCCCC', '15551234567', '/recent'));
  assert.match(textReplies().at(-1).text.body, /Atlas decision/);
  assert.doesNotMatch(textReplies().at(-1).text.body, /Private Team B/);
  await processWhatsAppWebhook(payload('wamid.DDDDDDDDDDDD', '15551234567', '/decisions'));
  assert.match(textReplies().at(-1).text.body, /Use session caching/);
  await processWhatsAppWebhook(payload('wamid.EEEEEEEEEEEE', '15551234567', 'Why session caching?'));
  assert.match(textReplies().at(-1).text.body, /\[S1\] Atlas decision/);
  await processWhatsAppWebhook(payload('wamid.LLLLLLLLLLLL', '15551234567', 'What is a server?'));
  assert.match(textReplies().at(-1).text.body, /computer that provides services/);
  await processWhatsAppWebhook(payload('wamid.IIIIIIIIIIII', '15551234567', '/help'));
  assert.match(textReplies().at(-1).text.body, /\/recent/);
  await processWhatsAppWebhook(payload('wamid.JJJJJJJJJJJJ', '15551234567', '/status'));
  assert.match(textReplies().at(-1).text.body, /Linked as Staff/);
  const saveSource = async item => { await mutateMemory(memory => { memory.sources.push({ id: randomUUID(), ...item, status: item.indexed ? 'ready' : 'unindexed' }); }); return true; };
  const filePayload = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '12345678901' }, messages: [{ id: 'wamid.KKKKKKKKKKKK', from: '15551234567', type: 'document', document: { id: '9876543210123', filename: 'launch.txt', mime_type: 'text/plain' } }] } }] }] };
  await processWhatsAppWebhook(filePayload, saveSource);
  const uploaded = (await readMemory()).sources.find(item => item.title === 'launch.txt');
  assert.equal(uploaded.createdBy, staff.id);
  assert.equal(uploaded.channel, 'WhatsApp');
  assert.match((await getAttachment(owner.organization.id, uploaded.attachment.id)).toString(), /launch checklist/);
  assert.match(textReplies().at(-1).text.body, /Saved/);
  const imagePayload = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '12345678901' }, messages: [{ id: 'wamid.MMMMMMMMMMMM', from: '15551234567', type: 'image', image: { id: '9876543210124', mime_type: 'image/jpeg' } }] } }] }] };
  await processWhatsAppWebhook(imagePayload, saveSource);
  const image = (await readMemory()).sources.find(item => item.type === 'WhatsApp image');
  assert.equal(image.status, 'unindexed');
  assert.equal((await getAttachment(owner.organization.id, image.attachment.id)).length, 4);
  const replacement = await createWhatsAppLinkCode(owner.organization.id, staff.id);
  await processWhatsAppWebhook(payload('wamid.NNNNNNNNNNNN', '15551112222', `LINK ${replacement.code}`));
  assert.equal((await whatsappStatus(owner.organization.id, staff.id)).linkedNumber, '•••• 2222');
  const repliesBeforeOldSender = textReplies().length;
  await processWhatsAppWebhook(payload('wamid.OOOOOOOOOOOO', '15551234567', '/status'));
  assert.equal(textReplies().length, repliesBeforeOldSender, 'the previous personal number must lose access after relinking');
  await processWhatsAppWebhook(payload('wamid.FFFFFFFFFFFF', '15551112222', '/unlink'));
  assert.equal((await whatsappStatus(owner.organization.id, staff.id)).linked, false);
  assert.equal((await whatsappStatus(owner.organization.id, staff.id)).linkedNumber, null);
  assert.equal((await whatsappStatus(owner.organization.id, secondStaff.id)).linked, true);
  assert.equal((await whatsappStatus(owner.organization.id, owner.user.id)).connected, true);
  console.log('WhatsApp connector test passed: automatic setup, personal chat links, server-only token, signed webhook, one-time linking, AI citations, and organization isolation.');
} finally {
  globalThis.fetch = previousFetch;
  for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  await rm(temp, { recursive: true, force: true });
}
