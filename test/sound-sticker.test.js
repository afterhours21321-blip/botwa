import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createDecipheriv, createHash, createHmac } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { getMediaKeys, proto } from '@whiskeysockets/baileys';
import protobuf from 'protobufjs';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';
import { parseBuffer } from 'music-metadata';
import { fixture, quote, alice, bob, group, otherGroup } from '../test-support/bot.js';
import { makeSoundSticker, splitSoundSticker } from '../lib/media.js';

const exec = promisify(execFile);
const ff = (cwd, args) => exec(ffmpeg, ['-nostdin', '-loglevel', 'error', '-y', ...args], { cwd, encoding: 'buffer', windowsHide: true, timeout: 30000 });
const photo = { imageMessage: { mimetype: 'image/png', mediaKey: Buffer.alloc(32), directPath: '/test/photo' } };
const mp3 = { audioMessage: { mimetype: 'audio/mpeg' } };
const document = { documentWithCaptionMessage: { message: { documentMessage: { caption: '.audiosticker', mimetype: 'application/octet-stream',
  fileName: 'song.mp3', contextInfo: { quotedMessage: photo } } } } };
const reference = protobuf.parse(`syntax = "proto3";
  message Message { Wrapper audioStickerMessage = 134; Sticker stickerMessage = 26; }
  message Wrapper { Message message = 1; }
  message Sticker { string mimetype = 5; uint32 height = 6; uint32 width = 7; bool isAnimated = 13; Audio audioMessage = 26; }
  message Audio { string mimetype = 2; uint32 seconds = 5; bytes mediaKey = 7; bytes streamingSidecar = 18; }
`).root.lookupType('Message');

function capture(sock) {
  const uploads = new Map(), messages = [];
  sock.waUploadToServer = async (file, { mediaType, fileEncSha256B64 }) => {
    const blob = await readFile(file);
    assert.equal(createHash('sha256').update(blob).digest('base64'), fileEncSha256B64);
    const directPath = `/test/${mediaType}/${uploads.size}`;
    uploads.set(directPath, { blob, mediaType });
    return { mediaUrl: `https://mmg.whatsapp.net${directPath}`, directPath };
  };
  sock.relayMessage = async (jid, message, { messageId }) => {
    assert.ok(messageId);
    messages.push({ jid, id: messageId, bytes: proto.Message.encode(message).finish() });
  };
  return { uploads, messages };
}

async function decrypt(uploads, ref, type) {
  const { blob, mediaType } = uploads.get(ref.directPath);
  assert.equal(mediaType, type);
  const { cipherKey, iv, macKey } = await getMediaKeys(ref.mediaKey, type);
  const dec = createDecipheriv('aes-256-cbc', cipherKey, iv);
  const data = Buffer.concat([dec.update(blob.subarray(0, -10)), dec.final()]);
  assert.deepEqual(createHash('sha256').update(data).digest(), ref.fileSha256);
  if (type === 'audio') {
    const expected = [];
    const windows = Buffer.concat([iv, blob]);
    for (let i = 0; i < blob.length; i += 65536) {
      expected.push(createHmac('sha256', macKey).update(windows.subarray(i, i + 65536 + 16)).digest().subarray(0, 10));
    }
    assert.deepEqual(ref.streamingSidecar, Buffer.concat(expected));
  }
  return data;
}

