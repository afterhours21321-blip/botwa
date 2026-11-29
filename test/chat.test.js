import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWAMessageContent } from '@whiskeysockets/baileys';
import { fixture, quote, admin, alice, bob, bot, group, otherGroup } from '../test-support/bot.js';
import { openStore } from '../lib/store.js';

test('existing prefixes, live-only routing, duplicate suppression and paginated menu', async t => {
  const f = await fixture(t);
  const original = f.incoming('!PING');
  await f.runtime.upsert(f.sock, { type: 'append', messages: [original] });
  await f.runtime.upsert(f.sock, { type: 'notify', messages: [original, original, f.incoming('.ping', bot),
    f.incoming('.ping', alice, 'status@broadcast'), f.incoming('.ping', alice, '1@newsletter'), f.incoming('.ping', alice, group, { fromMe: true })] });
  assert.deepEqual(f.sent.map(m => m.payload.text), ['Pong!']);
  assert.match((await f.send('!menu'))[0].text, /!menu 1/);
  f.advance(1000);
  assert.match((await f.send('!menu 1'))[0].text, /!ping/);
  f.advance(1000);
  assert.match((await f.send('!menu media'))[0].text, /Menu\* › Media/);
  f.advance(1000);
  assert.match((await f.send('!menu audiosticker'))[0].text, /5 menit/);
  f.advance(1000);
  assert.match((await f.send('!menu 500'))[0].text, /tidak ditemukan/);
  assert.match((await f.send('.info'))[0].text, /Baileys/);
});

test('group permissions resolve devices and LIDs from metadata and native polls have real selectable options', async t => {
  const f = await fixture(t);
  assert.match((await f.send('.members', alice, alice))[0].text, /hanya untuk grup/);
  assert.match((await f.send('.members'))[0].text, /4/);
  assert.match((await f.send('.groupinfo'))[0].text, /Klub[\s\S]*Admin: 2/);
  assert.match((await f.send('.mentionall Hai'))[0].text, /Hanya admin/);
  const all = await f.send('.mentionall Hai', '111:2@lid');
  assert.deepEqual(all[0].mentions, [admin, alice, bob, bot]);
  assert.match(all[0].text, /Hai/);
  f.members[0].admin = null;
  const metadata = await f.sock.groupMetadata(group);
  f.sock.groupMetadata = async () => ({ ...metadata, owner: admin });
  assert.match((await f.send('.welcome on', admin))[0].text, /Hanya admin/);
  const [poll] = await f.send('.poll Makan? | Nasi | Roti');
  const native = await generateWAMessageContent(poll, {});
  assert.deepEqual(native.pollCreationMessageV3.options.map(o => o.optionName), ['Nasi', 'Roti']);
  assert.equal(native.pollCreationMessageV3.selectableOptionsCount, 1);
  assert.equal(native.messageContextInfo.messageSecret.length, 32);
  assert.match((await f.send('.poll Makan? | Nasi | NASI'))[0].text, /berbeda/);
});

test('the panel and command list link to usable shortcuts in the active chat and prefix', async t => {
  const f = await fixture(t);
  const [panel] = await f.send('!panel', bot, bot, { fromMe: true });
  assert.match(panel.text, /Pesan ke diri sendiri/);
  assert.match(panel.text, /!list cari suara/);
  assert.doesNotMatch(panel.text, /groupinfo/);
  assert.match((await f.send('.panel'))[0].text, /\.groupinfo/);
  const [index] = await f.send('!list');
  assert.match(index.text, /!list media/);
  assert.equal(index.text.match(/!list media/g).length, 1);
  f.advance(1000);
  const [media] = await f.send('!list media');
  for (const cmd of f.commands.values()) if (cmd.category === 'Media') assert.ok(media.text.includes(`!${cmd.name} `));
  f.advance(1000);
  assert.match((await f.send('!list mp3info'))[0].text, /caption dokumen MP3[\s\S]*!list media/);
  assert.match((await f.send('.pilih Soto | Mi ayam'))[0].text, /^Pilihan dari 2 opsi: (Soto|Mi ayam)$/);
  assert.match((await f.send('.pilih soto | SOTO'))[0].text, /berbeda/);
  assert.match((await f.send('.pilih Soto'))[0].text, /2–12 opsi/);
});

