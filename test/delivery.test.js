import test from 'node:test';
import assert from 'node:assert/strict';
import * as modules from 'node:module';
import path from 'node:path';

const loader = new URL('../test-support/delivery-loader.mjs', import.meta.url);
if (modules.registerHooks) modules.registerHooks({ resolve: (await import(loader)).resolve });
else modules.register(loader);
const { fixture } = await import('../test-support/bot.js');
const { network, phone, lid, linked, group } = await import('../test-support/delivery-peer.js');
const { createOutboundRetryCache } = await import('../lib/outbound-retry.js');
const { openSession } = await import('../lib/session.js');
const { decodeMessageNode, getBinaryNodeChild, getBinaryNodeChildren, proto } = await import('@whiskeysockets/baileys');

test('an ordinary PN send and a .menu reply decrypt locally; only the reply quotes the incoming command', async t => {
  const f = await fixture(t), n = network();
  const command = f.incoming('.menu', phone, phone);
  await f.runtime.message(n.sock, command);
  assert.equal(n.sent.length, 1);
  const reply = (await n.decrypt(n.sent[0], phone)).extendedTextMessage;
  assert.match(reply.text, /Bot WA · Menu/); assert.equal(reply.contextInfo.stanzaId, command.key.id);
  assert.equal(reply.contextInfo.participant, phone); assert.equal(reply.contextInfo.quotedMessage.conversation, '.menu');
  await n.sock.sendMessage(phone, { text: reply.text });
  const ordinary = (await n.decrypt(n.sent[1], phone)).extendedTextMessage;
  assert.equal(ordinary.text, reply.text); assert.equal(ordinary.contextInfo, null);
  assert.notEqual(n.sent[0].attrs.id, n.sent[1].attrs.id); assert.equal(n.sent[0].attrs.to, n.sent[1].attrs.to);
});

test('a LID-addressed command fans out to the recipient and to the bot phone with an unqualified own LID', async t => {
  const f = await fixture(t), n = network();
  const msg = f.incoming('.ping', lid, lid);
  await f.runtime.message(n.sock, msg);
  assert.equal(n.sent.length, 1);
  assert.equal(n.sent[0].attrs.to, lid);
  const peer = await n.decrypt(n.sent[0], lid), own = await n.decrypt(n.sent[0], '999@lid');
  assert.equal(peer.extendedTextMessage.text, 'Pong!');
  assert.equal(own.deviceSentMessage.destinationJid, lid);
  assert.equal(own.deviceSentMessage.message.extendedTextMessage.contextInfo.stanzaId, msg.key.id);
});

test('a phone command in Message yourself gets one decryptable reply and bot echoes never run as commands', async t => {
  const f = await fixture(t), n = network(f.runtime.socketOptions);
  const self = '99@s.whatsapp.net', selfLid = '999@lid';
  const own = (text, jid, key = {}) => f.incoming(text, self, jid, { fromMe: true, ...key });
  const command = own('.ping', selfLid);
  const receive = (type, ...messages) => f.runtime.upsert(n.sock, { type, messages });

  await receive('append', command);
  await receive('notify', own('halo', phone, { senderLid: selfLid }), own('.ping', group), own('.ping', 'status@broadcast'));
  assert.equal(n.sent.length, 0);
  await receive('notify', command, { ...command, key: { ...command.key, remoteJid: self } });
  assert.equal(n.sent.length, 1);
  const destinations = getBinaryNodeChildren(getBinaryNodeChild(n.sent[0], 'participants'), 'to').map(node => node.attrs.jid);
  assert.deepEqual(destinations.sort(), [selfLid, '999:3@lid'].sort());
  const reply = (await n.decrypt(n.sent[0], selfLid)).deviceSentMessage;
  assert.equal(reply.destinationJid, selfLid);
  assert.equal(reply.message.extendedTextMessage.text, 'Pong!');
  assert.equal(reply.message.extendedTextMessage.contextInfo.stanzaId, command.key.id);

  // A keyword response that starts with a command must not trigger that command on echo.
  await receive('notify', own('.autoreply add coba | .ping', selfLid));
  await receive('notify', own('coba', self));
  assert.equal(n.sent.length, 3);
  const outgoing = n.sent.at(-1);
  const { message } = (await n.decrypt(outgoing, self)).deviceSentMessage;
  assert.equal(message.extendedTextMessage.text, '.ping');
  await receive('notify', own(message, selfLid, { id: outgoing.attrs.id }));
  assert.equal(n.sent.length, 3);
});

