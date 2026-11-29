import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createConnection } from '../lib/connection.js';
import { openSession } from '../lib/session.js';

function harness(overrides = {}) {
  const sockets = [], scheduled = new Map(), log = [], calls = [];
  const connect = () => {
    const sock = { ev: new EventEmitter(), end: () => calls.push('end') };
    sockets.push(sock);
    return sock;
  };
  const manager = createConnection({ connect, saveCreds: async () => {}, count: 28, showQR() {},
    schedule(fn, ms) { scheduled.set(fn, ms); return fn; }, cancel: fn => scheduled.delete(fn), random: () => 0,
    runtime: { disconnect() { calls.push('retire'); }, upsert() { calls.push('message'); }, participants() {} },
    delivery: { start() { calls.push('start delivery'); }, stop() { calls.push('stop delivery'); } },
    log: (event, fields) => log.push({ event, ...fields }), onTerminal: reason => calls.push(reason), ...overrides });
  function next() { const [fn] = scheduled.keys(); assert.ok(fn); scheduled.delete(fn); fn(); }
  function update(info) { sockets.at(-1).ev.emit('connection.update', info); }
  const close = code => update({ connection: 'close', lastDisconnect: { error: { output: { statusCode: code } } } });
  return { manager, sockets, scheduled, log, calls, next, update, close };
}

test('retry has one owner, backs off up to a cap, resets on open, and detaches stale handlers', async () => {
  const h = harness(); h.manager.start(); h.manager.start();
  const first = h.sockets[0]; assert.equal(h.sockets.length, 1);
  const lateUpdate = first.ev.listeners('connection.update')[0];
  h.close(408); lateUpdate({ connection: 'open' }); first.ev.emit('messages.upsert', {});
  assert.deepEqual(first.ev.eventNames(), []);
  assert.deepEqual(h.calls, ['retire', 'stop delivery']);
  for (const delay of [3000, 6000, 12000, 24000, 48000, 60000, 60000]) {
    assert.deepEqual([...h.scheduled.values()], [delay]); h.next(); h.close(503);
  }
  h.next(); h.update({ connection: 'open' }); h.update({ connection: 'open' });
  assert.equal(h.calls.filter(c => c === 'start delivery').length, 1);
  h.close(408); assert.deepEqual([...h.scheduled.values()], [3000]);
  await h.manager.stop(); h.manager.start(); assert.equal(h.scheduled.size, 0);
});

test('phone pairing requests one code per socket and ignores a late result after reconnect', async () => {
  const codes = [], numbers = [];
  const h = harness({ pairingPhone: '12025550123', showPairingCode: code => codes.push(code) });
  h.manager.start();
  let finish;
  h.sockets[0].requestPairingCode = number => { numbers.push(number); return new Promise(resolve => { finish = resolve; }); };
  h.update({ qr: 'first' }); h.update({ qr: 'rotation' }); h.close(408); h.next();
  h.sockets[1].requestPairingCode = async number => { numbers.push(number); return 'new-code'; };
  h.update({ qr: 'new' }); finish('stale-code'); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(numbers, ['12025550123', '12025550123']); assert.deepEqual(codes, ['new-code']);
  await h.manager.stop();
});

test('a socket construction failure inside a retry does not strand the service', async () => {
  let attempts = 0;
  const ev = new EventEmitter();
  const h = harness({ connect() { if (++attempts === 2) throw Error('sensitive detail'); return { ev, end() {} }; } });
  h.manager.start(); ev.emit('connection.update', { connection: 'close' }); h.next();
  assert.equal(h.scheduled.size, 1); h.next(); assert.equal(attempts, 3);
  assert.doesNotMatch(JSON.stringify(h.log), /sensitive/); await h.manager.stop();
});

test('terminal session conditions stop recovery without calling logout or removing credentials', () => {
  for (const [code, label] of [[401, 'logged_out'], [440, 'connection_replaced'], [411, 'multidevice_mismatch'], [403, 'forbidden'], [500, 'bad_session']]) {
    const h = harness(); h.manager.start(); h.close(code); h.manager.start();
    assert.equal(h.scheduled.size, 0); assert.equal(h.sockets.length, 1); assert.ok(h.calls.includes(label));
  }
});

