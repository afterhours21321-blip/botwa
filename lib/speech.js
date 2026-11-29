import { writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { temporaryMedia, transcode } from './ffmpeg.js';
import { requireInput } from './errors.js';

let engine;
async function loadEngine() {
  const { default: initialize } = await import('@echogarden/espeak-ng-emscripten');
  const module = await initialize({ print() {}, printErr() {} });
  return new module.eSpeakNGWorker();
}

export async function speak(text, voice, signal) {
  const synth = await (engine ??= loadEngine().catch(error => { engine = undefined; throw error; }));
  signal?.throwIfAborted();
  synth.set_voice(voice === 'en' ? 'en-us' : 'id');
  const chunks = [];
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  synth.synthesize(escaped, samples => {
    if (samples?.length) chunks.push(Buffer.from(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)));
  });
  const pcm = Buffer.concat(chunks);
  requireInput(pcm.length > 0, 'Tidak ada teks yang bisa dibacakan.');
  return temporaryMedia(async dir => {
    await writeFile(path.join(dir, 'voice.pcm'), pcm);
    await transcode(dir, ['-f', 's16le', '-ar', '22050', '-ac', '1', '-i', 'voice.pcm', '-c:a', 'libopus', '-ar', '48000', '-b:a', '32k', '-application', 'voip', 'voice.ogg'], signal);
    return { audio: await readFile(path.join(dir, 'voice.ogg')), mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds: Math.ceil(pcm.length / 44100) };
  });
}