test('a three-minute MP3 relays one native sticker with all 180 seconds of decoded audio, including the final tone', async t => {
  const image = await sharp({ create: { width: 96, height: 64, channels: 3, background: '#e40808' } }).png().toBuffer();
  let source, extracted;
  const f = await fixture(t, { overrides: { readMedia: async r => r.kind === 'photo' ? image : r.kind === 'mp3' ? source : extracted } });
  const { uploads, messages } = capture(f.sock);
  await ff(f.dir, ['-f', 'lavfi', '-i', 'sine=frequency=660:duration=179', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=1',
    '-filter_complex', '[0:a][1:a]concat=n=2:v=0:a=1', '-c:a', 'libmp3lame', 'tone.mp3']);
  source = await readFile(path.join(f.dir, 'tone.mp3'));
  assert.match((await f.send(quote('!mp3info', mp3)))[0].text, /Durasi: 3:00\nUkuran: \d+ KiB/);
  assert.deepEqual(await f.send(document), [{ text: 'made by Ryuu' }]);
  assert.equal(f.sent.at(-1).options.quoted.key.id, messages[0].id);
  assert.equal(messages.length, 1); assert.equal(messages[0].jid, group); assert.equal(uploads.size, 2);
  const independent = reference.decode(messages[0].bytes);
  assert.deepEqual(Object.keys(independent), ['audioStickerMessage']);
  const visual = independent.audioStickerMessage.message.stickerMessage;
  assert.equal(visual.mimetype, 'image/webp'); assert.equal(visual.width, 512); assert.equal(visual.height, 512); assert.equal(visual.isAnimated, true);
  assert.equal(visual.audioMessage.mimetype, 'audio/ogg; codecs=opus'); assert.equal(visual.audioMessage.seconds, 180); assert.equal(visual.audioMessage.mediaKey.length, 32);
  const decoded = proto.Message.decode(messages[0].bytes);
  const sticker = decoded.audioStickerMessage.message.stickerMessage;
  assert.ok(sticker.contextInfo.stanzaId); assert.equal(sticker.audioMessage.ptt, null);
  const webp = await decrypt(uploads, sticker, 'sticker');
  const meta = await sharp(webp).metadata();
  assert.ok(webp.length <= 500 * 1024); assert.ok(meta.pages > 1); assert.equal(meta.delay.reduce((a, b) => a + b), 180000);
  const pixel = await sharp(webp).extract({ left: 256, top: 256, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(pixel[0] > 190 && pixel[1] < 40 && pixel[2] < 40);
  const bottomAlpha = await sharp(webp).extract({ left: 0, top: 440, width: 512, height: 72 }).ensureAlpha().extractChannel('alpha').raw().toBuffer();
  assert.ok(bottomAlpha.every(value => value === 0), 'the bottom padding must remain entirely transparent');
  extracted = await decrypt(uploads, sticker.audioMessage, 'audio');
  const { format } = await parseBuffer(extracted, { mimeType: 'audio/ogg' }, { duration: true });
  assert.match(format.codec, /opus/i); assert.equal(format.numberOfChannels, 1); assert.equal(format.sampleRate, 48000);
  assert.ok(Math.abs(format.duration - 180) < 0.03);
  await writeFile(path.join(f.dir, 'track.ogg'), extracted);
  await ff(f.dir, ['-i', 'track.ogg', '-f', 's16le', 'track.pcm']);
  const pcm = await readFile(path.join(f.dir, 'track.pcm'));
  assert.equal(pcm.length / (48000 * 2), 180);
  for (const [second, expected] of [[0, 330], [179.5, 440]]) {
    const start = second * 48000 * 2;
    let crossings = 0;
    for (let i = start + 2; i < start + 48000; i += 2) if (pcm.readInt16LE(i - 2) < 0 && pcm.readInt16LE(i) >= 0) crossings++;
    assert.ok(Math.abs(crossings - expected) <= 3);
  }
  assert.match((await f.send(quote('.stickerinfo', decoded)))[0].text, /animasi[\s\S]*512 × 512[\s\S]*Suara: 180 detik/);
  assert.deepEqual((await f.send(quote('.stickersound', decoded)))[0].audio, extracted);
  assert.match((await f.send(quote('.stickersound', { stickerMessage: {} })))[0].text, /memiliki suara/);
  extracted = webp;
  const [first] = await f.send(quote('.toimg', decoded));
  assert.equal((await sharp(first.image).metadata()).format, 'png');
  await assert.rejects(makeSoundSticker(image, Buffer.from('ID3broken')), /MP3/);
});

test('the photo fills every frame without a bottom graphic or cursor and keeps its short Opus clip', async t => {
  const f = await fixture(t);
  const image = await sharp({ create: { width: 40, height: 60, channels: 3, background: 'navy' } }).png().toBuffer();
  await ff(f.dir, ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '0.8', '-c:a', 'libmp3lame', 'short.mp3']);
  const result = await makeSoundSticker(image, await readFile(path.join(f.dir, 'short.mp3')));
  const meta = await sharp(result.sticker).metadata();
  assert.ok(meta.pages > 1); assert.equal(result.seconds, 1);
  const pixels = await sharp(result.sticker, { animated: true }).ensureAlpha().raw().toBuffer();
  const frameBytes = 512 * 512 * 4;
  const first = pixels.subarray(0, frameBytes);
  for (let frame = 1; frame < meta.pages; frame++) {
    assert.ok(first.equals(pixels.subarray(frame * frameBytes, (frame + 1) * frameBytes)), 'every preview frame must show the same photo');
  }
  for (let y = 440; y < 500; y++) {
    for (let x = 96; x < 416; x++) {
      const pos = (y * 512 + x) * 4;
      assert.ok(first[pos] <= 5 && first[pos + 1] <= 5 && Math.abs(first[pos + 2] - 128) <= 5 && first[pos + 3] === 255,
        `the original navy photo must be visible at ${x}, ${y}`);
    }
  }
  const audioMs = (await parseBuffer(result.audio)).format.duration * 1000;
  assert.ok(Math.abs(audioMs - 800) <= 20);
  assert.ok(Math.abs(meta.delay.reduce((a, b) => a + b) - audioMs) <= 100);
});

test('--split delivers a 24-second MP3 in order as three playable native stickers, each with the same photo', async t => {
  const image = await sharp({ create: { width: 48, height: 32, channels: 3, background: 'teal' } }).png().toBuffer();
  let audio;
  const f = await fixture(t, { overrides: { readMedia: async r => r.kind === 'mp3' ? audio : image } });
  const { uploads, messages } = capture(f.sock);
  const tones = [220, 440, 660];
  await ff(f.dir, [...tones.flatMap(hz => ['-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000:duration=8`]),
    '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1', '-c:a', 'libmp3lame', 'long.mp3']);
  audio = await readFile(path.join(f.dir, 'long.mp3'));
  assert.match((await f.send(quote('!audiosticker --split', photo)))[0].text, /30 detik/);
  assert.deepEqual(await f.send(mp3, bob), []); assert.equal(messages.length, 0);
  assert.deepEqual(await f.send(mp3), [{ text: 'made by Ryuu' }]); assert.equal(messages.length, 3);
  assert.equal(f.sent.at(-1).options.quoted.key.id, messages[2].id);
  assert.equal(uploads.size, 4);
  let firstFrame;
  for (const [i, message] of messages.entries()) {
    const { stickerMessage: s } = proto.Message.decode(message.bytes).audioStickerMessage.message;
    assert.equal(s.audioMessage.mimetype, 'audio/ogg; codecs=opus'); assert.equal(s.audioMessage.seconds, 8);
    const webp = await decrypt(uploads, s, 'sticker');
    const pixels = await sharp(webp).ensureAlpha().raw().toBuffer();
    firstFrame ??= pixels;
    assert.ok(firstFrame.equals(pixels));
    await writeFile(path.join(f.dir, 'part.ogg'), await decrypt(uploads, s.audioMessage, 'audio'));
    const { stdout: pcm } = await ff(f.dir, ['-i', 'part.ogg', '-f', 's16le', 'pipe:1']);
    assert.equal(pcm.length, 8 * 48000 * 2);
    let crossings = 0;
    for (let j = 2; j < 48000; j += 2) if (pcm.readInt16LE(j - 2) < 0 && pcm.readInt16LE(j) >= 0) crossings++;
    assert.ok(Math.abs(crossings - tones[i] / 2) <= 2);
  }
});

test('split mode caps long inputs at 30 seconds without emitting an extra sticker', async t => {
  const f = await fixture(t);
  const image = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'blue' } }).png().toBuffer();
  await ff(f.dir, ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '32', '-c:a', 'libmp3lame', 'long.mp3']);
  const parts = await splitSoundSticker(image, await readFile(path.join(f.dir, 'long.mp3')));
  assert.equal(parts.length, 3);
  for (const part of parts) {
    assert.equal(part.seconds, 10);
    assert.ok(Math.abs((await parseBuffer(part.audio)).format.duration - 10) < 0.03);
    assert.equal((await sharp(part.sticker).metadata()).delay.reduce((a, b) => a + b), 10000);
  }
});

