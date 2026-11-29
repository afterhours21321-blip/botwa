import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fixture, alice, bob, group, otherGroup } from '../test-support/bot.js';
import { openStore } from '../lib/store.js';
import { cancelReminder, createReminderDelivery, moveReminder } from '../lib/reminders.js';

test('reminders validate durations, survive concurrent writes, and restrict listing/cancellation to owner and chat', async t => {
  const f = await fixture(t);
  assert.match((await f.send('.remind 31d test'))[0].text, /30 hari/);
  assert.match((await f.send('.remind 0s test'))[0].text, /30 hari/);
  await Promise.all([f.send('.remind 1m pertama'), f.send('.remind 2m kedua', bob)]);
  const restored = await openStore(f.file);
  assert.equal(restored.state.reminders.length, 2);
  const id = restored.state.reminders.find(r => r.owner === alice).id;
  assert.doesNotMatch((await f.send('.remind list', bob))[0].text, /pertama/);
  assert.match((await f.send(`.remind cancel ${id}`, bob))[0].text, /tidak ditemukan/);
  assert.match((await f.send(`.remind cancel ${id}`, alice, otherGroup))[0].text, /tidak ditemukan/);
  assert.match((await f.send(`.remind cancel ${id}`))[0].text, /dibatalkan/);
  assert.equal((await openStore(f.file)).state.reminders[0].owner, bob);
});

test('reopened store delivers overdue reminders, persists retries and avoids overlapping sends on reconnect', async t => {
  const f = await fixture(t);
  await f.send('.remind 2s tunggu saya');
  f.advance(3000);
  const first = createReminderDelivery(await openStore(f.file), f.log, f.now);
  t.after(() => first.stop());
  const ids = [];
  await first.start({ sendMessage: async (jid, payload, options) => { ids.push(options.messageId); throw Error('private payload here'); } });
  first.stop();
  const reopened = await openStore(f.file);
  assert.equal(reopened.state.reminders[0].attempts, 1);
  const second = createReminderDelivery(reopened, f.log, f.now);
  t.after(() => second.stop());
  const sent = [];
  let release, started;
  const sending = new Promise(resolve => { started = resolve; });
  await second.start({ sendMessage: (jid, payload, options) => { sent.push(payload); ids.push(options.messageId); started(); return new Promise(resolve => { release = resolve; }); } });
  assert.equal(sent.length, 0);
  f.advance(5000);
  const pending = second.tick();
  assert.equal(second.tick(), pending);
  await sending;
  await assert.rejects(cancelReminder({ store: reopened, ids: [alice], jid: group }, reopened.state.reminders[0].id), /sedang dikirim/);
  await assert.rejects(moveReminder({ store: reopened, ids: [alice], jid: group }, reopened.state.reminders[0].id, '1h'), /sedang dikirim/);
  second.stop({});
  assert.equal(sent.length, 1); assert.deepEqual(sent[0].mentions, [alice]); assert.match(sent[0].text, /tunggu saya/);
  release(); await pending;
  await second.tick();
  assert.equal(sent.length, 1); assert.equal(ids[0], ids[1]);
  assert.deepEqual((await openStore(f.file)).state.reminders, []);
  assert.doesNotMatch(JSON.stringify(f.records), /tunggu saya|private payload|whatsapp.net/);
});

test('an invalid store is reported rather than silently overwriting reminders', async t => {
  const f = await fixture(t);
  await writeFile(f.file, '{unfinished');
  await assert.rejects(openStore(f.file));
  assert.equal(await readFile(f.file, 'utf8'), '{unfinished');
});