test('self chat recognizes the live linked identity and recent phone deliveries, with no replies to history or bot echoes', async t => {
  const f = await fixture(t);
  const lid = '999@lid';
  // Baileys copies socket.user at construction, then replaces creds.me with a new object on login.
  f.sock.authState = { creds: { me: { ...f.sock.user, lid: '999:1@lid' } } };
  const receive = (type, ...messages) => f.runtime.upsert(f.sock, { type, messages });
  const start = f.now() / 1000;
  const incoming = (text, jid = lid, timestamp = f.now() / 1000) => ({
    ...f.incoming(text, bot, jid, { fromMe: true }), messageTimestamp: timestamp
  });
  const ping = incoming('.ping');
  await receive('append', incoming('.ping', lid, start - 1), incoming('.ping', alice, start - 1), incoming('.ping', group), ping);
  await receive('notify', ping);
  assert.deepEqual(f.sent.map(m => [m.jid, m.payload.text]), [[lid, 'Pong!']]);
  f.advance(300000);
  await receive('append', incoming('.ping', lid, start + 1));
  assert.equal(f.sent.length, 1);

  const hello = incoming('tes', bot);
  hello.key.fromMe = false;
  await receive('notify', hello);
  assert.match(f.sent.at(-1).payload.text, /Bot aktif.*\.menu/);
  const echo = incoming(f.sent.at(-1).payload.text);
  f.runtime.socketOptions.rememberOutgoingMessage(echo.key, echo.message);
  await receive('append', echo);
  await receive('notify', { ...echo, key: { ...echo.key, remoteJid: bot, fromMe: false } });
  assert.equal(f.sent.length, 2);

  await receive('notify', incoming('.autoreply add halo | Hai juga!', bot), incoming('halo', lid));
  assert.deepEqual(f.sent.slice(2).map(m => m.payload.text), ['Aturan disimpan.', 'Hai juga!']);
  assert.deepEqual(await f.send('tes', alice, alice), []);
});

test('outgoing DM commands belong to the phone user; conversation, bot echoes and group sends stay silent', async t => {
  const f = await fixture(t);
  const own = (text, jid = alice) => f.send(text, bot, jid, { fromMe: true });
  await f.send('.remind 15m tugas kontak', alice, alice);
  await own('.remind 15m tugas saya');
  const [mine] = await own('.remind list');
  assert.match(mine.text, /tugas saya/); assert.doesNotMatch(mine.text, /tugas kontak/);
  assert.doesNotMatch((await f.send('.remind list', alice, alice))[0].text, /tugas saya/);
  assert.doesNotMatch((await own('.remind list', bob))[0].text, /tugas saya/);
  await own('.autoreply add halo | .ping');
  assert.deepEqual(await own('halo'), []);
  assert.equal((await f.send('halo', alice, alice))[0].text, '.ping');
  const echo = f.incoming('.ping', bot, alice, { fromMe: true });
  f.runtime.socketOptions.rememberOutgoingMessage(echo.key, echo.message);
  const before = f.sent.length;
  await f.runtime.upsert(f.sock, { type: 'notify', messages: [echo] });
  assert.equal(f.sent.length, before);
  assert.deepEqual(await own('.ping', group), []);
});