test('captioned --split reports a partial send and stops without duplicating delivered stickers', async t => {
  const part = { sticker: Buffer.of(1), audio: Buffer.of(2), seconds: 1 };
  const f = await fixture(t, { overrides: { readMedia: async r => r.kind, splitSoundSticker: async () => [part, part, part] } });
  const { messages } = capture(f.sock);
  const relay = f.sock.relayMessage;
  let attempts = 0;
  f.sock.relayMessage = (...args) => { if (++attempts === 2) throw new Error('send failed'); return relay(...args); };
  const request = structuredClone(document);
  request.documentWithCaptionMessage.message.documentMessage.caption = '.audiosticker --split';
  const [credit, notice, ...other] = await f.send(request);
  assert.match(notice.text, /1 dari 3 bagian terkirim/);
  assert.deepEqual(credit, { text: 'made by Ryuu' }); assert.deepEqual(other, []);
  assert.equal(f.sent.at(-2).options.quoted.key.id, messages[0].id);
  assert.equal(messages.length, 1); assert.equal(attempts, 2);
});

test('two-step sound stickers stay scoped to the sender and chat, expire, cancel, and accept the reverse quote', async t => {
  const conversions = [];
  const f = await fixture(t, { overrides: { readMedia: async r => r.kind, makeSoundSticker: async (...args) => {
    conversions.push(args); return { sticker: Buffer.of(1), audio: Buffer.of(2), seconds: 1 };
  } } });
  const { messages } = capture(f.sock);
  assert.match((await f.send('.audiosticker'))[0].text, /Balas foto/);
  assert.match((await f.send(quote('!audiosticker', photo)))[0].text, /Foto dipilih/);
  await f.send(mp3, bob); await f.send(mp3, alice, otherGroup);
  assert.equal(messages.length, 0); assert.equal(conversions.length, 0);
  assert.match((await f.send({ audioMessage: { mimetype: 'audio/ogg', ptt: true } }))[0].text, /Masih menunggu/);
  assert.deepEqual(await f.send(mp3), [{ text: 'made by Ryuu' }]); assert.equal(messages.length, 1);
  assert.deepEqual(conversions, [['photo', 'mp3']]);
  await f.send(mp3);
  await f.send({ imageMessage: { ...photo.imageMessage, caption: '.audiosticker' } }); f.advance(300001);
  await f.send(mp3);
  await f.send(quote('.audiosticker', photo)); await f.send('.audiosticker cancel'); await f.send(mp3);
  assert.equal(messages.length, 1);
  await f.send({ imageMessage: { caption: '.audiosticker', contextInfo: { quotedMessage: mp3 } } }, alice, alice);
  assert.equal(messages.length, 2); assert.equal(messages[1].jid, alice);
  assert.ok(reference.decode(messages[1].bytes).audioStickerMessage.message.stickerMessage.audioMessage);

  const own = { fromMe: true };
  const file = f.incoming(mp3, undefined, alice, own);
  await f.runtime.upsert(f.sock, { type: 'notify', messages: [
    f.incoming(quote('.audiosticker', photo), undefined, alice, own), f.incoming(mp3, alice, alice), file
  ] });
  assert.equal(messages.length, 3); assert.equal(messages[2].jid, alice);
  const result = proto.Message.decode(messages[2].bytes).audioStickerMessage.message.stickerMessage;
  assert.equal(result.contextInfo.stanzaId, file.key.id);
});