test('shutdown detaches the socket and waits for previously accepted credential writes', async () => {
  const order = []; let release;
  const first = new Promise(resolve => { release = resolve; });
  const h = harness({ async saveCreds() { order.push('start'); await first; order.push('finish'); } });
  h.manager.start(); const ev = h.sockets[0].ev;
  ev.emit('creds.update', {}); await Promise.resolve();
  ev.emit('creds.update', {}); ev.emit('creds.update', {});
  const stopped = h.manager.stop(); ev.emit('creds.update', {});
  await Promise.resolve(); assert.deepEqual(order, ['start']); release(); await stopped;
  assert.deepEqual(order, ['start', 'finish', 'start', 'finish']); assert.ok(h.calls.includes('end'));
});

test('an orphaned, unreadable or malformed synthetic session is not replaced; normal identities survive reopening', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'wa-auth-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const creds = path.join(folder, 'creds.json');
  await writeFile(path.join(folder, 'sample-key.json'), '{}');
  await assert.rejects(openSession(folder), { code: 'session_invalid' });
  assert.deepEqual(await readdir(folder), ['sample-key.json']);
  for (const text of ['{unfinished', 'null', '{}']) {
    await writeFile(creds, text); await assert.rejects(openSession(folder), { code: 'session_invalid' });
    assert.equal(await readFile(creds, 'utf8'), text);
  }
  const clean = path.join(folder, 'separate');
  const unreadable = path.join(folder, 'wrong-file-type');
  await mkdir(path.join(unreadable, 'creds.json'), { recursive: true });
  await assert.rejects(openSession(unreadable), { code: 'session_invalid' });
  const fresh = await openSession(clean); await fresh.saveCreds();
  const before = await readFile(path.join(clean, 'creds.json'));
  const reopened = await openSession(clean);
  assert.ok(fresh.state.creds.signedIdentityKey.public.equals(reopened.state.creds.signedIdentityKey.public));
  assert.ok(before.equals(await readFile(path.join(clean, 'creds.json'))));
});

test('a WebSocket transport 500 is retried and is distinguishable from a bad session', () => {
  const h = harness(); h.manager.start();
  h.update({ connection: 'close', lastDisconnect: { error: { message: 'WebSocket Error (private detail)', data: new Error(), output: { statusCode: 500 } } } });
  assert.equal(h.scheduled.size, 1); assert.ok(h.log.some(e => e.result === 'transport_error'));
  assert.doesNotMatch(JSON.stringify(h.log), /private detail/); h.manager.stop();
});

test('a missing synthetic Signal record and an unreadable existing record have different results', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wa-key-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const auth = await openSession(dir);
  const read = () => auth.state.keys.get('session', ['sample']);
  assert.equal((await read()).sample, null);
  const file = path.join(dir, 'session-sample.json');
  for (const bytes of ['{incomplete', 'null']) {
    await writeFile(file, bytes); await assert.rejects(read(), { code: 'SESSION_RECORD_INVALID' });
    assert.equal(await readFile(file, 'utf8'), bytes);
  }
  await assert.rejects(auth.state.keys.set({ session: { 'bad\\separator': { test: true } } }), { code: 'SESSION_RECORD_INVALID' });
  assert.deepEqual(await readdir(dir), ['session-sample.json']);
});

test('a failed credential save closes the socket without scheduling another write or a reconnect', async () => {
  let writes = 0;
  const h = harness({ saveCreds: async () => { writes++; throw Object.assign(new Error('private detail'), { code: 'ENOSPC' }); } });
  h.manager.start(); h.sockets[0].ev.emit('creds.update', {});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 1); assert.ok(h.calls.includes('session_save')); assert.ok(h.calls.includes('end'));
  assert.equal(h.scheduled.size, 0); assert.doesNotMatch(JSON.stringify(h.log), /private detail/);
});