test('anti-spam counts non-command media, command bursts and stickers before dispatch; action once per window', async t => {
  const f = await fixture(t, { antiSpam: { enabled: true, flood: 4, commands: 2, stickers: 2, window: 5, cooldown: 10 } });
  assert.match((await f.send('.antispam off', bob))[0].text, /Hanya admin/);
  assert.match((await f.send('.antispam set action delete', admin))[0].text, /disimpan/);
  const sticker = { stickerMessage: { mimetype: 'image/webp' } };
  await f.send(sticker); await f.send(sticker);
  const blocked = await f.send(sticker);
  assert.ok(blocked[0].delete.id); assert.match(blocked[1].text, /stiker beruntun/);
  assert.deepEqual(await f.send('.ping'), []);
  assert.equal((await f.send('.ping', alice, otherGroup))[0].text, 'Pong!');
  f.advance(11000);
  assert.match((await f.send('.antispam set action kick', admin))[0].text, /disimpan/);
  await f.send('!unknown'); await f.send('!ping');
  assert.match((await f.send('!info'))[0].text, /perintah beruntun/);
  assert.deepEqual(f.removals, [[group, [alice], 'remove']]);
  f.advance(11000);
  f.members.find(p => p.id === bot).admin = null;
  for (let i = 0; i < 4; i++) assert.deepEqual(await f.send({ imageMessage: {} }), []);
  assert.match((await f.send('lagi'))[0].text, /pesan beruntun[\s\S]*akses admin bot/);
  assert.equal(f.removals.length, 1);
  for (let i = 0; i < 6; i++) assert.equal((await f.send('.ping', admin))[0].text, 'Pong!');
  assert.match((await f.send('.antispam set cooldown 99999', admin))[0].text, /1–3600/);
  await f.send('.antispam off', admin);
  assert.equal((await f.send('.ping'))[0].text, 'Pong!');
});

test('cooldowns are per command, person and chat and give one notice per interval', async t => {
  const f = await fixture(t, { config: { cooldownSeconds: 3 } });
  assert.equal((await f.send('.ping'))[0].text, 'Pong!');
  assert.match((await f.send('!ping'))[0].text, /3 detik/);
  assert.deepEqual(await f.send('.ping'), []);
  assert.equal((await f.send('.ping', bob))[0].text, 'Pong!');
  assert.equal((await f.send('.ping', alice, otherGroup))[0].text, 'Pong!');
  assert.match((await f.send('!info'))[0].text, /Baileys/);
  f.advance(3000);
  assert.equal((await f.send('.ping'))[0].text, 'Pong!');
});

test('private floods trigger a cooldown without requesting group metadata or attempting a group action', async t => {
  const f = await fixture(t, { antiSpam: { enabled: true, flood: 2, cooldown: 5, action: 'kick' } });
  f.sock.groupMetadata = () => assert.fail('private chat');
  await f.send('one', alice, alice); await f.send('two', alice, alice);
  assert.match((await f.send('three', alice, alice))[0].text, /pesan beruntun/);
  assert.deepEqual(await f.send('.ping', alice, alice), []);
  f.advance(5100);
  assert.equal((await f.send('.ping', alice, alice))[0].text, 'Pong!');
  assert.deepEqual(f.removals, []);
});

test('literal keyword replies and reactions can be edited, persisted and deleted without leaking across chats', async t => {
  const f = await fixture(t);
  assert.match((await f.send('.autoreply add c++ | awal'))[0].text, /Hanya admin/);
  await f.send('.autoreply add c++ | awal', admin);
  await f.send('.autoreply add C++ | baru', admin);
  await f.send('.autoreact add c++ | 👩🏽‍💻', admin);
  assert.match((await f.send('.autoreact add c++ | 🎂🎂', admin))[0].text, /satu emoji/);
  assert.deepEqual(await f.send('CC++'), []);
  const match = await f.send('Pakai C++!');
  assert.equal(match[0].text, 'baru'); assert.equal(match[1].react.text, '👩🏽‍💻'); assert.equal(match[1].react.key.participant, alice);
  assert.deepEqual(await f.send('c++', alice, otherGroup), []);
  assert.deepEqual(await f.send('c++'), []);
  assert.deepEqual((await openStore(f.file)).settings(group).replies, [{ key: 'c++', value: 'baru' }]);
  f.advance(5000);
  assert.deepEqual(await f.send('.unknown c++'), []);
  await f.send('.autoreply del c++', admin); await f.send('.autoreact del c++', admin);
  assert.deepEqual(await f.send('c++'), []);
  await f.send('.autoreply add halo | pribadi', alice, alice);
  assert.equal((await f.send('Halo!', alice, alice))[0].text, 'pribadi');
});