test('failed audio upload sends no partial sticker or fallback media, and the selected photo remains available', async t => {
  const f = await fixture(t, { overrides: { readMedia: async () => Buffer.of(1), makeSoundSticker: async () => ({ sticker: Buffer.of(1), audio: Buffer.of(2), seconds: 1 }) } });
  const { messages } = capture(f.sock);
  const upload = f.sock.waUploadToServer;
  f.sock.waUploadToServer = (file, info) => { if (info.mediaType === 'audio') throw new Error('mock private URL'); return upload(file, info); };
  await f.send(quote('.audiosticker', photo));
  const [failure, ...other] = await f.send(mp3);
  assert.deepEqual(other, []);
  assert.match(failure.text, /gagal/i); assert.equal(messages.length, 0);
  f.sock.waUploadToServer = upload;
  assert.deepEqual(await f.send(mp3), [{ text: 'made by Ryuu' }]); assert.equal(messages.length, 1);
});

test('audiosticker prompts for a photo or silent sticker, keeps the selection scoped, and rejects existing sound', async t => {
  const conversions = [];
  const part = { sticker: Buffer.of(1), audio: Buffer.of(2), seconds: 1 };
  const f = await fixture(t, { overrides: { readMedia: async ref => ref.kind,
    makeSoundSticker: async visual => { conversions.push(visual); return part; },
    splitSoundSticker: async visual => { conversions.push(`split ${visual}`); return [part]; } } });
  const { messages } = capture(f.sock);
  const sticker = { stickerMessage: { mimetype: 'image/webp', isAnimated: true, mediaKey: Buffer.alloc(32), directPath: '/test/sticker' } };
  const sounded = { audioStickerMessage: { message: { stickerMessage: { ...sticker.stickerMessage, audioMessage: { seconds: 1 } } } } };
  assert.match((await f.send('!audiosticker --split'))[0].text, /Kirim foto atau stiker tanpa suara/);
  assert.deepEqual(await f.send(sticker, bob), []);
  assert.deepEqual(await f.send(photo, alice, otherGroup), []);
  assert.match((await f.send(mp3))[0].text, /dulu/);
  assert.match((await f.send(sounded))[0].text, /sudah memiliki suara/);
  assert.match((await f.send(sticker))[0].text, /Stiker tanpa suara dipilih[\s\S]*30 detik[\s\S]*!audiosticker cancel/);
  assert.deepEqual(await f.send(mp3), [{ text: 'made by Ryuu' }]);
  assert.match((await f.send(quote('.audiosticker', sounded)))[0].text, /sudah memiliki suara/);
  assert.match((await f.send({ documentMessage: { mimetype: 'audio/mpeg', caption: '.audiosticker', contextInfo: { quotedMessage: sounded } } }))[0].text, /sudah memiliki suara/);
  await f.send('.audiosticker'); await f.send('.audiosticker cancel'); assert.deepEqual(await f.send(sticker), []);
  await f.send('.audiosticker'); f.advance(300001); assert.deepEqual(await f.send(photo), []);

  const outgoing = content => f.incoming(content, undefined, alice, { fromMe: true });
  await f.runtime.upsert(f.sock, { type: 'notify', messages: [outgoing('.audiosticker'), f.incoming(sticker, alice, alice), outgoing(photo), outgoing(mp3)] });
  assert.deepEqual(conversions, ['split sticker', 'photo']);
  assert.deepEqual(messages.map(m => m.jid), [group, alice]);
});