test('commands synced from the linked phone reply in the contact DM or (You) according to their destination', async t => {
  const f = await fixture(t), n = network({ ...f.runtime.socketOptions, emitOwnEvents: false });
  const self = '99@s.whatsapp.net';
  const other = decodeMessageNode({ attrs: { from: '99@lid', id: 'peer', t: '1' } }, self, n.sock.user.lid);
  assert.equal(other.fullMessage.key.fromMe, false);
  // Establish a Signal session between the bot device and its primary phone.
  await n.sock.sendMessage(self, { text: 'setup' });
  await n.decrypt(n.sent[0], self);
  for (const [jid, text, attrs] of [[phone, '.menu', { recipient: phone }], [lid, '!ping', { offline: '1' }], [self, '.ping', {}]]) {
    const id = `phone-${n.sent.length}`, before = n.sent.length;
    const event = await n.receivePhoneCopy(jid, text, { ...attrs, id, t: String(f.now() / 1000) });
    const [msg] = event.messages;
    assert.equal(msg.key.fromMe, true); assert.equal(msg.key.remoteJid, jid);
    await f.runtime.upsert(n.sock, event);
    const duplicateJid = jid === phone ? lid : jid;
    await f.runtime.upsert(n.sock, { type: 'notify', messages: [{ ...msg, key: { ...msg.key, remoteJid: duplicateJid } }] });
    assert.equal(n.sent.length, before + 1);
    const stanza = n.sent.at(-1);
    assert.equal(stanza.attrs.to, jid);
    const delivered = await n.decrypt(stanza, jid);
    const reply = (delivered.deviceSentMessage?.message || delivered).extendedTextMessage;
    assert.match(reply.text, text === '.menu' ? /Bot WA · Menu/ : /^Pong!$/);
    assert.equal(reply.contextInfo.stanzaId, id);
  }
});

test('a preceding DM does not prevent a group command reply distributing its sender key to the recipient phone', async t => {
  const f = await fixture(t), n = network();
  await n.sock.sendMessage(phone, { text: 'ordinary message' });
  await n.decrypt(n.sent[0], phone);
  await f.runtime.message(n.sock, f.incoming('.ping', phone, group));
  assert.equal(n.sent.length, 2);
  assert.equal((await n.decryptGroup(n.sent[1])).extendedTextMessage.text, 'Pong!');
});

test('upstream default acknowledges a recipient retry but does not resend the command response', async t => {
  const f = await fixture(t), n = network();
  await f.runtime.message(n.sock, f.incoming('.menu', phone, phone));
  await n.retry(n.sent[0].attrs.id, linked);
  assert.equal(n.sent.length, 1);
});

test('a replacement recipient device that cannot decrypt .menu recovers the exact quoted response from a real retry receipt', async t => {
  const f = await fixture(t), cache = createOutboundRetryCache(), n = network({ ...cache.socketOptions, emitOwnEvents: false });
  await n.sock.sendMessage(phone, { text: 'ordinary message' });
  assert.equal((await n.decrypt(n.sent[0], linked)).extendedTextMessage.text, 'ordinary message');
  n.replaceCompanion();
  const command = f.incoming('.menu', phone, phone);
  await f.runtime.message(n.sock, command);
  const original = n.sent[1], id = original.attrs.id;
  await assert.rejects(n.decrypt(original, linked));
  const onPrimary = await n.decrypt(original, phone);
  await n.retry(id, linked);
  assert.equal(n.sent.length, 3);
  const resend = n.sent[2];
  assert.equal(resend.attrs.id, id); assert.equal(resend.attrs.to, linked); assert.equal(resend.attrs.device_fanout, 'false');
  const recovered = await n.decrypt(resend, linked);
  assert.equal(recovered.extendedTextMessage.contextInfo.stanzaId, command.key.id);
  assert.ok(proto.Message.encode(onPrimary).finish().equals(proto.Message.encode(recovered).finish()));
  assert.equal(f.records.filter(r => r.event === 'command.done').length, 1);
});

