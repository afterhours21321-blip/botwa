import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import ffmpeg from 'ffmpeg-static';
import { fixture, bob, alice, otherGroup } from '../test-support/bot.js';
import { askAI } from '../lib/ai.js';
import { downloadPublic } from '../lib/downloader.js';
import { maxMediaBytes } from '../lib/media-input.js';

test('an oversized AI response is rejected without echoing the provider body', async () => {
  await assert.rejects(askAI({ apiKey: 'fixture', model: 'fixture' }, [], () => new Response('x'.repeat(131073))), { code: 'ai_response' });
});

test('AI calls only the configured provider with explicit prompts, and translates provider errors', async () => {
  const config = { apiKey: 'mock-secret', model: 'test-model' };
  const messages = [{ role: 'user', content: 'halo' }];
  const output = await askAI(config, messages, (url, options) => {
    assert.equal(new URL(url).hostname, 'api.openai.com'); assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer mock-secret');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'test-model'); assert.deepEqual(body.messages.slice(1), messages); assert.equal(body.store, false);
    return Response.json({ choices: [{ message: { content: '  jawaban  ' } }] });
  });
  assert.equal(output, 'jawaban');
  await assert.rejects(askAI({}, messages, () => assert.fail()), /OPENAI_API_KEY/);
  await assert.rejects(askAI(config, messages, () => new Response('private provider detail', { status: 429 })), /Kuota AI/);
  await assert.rejects(askAI(config, messages, () => Response.json({ choices: [] })), /tidak mengirim jawaban/);
});

test('AI history follows only the requesting user in the current chat; reset, expiry and log redaction hold', async t => {
  const requests = [];
  const f = await fixture(t, { overrides: { askAI: async (_, messages) => {
    requests.push(messages);
    if (messages.at(-1).content === 'gagal') throw new Error('SECRET-KEY private-url@example.org');
    return 'private-answer';
  } } });
  await f.send('private regular conversation');
  await f.send('.ai private-question');
  await f.send('.ai other', bob); await f.send('.ai other', alice, otherGroup);
  assert.deepEqual(requests.map(r => r.length), [1, 1, 1]);
  f.advance(8000); await f.send('.ai lanjut');
  assert.deepEqual(requests.at(-1).map(m => m.content), ['private-question', 'private-answer', 'lanjut']);
  f.advance(8000); await f.send('.ai reset');
  f.advance(8000); await f.send('.ai lagi'); assert.equal(requests.at(-1).length, 1);
  f.advance(600001); const [error] = await f.send('.ai gagal');
  assert.equal(requests.at(-1).length, 1);
  assert.match(error.text, /gagal diproses/); assert.doesNotMatch(error.text, /SECRET/);
  assert.ok(f.records.some(r => r.event === 'command.error' && r.command === 'ai' && r.result === 'internal'));
  assert.doesNotMatch(JSON.stringify(f.records), /private|SECRET|example\.org|whatsapp\.net|@g\.us/);
});

test('Commons file pages and Internet Archive downloads follow platform redirects and send the correct media type', async t => {
  const jpg = await sharp({ create: { width: 16, height: 12, channels: 3, background: 'blue' } }).jpeg().toBuffer();
  const urls = [];
  const f = await fixture(t, { overrides: { downloadPublic: input => downloadPublic(input, url => {
    urls.push(url.href);
    return urls.length === 1 ? Response.redirect('https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg') : new Response(jpg, { headers: { 'Content-Type': 'image/jpeg' } });
  }) } });
  const [result] = await f.send('.download https://commons.wikimedia.org/wiki/File:Example.jpg');
  assert.deepEqual(result.image, jpg); assert.equal(result.mimetype, 'image/jpeg');
  assert.equal(urls[0], 'https://commons.wikimedia.org/wiki/Special:Redirect/file/Example.jpg');
  const { stdout: tone } = await promisify(execFile)(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=0.5', '-f', 'mp3', 'pipe:1'], { encoding: 'buffer', timeout: 10000 });
  const mp3 = await downloadPublic('https://archive.org/download/collection/song.mp3', url => url.hostname === 'archive.org' ?
    Response.redirect('https://ia800000.us.archive.org/items/collection/song.mp3') : new Response(tone, { headers: { 'Content-Type': 'audio/mpeg' } }));
  assert.equal(mp3.mimetype, 'audio/mpeg'); assert.ok(mp3.audio);
  const { stdout: video } = await promisify(execFile)(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=32x32:d=0.2',
    '-c:v', 'libx264', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'], { encoding: 'buffer', timeout: 10000 });
  const downloaded = await downloadPublic('https://archive.org/download/collection/movie.mp4', () => new Response(video));
  assert.deepEqual(downloaded.video, video); assert.equal(downloaded.mimetype, 'video/mp4');
});

test('download rejects untrusted hosts at every hop, invalid files and oversized responses', async () => {
  const url = 'https://archive.org/download/example/test.mp4';
  for (const input of ['http://archive.org/download/a/a.mp4', 'https://unrelated.example/video.mp4', 'https://user@archive.org/download/a/a.mp4', 'https://archive.org/details/a']) {
    await assert.rejects(downloadPublic(input, () => assert.fail('unexpected request')), /Gunakan/);
  }
  let requests = 0;
  await assert.rejects(downloadPublic(url, () => { requests++; return Response.redirect('https://elsewhere.example/file.mp4'); }), /di luar platform/);
  assert.equal(requests, 1);
  await assert.rejects(downloadPublic(url, () => new Response('huge', { headers: { 'Content-Length': String(maxMediaBytes + 1) } })), /12 MiB/);
  await assert.rejects(downloadPublic(url, () => new Response(new Uint8Array(maxMediaBytes + 1))), /12 MiB/);
  await assert.rejects(downloadPublic(url, () => new Response('not media')), /tidak sesuai/);
  await assert.rejects(downloadPublic(url, () => new Response(Buffer.from('000000186674797069736f6d', 'hex'))), { code: 'media_invalid' });
  await assert.rejects(downloadPublic('https://archive.org/download/example/test.mp3', () => new Response('ID3audio')), /rusak/);
});