test('retiring the socket while a sticker upload is pending prevents the final relay', async t => {
  const f = await fixture(t, { overrides: { readMedia: async () => Buffer.of(1), makeSoundSticker: async () => ({ sticker: Buffer.of(1), audio: Buffer.of(2), seconds: 1 }) } });
  const { messages } = capture(f.sock); const upload = f.sock.waUploadToServer;
  let entered, release;
  const ready = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  f.sock.waUploadToServer = async (...args) => { entered(); await gate; return upload(...args); };
  const job = f.send(document); await ready;
  f.runtime.disconnect(f.sock); release(); assert.deepEqual(await job, []); assert.equal(messages.length, 0);
});

test('a failed branding send does not repeat a sound sticker or leave the photo selected', async t => {
  const f = await fixture(t, { overrides: { readMedia: async () => Buffer.of(1), makeSoundSticker: async () => ({ sticker: Buffer.of(1), audio: Buffer.of(2), seconds: 1 }) } });
  const { messages } = capture(f.sock);
  await f.send(quote('.audiosticker', photo));
  const send = f.sock.sendMessage;
  let credits = 0;
  f.sock.sendMessage = (jid, content, options) => {
    if (content.text === 'made by Ryuu') { credits++; throw new Error('send failed'); }
    return send(jid, content, options);
  };
  assert.deepEqual(await f.send(mp3), []);
  assert.deepEqual(await f.send(mp3), []);
  assert.equal(messages.length, 1); assert.equal(credits, 1);
  assert.ok(f.records.some(record => record.event === 'sticker.brand.error'));
});