test('an own-LID companion retry for a PN chat gets a deviceSentMessage addressed to the original conversation', async t => {
  const f = await fixture(t), n = network(createOutboundRetryCache().socketOptions);
  await f.runtime.message(n.sock, f.incoming('.ping', phone, phone));
  const id = n.sent[0].attrs.id, ownDevice = '999:3@lid';
  await n.retry(id, ownDevice, { recipient: phone });
  assert.equal(n.sent.length, 2);
  const resend = n.sent[1]; assert.equal(resend.attrs.to, ownDevice); assert.equal(resend.attrs.recipient, phone);
  assert.equal(resend.attrs.id, id);
  const { deviceSentMessage } = await n.decrypt(resend, ownDevice);
  assert.equal(deviceSentMessage.destinationJid, phone); assert.equal(deviceSentMessage.message.extendedTextMessage.text, 'Pong!');
});

test('a native poll retry retains its secret, choices and quote; a subsequent DM has exactly one primary envelope', async t => {
  const f = await fixture(t), n = network(createOutboundRetryCache().socketOptions);
  const cmd = f.incoming('.poll Makan? | Nasi | Roti', phone, group);
  await f.runtime.message(n.sock, cmd);
  const msg = await n.decryptGroup(n.sent[0]);
  assert.equal(msg.pollCreationMessageV3.name, 'Makan?'); assert.equal(msg.messageContextInfo.messageSecret.length, 32);
  assert.equal(msg.pollCreationMessageV3.contextInfo.stanzaId, cmd.key.id);
  await n.retry(n.sent[0].attrs.id, group, { participant: linked });
  assert.equal(n.sent[1].attrs.to, group); assert.equal(n.sent[1].attrs.participant, linked);
  const retried = await n.decryptGroup(n.sent[1], linked);
  assert.ok(proto.Message.encode(msg).finish().equals(proto.Message.encode(retried).finish()));
  await f.runtime.message(n.sock, f.incoming('.ping', phone, phone));
  const to = getBinaryNodeChildren(getBinaryNodeChild(n.sent[2], 'participants'), 'to').map(n => n.attrs.jid);
  assert.equal(to.filter(jid => jid === phone).length, 1);
  assert.equal((await n.decrypt(n.sent[2], phone)).extendedTextMessage.text, 'Pong!');
});

test('a replacement socket can service a retry for an earlier socket using the same temporary multi-file identity', async t => {
  const f = await fixture(t), cache = createOutboundRetryCache();
  const dir = path.join(f.dir, 'synthetic-session');
  const firstAuth = await openSession(dir), first = network(cache.socketOptions, firstAuth.state);
  await firstAuth.saveCreds();
  const cmd = f.incoming('.ping', phone, phone);
  await f.runtime.message(first.sock, cmd);
  const id = first.sent[0].attrs.id;
  f.runtime.disconnect(first.sock);
  const reopened = await openSession(dir), next = network(cache.socketOptions, reopened.state);
  assert.ok(firstAuth.state.creds.signedIdentityKey.public.equals(reopened.state.creds.signedIdentityKey.public));
  await next.retry(id, linked);
  assert.equal(next.sent.length, 1); assert.equal(next.sent[0].attrs.id, id);
  const reply = (await next.decrypt(next.sent[0], linked)).extendedTextMessage;
  assert.equal(reply.text, 'Pong!'); assert.equal(reply.contextInfo.stanzaId, cmd.key.id);
});

test('retry cache isolates chats, namespaces and direction, returns independent protobufs, and bounds retention', async () => {
  let time = 0;
  const { getMessage, rememberOutgoingMessage: save } = createOutboundRetryCache({ now: () => time }).socketOptions;
  const key = { remoteJid: phone, id: 'same', fromMe: true };
  save(key, { conversation: 'original' });
  assert.equal(await getMessage({ ...key, remoteJid: '22@lid' }), undefined);
  assert.equal(await getMessage({ ...key, fromMe: false }), undefined);
  save({ ...key, remoteJid: group }, { conversation: 'group' });
  (await getMessage(key)).conversation = 'mutated';
  assert.equal((await getMessage({ ...key, remoteJid: linked })).conversation, 'original');
  assert.equal((await getMessage({ ...key, remoteJid: group, participant: linked })).conversation, 'group');
  save({ ...key, id: 'large' }, { conversation: 'x'.repeat(128 * 1024) }); assert.equal(await getMessage({ ...key, id: 'large' }), undefined);
  time = 3599999; save(key, { conversation: 'original' }); time++;
  assert.equal(await getMessage(key), undefined);
  for (let i = 0; i <= 256; i++) save({ ...key, id: String(i) }, { conversation: 'x' });
  assert.equal(await getMessage({ ...key, id: '0' }), undefined);
  assert.ok(await getMessage({ ...key, id: '256' }));
});
