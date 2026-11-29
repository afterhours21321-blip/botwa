import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { transcode, temporaryMedia } from '../lib/ffmpeg.js';
import { stat } from 'node:fs/promises';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';
import { parseBuffer } from 'music-metadata';
import { fixture, quote } from '../test-support/bot.js';
import { makeSticker } from '../lib/media.js';
import { maxMediaBytes, readMedia } from '../lib/media-input.js';

const exec = promisify(execFile);
const ff = (cwd, args) => exec(ffmpeg, ['-nostdin', '-hide_banner', '-y', ...args], { cwd, encoding: 'buffer', windowsHide: true, timeout: 30000 });
const photo = { imageMessage: { mimetype: 'image/png', mediaKey: Buffer.alloc(32), directPath: '/test/photo' } };
const red = () => sharp({ create: { width: 96, height: 64, channels: 3, background: '#e40808' } }).png().toBuffer();

test('image, video and GIF commands produce valid WhatsApp WebP files, and toimg decodes the first frame', async t => {
  let source = await red();
  const f = await fixture(t, { overrides: { readMedia: async () => source } });
  const [still] = await f.send(quote('.sticker', photo));
  const meta = await sharp(still.sticker).metadata();
  assert.equal(meta.format, 'webp'); assert.equal(meta.width, 512); assert.equal(meta.height, 512);
  assert.ok(still.sticker.length <= 100 * 1024); assert.equal(still.isAnimated, false);
  for (const format of ['gif', 'mp4']) {
    const duration = format === 'gif' ? '1' : '11';
    const codec = format === 'gif' ? [] : ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'];
    await ff(f.dir, ['-f', 'lavfi', '-i', 'testsrc2=size=64x48:rate=8', '-t', duration, ...codec, `moving.${format}`]);
    source = await readFile(path.join(f.dir, `moving.${format}`));
    f.advance(6100);
    const [motion] = await f.send(format === 'gif' ? { documentMessage: { mimetype: 'image/gif', caption: '.sticker' } }
      : quote('.sticker', { videoMessage: { mimetype: 'video/mp4', gifPlayback: true } }));
    assert.ok(motion.sticker, motion.text); assert.equal(motion.isAnimated, true);
    const info = await sharp(motion.sticker).metadata();
    assert.equal(info.width, 512); assert.ok(info.pages > 1); assert.ok(info.delay.reduce((a, b) => a + b) <= 10000);
    assert.ok(motion.sticker.length <= 500 * 1024);
    source = motion.sticker;
    const [png] = await f.send(quote('.toimg', { stickerMessage: { mimetype: 'image/webp' } }));
    const first = await sharp(png.image).metadata();
    assert.equal(first.format, 'png'); assert.equal(first.height, 512); assert.equal(first.pages ?? 1, 1);
  }
  await assert.rejects(makeSticker(Buffer.from('wrong-format')), /Format stiker/);
});

test('WhatsApp download checks both declared and streamed bytes and selects the document decryption type', async () => {
  const ref = { transport: 'document', node: { fileLength: maxMediaBytes + 1, mediaKey: Buffer.alloc(32), directPath: '/v/file' } };
  await assert.rejects(readMedia(ref, () => assert.fail('large file must not be requested')), /12 MiB/);
  ref.node.fileLength = '0';
  await assert.rejects(readMedia(ref, async () => Readable.from([Buffer.alloc(maxMediaBytes), Buffer.alloc(1)])), /12 MiB/);
  const result = await readMedia(ref, async (_, type) => { assert.equal(type, 'document'); return Readable.from([Buffer.from('small')]); });
  assert.equal(result.toString(), 'small');
  await assert.rejects(readMedia({ ...ref, node: {} }), /Kirim ulang/);
});

test('offline Indonesian and English TTS return Opus voice notes; original Brat commands still render', async t => {
  const f = await fixture(t);
  for (const text of ['Selamat pagi', '--en Good morning']) {
    f.advance(6000);
    const [voice] = await f.send(`.tts ${text}`);
    assert.equal(voice.ptt, true); assert.equal(voice.mimetype, 'audio/ogg; codecs=opus');
    const { format } = await parseBuffer(voice.audio, { mimeType: 'audio/ogg' });
    assert.match(format.codec, /opus/i); assert.ok(format.duration > 0.2);
  }
  f.advance(6000);
  assert.match((await f.send('.tts --zz hello'))[0].text, /Pilih bahasa/);
  for (const name of ['brat', 'bratvid']) {
    const messages = await f.send(`.${name} Halo`);
    const meta = await sharp(messages.at(-1).sticker).metadata();
    assert.equal(meta.format, 'webp'); assert.equal(meta.width, 512);
    if (name === 'bratvid') { assert.ok(meta.pages > 1); assert.ok(Math.abs(meta.delay.reduce((a,b) => a+b, 0) - 1167) < 35); }
  }
});

test('WhatsApp media must match its supplied digest and declared size, including same-size mismatches', async () => {
  const data = Buffer.from('unit fixture');
  const node = { mediaKey: Buffer.alloc(32), directPath: '/test/media', fileLength: data.length, fileSha256: createHash('sha256').update(data).digest() };
  const read = (n, bytes) => readMedia({ node: n, transport: 'image' }, async () => Readable.from([bytes]));
  assert.deepEqual(await read(node, data), data);
  await assert.rejects(read(node, Buffer.alloc(data.length)), { code: 'media_integrity' });
  await assert.rejects(read({ ...node, fileSha256: undefined }, data.subarray(1)), { code: 'media_integrity' });
});

test('cancelling a running FFmpeg job waits for its child to close and removes the work directory', { timeout: 6000 }, async () => {
  const ctl = new AbortController(), jobs = channel('child_process'); let closed = false, directory;
  const listen = ({ process: child }) => {
    child.once('spawn', () => ctl.abort()); child.once('close', () => { closed = true; });
  };
  jobs.subscribe(listen);
  try {
    await assert.rejects(temporaryMedia(dir => {
      directory = dir;
      return transcode(dir, ['-re', '-f', 'lavfi', '-i', 'sine=duration=3', '-f', 'null', '-'], ctl.signal);
    }), { name: 'AbortError' });
    assert.ok(closed); await assert.rejects(stat(directory), { code: 'ENOENT' });
  } finally { jobs.unsubscribe(listen); }
});

test('reply-to-read TTS honors the language flag, explicit text precedence, and the same length limit', async t => {
  const spoken = [];
  const f = await fixture(t, { overrides: { speak: async (text, lang) => { spoken.push([text, lang]); return { audio: Buffer.of(1), ptt: true }; } } });
  await f.send(quote('!tts --EN', { conversation: 'Good morning' })); f.advance(5000);
  await f.send(quote('.tts pesan baru', { imageMessage: { caption: 'old caption' } })); f.advance(5000);
  assert.match((await f.send(quote('.tts', { conversation: 'x'.repeat(301) })))[0].text, /300/);
  assert.deepEqual(spoken, [['Good morning', 'en'], ['pesan baru', 'id']]);
});