test('participant events honor per-group settings, action, mentions and templates', async t => {
  const f = await fixture(t);
  await f.send('.welcome on Selamat {user} di {group}!', admin);
  await f.send('.goodbye on Dah {user}', admin);
  const event = { id: group, participants: [alice, bob, bot], action: 'add' };
  await f.runtime.participants(f.sock, event);
  assert.deepEqual(f.sent.at(-1).payload, { text: 'Selamat @22, @33 di Klub!', mentions: [alice, bob] });
  await f.runtime.participants(f.sock, { ...event, action: 'remove' });
  assert.match(f.sent.at(-1).payload.text, /Dah @22/);
  await f.send('.welcome off', admin);
  const before = f.sent.length;
  for (const change of [{}, { action: 'promote' }, { id: otherGroup }]) await f.runtime.participants(f.sock, { ...event, ...change });
  assert.equal(f.sent.length, before);
});

test('AFK responds to actual mentions and replies, throttles notices and clears on return', async t => {
  const f = await fixture(t);
  await f.send('.afk sedang rapat', '222@lid', group, { participantPn: alice });
  const mention = { extendedTextMessage: { text: 'halo', contextInfo: { mentionedJid: [alice] } } };
  assert.match((await f.send(mention, bob))[0].text, /sedang rapat/);
  assert.deepEqual(await f.send(mention, bob), []);
  assert.deepEqual(await f.send('@22', admin), []);
  const [notice] = await f.send(quote('kapan?', { conversation: 'sebelumnya' }, { participant: '222@lid' }), admin);
  assert.deepEqual(notice.mentions, ['222@lid']);
  assert.match((await f.send({ stickerMessage: {} }, alice))[0].text, /kembali/);
  f.advance(61000);
  assert.deepEqual(await f.send(mention, bob), []);
  await f.send('.afk'); assert.match((await f.send('.back'))[0].text, /dinonaktifkan/);
  await f.send('.afk istirahat', alice, alice);
  assert.match((await f.send(quote('halo', { conversation: 'x' }, { participant: '222@lid' }), bob))[0].text, /istirahat/);
  assert.match((await f.send('kembali', '222@lid'))[0].text, /dinonaktifkan/);
});

test('guessing, trivia and RPS are playable and isolated by player and chat', async t => {
  const f = await fixture(t);
  await f.send('.guess');
  assert.match((await f.send('.guess 2', bob))[0].text, /Mulai permainan/);
  let low = 1, high = 100, won = false;
  for (let i = 0; i < 7; i++) {
    f.advance(1100);
    const guess = Math.floor((low + high) / 2);
    const [{ text }] = await f.send(`.guess ${guess}`);
    if (text.includes('Benar')) { won = true; break; }
    if (text.includes('Lebih besar')) low = guess + 1; else high = guess - 1;
  }
  assert.ok(won);
  assert.match((await f.send('.trivia'))[0].text, /A\.[\s\S]+D\./);
  assert.match((await f.send('.trivia B', alice, otherGroup))[0].text, /Mulai kuis/);
  f.advance(1000);
  assert.match((await f.send('.trivia B'))[0].text, /Benar|Jawaban yang benar/);
  assert.match((await f.send('.rps rock'))[0].text, /Kamu: batu · Bot:/);
  assert.match((await f.send('.rps 4'))[0].text, /Pilih batu/);
  await f.send('.guess'); f.advance(300001);
  assert.match((await f.send('.guess 10'))[0].text, /Mulai permainan/);
});