test('animated sticker + MP3 round-trips to an MP4 with timed moving frames through the end of its soundtrack', async t => {
  const frames = await Promise.all(['red', 'blue'].map(background => sharp({ create: { width: 64, height: 48, channels: 3, background } }).png().toBuffer()));
  let webp = await sharp(frames, { join: { animated: true } }).webp({ delay: [300, 200], loop: 2 }).toBuffer();
  let source, audio;
  const f = await fixture(t, { overrides: { readMedia: async ref => ref.kind === 'mp3' ? source : ref.kind === 'sticker' ? webp : audio } });
  const { messages, uploads } = capture(f.sock);
  const sticker = { stickerMessage: { mimetype: 'image/webp', mediaKey: Buffer.alloc(32), directPath: '/test/visual' } };
  await ff(f.dir, ['-f', 'lavfi', '-i', 'sine=frequency=880:duration=1.2', '-c:a', 'libmp3lame', 'tone.mp3']);
  source = await readFile(path.join(f.dir, 'tone.mp3'));
  assert.match((await f.send(quote('!audiosticker', sticker)))[0].text, /Menunggu MP3/);
  assert.deepEqual(await f.send(mp3), [{ text: 'made by Ryuu' }]);
  const message = proto.Message.decode(messages[0].bytes);
  const visual = message.audioStickerMessage.message.stickerMessage;
  webp = await decrypt(uploads, visual, 'sticker');
  audio = await decrypt(uploads, visual.audioMessage, 'audio');
  const meta = await sharp(webp).metadata();
  assert.equal(meta.pages, 2); assert.equal(meta.loop, 0); assert.deepEqual(meta.delay, [300, 200]);
  assert.ok(Math.abs((await parseBuffer(audio)).format.duration - 1.2) < 0.03);

  async function colors(result) {
    assert.equal(result.mimetype, 'video/mp4');
    await writeFile(path.join(f.dir, 'export.mp4'), result.video);
    const { stdout } = await ff(f.dir, ['-i', 'export.mp4', '-map', '0:v:0', '-vf', 'fps=10,crop=2:2,scale=1:1,format=rgb24', '-f', 'rawvideo', 'pipe:1']);
    return Array.from({ length: stdout.length / 3 }, (_, i) => stdout[i * 3] > stdout[i * 3 + 2] ? 'R' : 'B').join('');
  }
  const [video, ...other] = await f.send(quote('!tovidimage', message));
  assert.deepEqual(other, []);
  assert.equal(await colors(video), 'RRRBBRRRBBRR');
  const { stdout: pcm } = await ff(f.dir, ['-i', 'export.mp4', '-map', '0:a:0', '-ar', '48000', '-ac', '1', '-f', 's16le', 'pipe:1']);
  assert.ok(Math.abs(pcm.length / 96000 - 1.2) < 0.04);
  assert.ok(pcm.subarray(110000, 114000).some(value => value > 16));

  f.advance(6000);
  const [silent] = await f.send(quote('.tovidimage', sticker));
  assert.equal(await colors(silent), 'RRRBB');
  webp = await sharp(frames[0]).webp().toBuffer(); f.advance(6000);
  assert.match((await f.send(quote('.tovidimage', sticker)))[0].text, /toimg/);
});

