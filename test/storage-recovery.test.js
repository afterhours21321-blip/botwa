import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fixture, alice, bob, group, otherGroup } from '../test-support/bot.js';
import { openStore } from '../lib/store.js';
import { createReminderDelivery } from '../lib/reminders.js';
import { checkStoragePaths } from '../lib/preflight.js';

test('move preserves reminder identity and ownership across address modes and survives reopen', async t => {
  const f = await fixture(t); await f.send('.remind 1s meeting', '222@lid');
  const id = f.store.state.reminders[0].id;
  assert.match((await f.send(`.remind move ${id} 3m`, bob))[0].text, /tidak ditemukan/);
  assert.match((await f.send(`.remind move ${id} 3m`, alice, otherGroup))[0].text, /tidak ditemukan/);
  await f.send(`!ReMiNd MOVE ${id} 3m`, alice);
  f.advance(2000);
  const store = await openStore(f.file); const delivery = createReminderDelivery(store, f.log, f.now);
  t.after(() => delivery.stop()); const sent = [];
  await delivery.start({ sendMessage: async (...args) => sent.push(args) });
  assert.equal(sent.length, 0); assert.equal(store.state.reminders[0].id, id);
  f.advance(178000); await delivery.tick(); assert.equal(sent.length, 1);
  assert.equal(sent[0][2].messageId, `3EB0${id.toUpperCase()}`); assert.deepEqual(store.state.reminders, []);
});

test('a cancellation accepted before a delivery tick wins even if its disk write is still queued', async t => {
  const f = await fixture(t); await f.send('.remind 1s due'); f.advance(2000);
  const delivery = createReminderDelivery(f.store, f.log, f.now); t.after(() => delivery.stop());
  const { cancelReminder } = await import('../lib/reminders.js');
  const cancel = cancelReminder({ store: f.store, ids: [alice], jid: group }, f.store.state.reminders[0].id);
  let sends = 0;
  await Promise.all([delivery.start({ sendMessage: async () => { sends++; } }), cancel]);
  assert.equal(sends, 0); assert.deepEqual((await openStore(f.file)).state.reminders, []);
});

test('offline success followed by a real rename failure retries the commit without another WhatsApp send', async t => {
  const f = await fixture(t); await f.send('.remind 1s test'); f.advance(2000);
  const bytes = await readFile(f.file); const original = `${f.file}.original`;
  const delivery = createReminderDelivery(f.store, f.log, f.now); t.after(() => delivery.stop());
  let sends = 0;
  await delivery.start({ async sendMessage() {
    sends++;
    await rename(f.file, original); await mkdir(f.file); await writeFile(path.join(f.file, 'keep'), 'fixture');
  } });
  assert.equal(sends, 1); assert.equal(f.store.state.reminders.length, 1);
  assert.ok(f.records.some(r => r.event === 'reminder.store.error'));
  assert.deepEqual(await readFile(original), bytes);
  assert.deepEqual((await readdir(f.dir)).sort(), ['bot.json', 'bot.json.original']);
  assert.equal(await readFile(path.join(f.file, 'keep'), 'utf8'), 'fixture');
  await rm(f.file, { recursive: true }); await rename(original, f.file);
  await delivery.tick(); assert.equal(sends, 1); assert.deepEqual((await openStore(f.file)).state.reminders, []);
});

test('a slow send on the retired socket does not block unrelated overdue reminders on its replacement', { timeout: 3000 }, async t => {
  const f = await fixture(t); await f.send('.remind 1s first'); await f.send('.remind 1s second'); f.advance(1500);
  const delivery = createReminderDelivery(f.store, f.log, f.now); t.after(() => delivery.stop());
  let release, entered; const started = new Promise(resolve => { entered = resolve; });
  const messages = [];
  const first = delivery.start({ sendMessage: async (_, m) => { messages.push(m.text); entered(); await new Promise(resolve => { release = resolve; }); } });
  await started; await delivery.start({ sendMessage: async (_, m) => messages.push(m.text) });
  assert.deepEqual(messages.map(x => x.split(' · ').at(-1)), ['first', 'second']);
  release(); await first; assert.deepEqual((await openStore(f.file)).state.reminders, []);
});

test('the backup CLI publishes a validated copy, refuses overwrite, and can be restored to a separate file', async t => {
  const f = await fixture(t); await f.send('.remind 2h personal fixture');
  const backup = path.join(f.dir, 'snapshot.json');
  const env = { ...process.env, BOT_SESSION_DIR: path.join(f.dir, 'auth'), BOT_DATA_FILE: f.file, OPENAI_API_KEY: '' };
  const run = () => promisify(execFile)(process.execPath, ['index.js', '--backup', backup], { env, windowsHide: true });
  const { stdout } = await run(); assert.match(stdout, /storage.backup/); assert.doesNotMatch(stdout, /personal fixture/);
  const original = await readFile(f.file); assert.deepEqual(await readFile(backup), original);
  await f.send('.remind 3h another'); await assert.rejects(run(), { code: 1 });
  assert.deepEqual(await readFile(backup), original); assert.equal((await openStore(backup)).state.reminders.length, 1);
  await rm(backup); await writeFile(f.file, '{incomplete'); await assert.rejects(run(), { code: 1 });
  assert.deepEqual(await readdir(f.dir), ['bot.json']);
});

test('backup and data paths resolve existing directory links even when the target file does not exist', async t => {
  const f = await fixture(t); const sessionDir = path.join(f.dir, 'empty-auth'), alias = path.join(f.dir, 'alias');
  await mkdir(sessionDir); await symlink(sessionDir, alias, 'junction');
  const target = path.join(alias, 'missing', 'data.json');
  await assert.rejects(checkStoragePaths({ sessionDir, dataFile: target }), { code: 'config_paths' });
  await assert.rejects(checkStoragePaths({ sessionDir, dataFile: f.file }, target), { code: 'config_paths' });
  assert.deepEqual(await readdir(sessionDir), []);
});

test('invalid updates and concurrent read barriers leave the last valid snapshot intact', async t => {
  const f = await fixture(t); await f.send('.remind 1m hello', alice, group);
  const bytes = await readFile(f.file);
  await assert.rejects(f.store.update(state => { state.reminders[0].attempts = 'invalid'; }), { code: 'state_format' });
  assert.deepEqual(await readFile(f.file), bytes); assert.equal(f.store.state.reminders[0].attempts, undefined);
  const writes = Array.from({ length: 12 }, () => f.store.editChat(group, chat => { chat.sample = (chat.sample || 0) + 1; }));
  const visible = await f.store.inspect(state => state.chats[group].sample);
  await Promise.all(writes); assert.equal(visible, 12); assert.equal((await openStore(f.file)).settings(group).sample, 12);
});
