import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fixture, alice, group } from '../test-support/bot.js';
import { openStore } from '../lib/store.js';
import { validateConfig } from '../lib/preflight.js';
import config from '../config.js';

test('bad event shapes or an oversized command do not discard later valid commands', async t => {
  const f = await fixture(t);
  await f.runtime.upsert(f.sock, null);
  await f.runtime.upsert(f.sock, { type: 'notify', messages: [null, { message: {}, key: { remoteJid: 7 } },
    f.incoming('!PiNg ' + 'x'.repeat(8200)), f.incoming('!PiNg')] });
  assert.match(f.sent[0].payload.text, /terlalu panjang/); assert.equal(f.sent[1].payload.text, 'Pong!');
  assert.throws(() => validateConfig({ ...config, aliases: '!' }), { code: 'config_invalid' });
  assert.throws(() => validateConfig({ ...config, sessionDir: 'session', dataFile: 'session/creds.json' }), { code: 'config_paths' });
  assert.throws(() => validateConfig({ ...config, antiSpam: { ...config.antiSpam, window: 0 } }), { code: 'config_invalid' });
});

test('global admission is bounded and a dropped delivery can be accepted after pressure subsides', async t => {
  const f = await fixture(t);
  const items = Array.from({ length: 513 }, (_, i) => f.incoming('.ping', alice, `${7000 + i}@s.whatsapp.net`));
  await f.runtime.upsert(f.sock, { type: 'notify', messages: items });
  assert.equal(f.sent.length, 512);
  assert.equal(f.records.filter(e => e.event === 'queue.full').length, 1);
  await f.runtime.message(f.sock, items.at(-1));
  assert.equal(f.sent.length, 513);
});

test('a detached socket discards queued commands, including mutations', async t => {
  const f = await fixture(t);
  let release, entered;
  const busy = new Promise(resolve => { entered = resolve; });
  f.sock.sendMessage = async () => { entered(); await new Promise(resolve => { release = resolve; }); };
  const reminder = f.incoming('.remind 2h redelivered');
  const batch = f.runtime.upsert(f.sock, { type: 'notify', messages: [f.incoming('.ping'), reminder] });
  await busy;
  f.runtime.disconnect(f.sock); release(); await batch;
  assert.deepEqual(f.store.state.reminders, []);
  const replacement = { ...f.sock, sendMessage: async () => {} };
  await f.runtime.upsert(replacement, { type: 'notify', messages: [reminder, reminder] });
  assert.equal(f.store.state.reminders.length, 1);
});

test('unknown moderation actions never remove members and missing roles do not admit a throttled command', async t => {
  const f = await fixture(t, { antiSpam: { enabled: true, flood: 2 } });
  await f.store.editChat(group, chat => { chat.antiSpam = { action: 'obsolete' }; });
  await f.send('one'); await f.send('two'); const [notice] = await f.send('three');
  assert.match(notice.text, /Terdeteksi/); assert.deepEqual(f.removals, []);
  f.advance(35000); f.sock.groupMetadata = async () => { throw new Error('private metadata'); };
  await f.send('one'); await f.send('two');
  assert.deepEqual(await f.send('.remind 2h should-not-run'), []);
  assert.deepEqual(f.store.state.reminders, []); assert.deepEqual(f.removals, []);
});

test('a reminder owner can manage it under the verified group LID used when it was created', async t => {
  const f = await fixture(t); const lid = '222@lid';
  await f.send('.remind 1h meeting', lid, group, { participantPn: alice });
  assert.match((await f.send('.remind list', lid))[0].text, /meeting/);
  await f.send(`.remind cancel ${f.store.state.reminders[0].id}`, lid);
  assert.deepEqual(f.store.state.reminders, []);
});

test('malformed nested reminder data is rejected without changing the file', async t => {
  const f = await fixture(t);
  const bytes = JSON.stringify({ version: 1, chats: {}, afk: {}, reminders: [null] });
  await writeFile(f.file, bytes);
  await assert.rejects(openStore(f.file), { code: 'state_format' });
  assert.equal(await readFile(f.file, 'utf8'), bytes);
});
