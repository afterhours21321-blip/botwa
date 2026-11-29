import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, quote, admin, alice, bob, group } from '../test-support/bot.js';
import { ExpiringMap } from '../lib/cache.js';

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('concurrent group reads share only the in-flight request; later authorization sees a demotion', async t => {
  const f = await fixture(t); let calls = 0;
  f.sock.groupMetadata = async () => { calls++; await new Promise(done => setImmediate(done)); return { participants: structuredClone(f.members) }; };
  await f.runtime.upsert(f.sock, { type: 'notify', messages: Array.from({ length: 32 }, (_, i) => f.incoming('.members', `${7000 + i}@s.whatsapp.net`)) });
  assert.equal(calls, 1); assert.equal(f.sent.length, 32);
  await f.send('.welcome on', admin); f.members[0].admin = null;
  const [denied] = await f.send('.welcome off', admin);
  assert.match(denied.text, /Hanya admin/); assert.equal(f.store.settings(group).welcome.enabled, true);
});

test('a command already waiting for authorization cannot change settings after disconnect or strand the next socket', { timeout: 3000 }, async t => {
  const f = await fixture(t); const lookup = deferred(), entered = deferred();
  f.sock.groupMetadata = () => { entered.resolve(); return lookup.promise; };
  const job = f.send('.welcome on', admin); await entered.promise;
  f.runtime.disconnect(f.sock);
  const received = await job;
  const replacement = { ...f.sock, groupMetadata: async () => ({ participants: f.members }) };
  await f.runtime.message(replacement, f.incoming('.ping', admin));
  lookup.resolve({ participants: f.members }); await new Promise(done => setImmediate(done));
  assert.deepEqual(received, []); assert.equal(f.sent.length, 1); assert.equal(f.sent[0].payload.text, 'Pong!');
  assert.deepEqual(f.store.settings(group), {});
});

test('role decisions and moderation targets use the primary participant; quoted authors and conflicting alias hints do not confer roles', async t => {
  const f = await fixture(t, { antiSpam: { enabled: true, flood: 2, action: 'kick' } });
  const command = quote('.welcome on', { conversation: 'hello' }, { participant: admin });
  const primary = '222@lid';
  assert.match((await f.send(command, primary, group, { participantPn: admin }))[0].text, /Hanya admin/);
  await f.send('two', primary, group, { participantPn: admin }); await f.send('three', primary, group, { participantPn: admin });
  assert.deepEqual(f.removals, [[group, [alice], 'remove']]); assert.deepEqual(f.store.settings(group), {});
});

test('AFK reasons are reported only for current members of the group', async t => {
  const f = await fixture(t); const absent = '566@s.whatsapp.net';
  await f.send('.afk private reason', absent, absent);
  const mention = { extendedTextMessage: { text: 'halo', contextInfo: { mentionedJid: [absent] } } };
  assert.deepEqual(await f.send(mention, bob), []);
  f.members.push({ id: absent }); assert.match((await f.send(mention, bob))[0].text, /private reason/);
  f.members.pop(); f.advance(61000); assert.deepEqual(await f.send(mention, bob), []);
});

test('overlapping upserts from a blocked sender are bounded while another sender gets a reply', async t => {
  const blocked = deferred(), entered = deferred();
  const f = await fixture(t, { overrides: { askAI: () => { entered.resolve(); return blocked.promise; } } });
  const first = f.send('.ai hello'); await entered.promise;
  const rest = Array.from({ length: 60 }, () => f.runtime.upsert(f.sock, { type: 'notify', messages: [f.incoming('.ping')] }));
  await f.send('.ping', bob); assert.equal(f.sent.length, 1);
  f.advance(200); blocked.resolve('ok'); await Promise.all([first, ...rest]);
  assert.equal(f.sent.length, 49); assert.ok(f.records.some(r => r.command === 'ping' && r.waitMs === 200));
});

test('menu search respects the active prefix and exposes permissions without executing results', async t => {
  const f = await fixture(t);
  assert.match((await f.send('!menu CARI Tandai Seluruh'))[0].text, /!mentionall · admin grup/);
  f.advance(1000); assert.match((await f.send('.menu search bbbbb'))[0].text, /Tidak ada perintah/);
  assert.equal(f.sent.every(m => !m.payload.mentions), true);
});

test('maintenance frees expired private entries before a newer insert evicts a still-live entry', () => {
  let now = 0;
  const cache = new ExpiringMap(() => now, 2);
  cache.set('active', 'one', 100); cache.set('expires', 'two', 10);
  now = 10; cache.sweep(); cache.set('new', 'three', 100);
  assert.equal(cache.get('active'), 'one'); assert.equal(cache.get('expires', 1), undefined);
});