test('GIF documents and MP4 captions produce moving sound stickers; video-backed stickers export as video', async t => {
  let visual, source;
  const f = await fixture(t, { overrides: { readMedia: async ref => ref.kind === 'mp3' ? source : visual } });
  const { messages, uploads } = capture(f.sock);
  await ff(f.dir, ['-f', 'lavfi', '-i', 'sine=duration=1.3', '-c:a', 'libmp3lame', 'tone.mp3']);
  source = await readFile(path.join(f.dir, 'tone.mp3'));
  for (const [field, mime, ext] of [['documentMessage', 'image/gif', 'gif'], ['videoMessage', 'video/mp4', 'mp4']]) {
    await ff(f.dir, ['-f', 'lavfi', '-i', 'testsrc2=size=64x48:rate=8', '-t', '1', `motion.${ext}`]);
    visual = await readFile(path.join(f.dir, `motion.${ext}`));
    const request = { [field]: { mimetype: mime, caption: '.audiosticker', contextInfo: { quotedMessage: mp3 } } };
    assert.deepEqual(await f.send(request), [{ text: 'made by Ryuu' }]);
    const part = proto.Message.decode(messages.at(-1).bytes).audioStickerMessage.message.stickerMessage;
    const bytes = await decrypt(uploads, part, 'sticker');
    const info = await sharp(bytes).metadata();
    assert.ok(info.pages > 1); assert.ok(bytes.length <= 500 * 1024);
    const first = await sharp(bytes).raw().toBuffer(), last = await sharp(bytes, { page: info.pages - 1 }).raw().toBuffer();
    assert.ok(!first.equals(last));
  }
  const [exported] = await f.send(quote('.tovidimage', { stickerMessage: { mimetype: 'video/mp4' } }));
  assert.equal(exported.mimetype, 'video/mp4');
  await writeFile(path.join(f.dir, 'export.mp4'), exported.video);
  const { stdout } = await ff(f.dir, ['-i', 'export.mp4', '-map', '0:v:0', '-vf', 'scale=1:1,format=rgb24', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']);
  assert.equal(stdout.length / 3, 30);
});

test('tovidimage has a uniform playback clock and preserves irregular frame holds across loops and the audio cutoff', async t => {
  const delays = [73, 219, 51, 674];
  const frames = await Promise.all(['red', 'blue', 'red', 'blue'].map(background =>
    sharp({ create: { width: 32, height: 32, channels: 3, background } }).png().toBuffer()));
  const webp = await sharp(frames, { join: { animated: true } }).webp({ delay: delays }).toBuffer();
  let audio;
  const f = await fixture(t, { overrides: { readMedia: async ref => ref.kind === 'sticker' ? webp : audio } });
  await ff(f.dir, ['-f', 'lavfi', '-i', 'sine=duration=3.25', '-c:a', 'libopus', 'track.ogg']);
  audio = await readFile(path.join(f.dir, 'track.ogg'));
  const cycle = delays.reduce((sum, ms) => sum + ms, 0);
  for (const withSound of [false, true]) {
    f.advance(6000);
    const stickerMessage = { mimetype: 'image/webp', isAnimated: true };
    if (withSound) stickerMessage.audioMessage = { mimetype: 'audio/ogg; codecs=opus' };
    const [exported] = await f.send(quote('.tovidimage', { stickerMessage }));
    await writeFile(path.join(f.dir, 'export.mp4'), exported.video);
    const { stdout, stderr } = await ff(f.dir, ['-loglevel', 'info', '-i', 'export.mp4', '-map', '0:v:0', '-vf', 'scale=1:1,format=rgb24,showinfo',
      '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']);
    const pts = [...stderr.toString().matchAll(/\bn:\s*\d+\s+pts:\s*\d+\s+pts_time:([\d.]+)/g)].map(m => Number(m[1]));
    const duration = withSound ? 3250 : cycle;
    assert.equal(pts.length, stdout.length / 3);
    assert.ok(Math.abs(pts.length * 1000 / 60 - duration) < 1000 / 60);
    const changes = [];
    let previous;
    for (const [i, time] of pts.entries()) {
      assert.ok(Math.abs(time - i / 60) < 0.00001);
      const red = stdout[i * 3] > stdout[i * 3 + 2];
      if (red !== previous) changes.push(time * 1000);
      previous = red;
    }
    const expected = [];
    for (let page = 0, ms = 0; ms < duration; page++) { expected.push(ms); ms += delays[page % delays.length]; }
    assert.equal(changes.length, expected.length);
    for (const [i, ms] of expected.entries()) assert.ok(Math.abs(changes[i] - ms) <= 1000 / 60);
    if (withSound) {
      const { stdout: samples } = await ff(f.dir, ['-i', 'export.mp4', '-map', '0:a:0', '-ar', '48000', '-ac', '1', '-f', 's16le', 'pipe:1']);
      assert.ok(Math.abs(samples.length / 96000 - pts.length / 60) < 0.03);
    }
  }
});
