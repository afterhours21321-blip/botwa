import sharp from 'sharp';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseBuffer } from 'music-metadata';
import { formatOf, maxMediaBytes } from './media-input.js';
import { temporaryMedia, transcode } from './ffmpeg.js';
import { requireInput, UserError } from './errors.js';

const pixels = 24000000;
const seconds = 10;
const stillLimit = 100 * 1024;
const motionLimit = 500 * 1024;
const image = data => sharp(data, { limitInputPixels: pixels, failOn: 'error' });
const square = (data, background) => image(data).rotate().resize(512, 512, { fit: 'contain', background });

async function decodeImage(work) {
  try { return await work(); }
  catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('Gambar rusak atau resolusinya terlalu besar (maksimal 24 MP).', 'media_invalid');
  }
}

async function staticSticker(data) {
  for (const quality of [82, 55, 32, 15]) {
    const sticker = await decodeImage(() => square(data, '#00000000').webp({ quality, alphaQuality: quality }).toBuffer());
    if (sticker.length <= stillLimit) return { sticker, isAnimated: false, width: 512, height: 512 };
  }
  throw new UserError('Gambar terlalu rumit untuk batas stiker 100 KiB. Coba gambar lain.');
}

export async function makeSticker(data, signal) {
  signal?.throwIfAborted();
  const format = formatOf(data);
  if (['jpeg', 'png', 'webp'].includes(format)) return staticSticker(data);
  requireInput(['mp4', 'gif'].includes(format), 'Format stiker: JPG, PNG, WebP, GIF, atau video MP4.');
  return temporaryMedia(async dir => {
    await writeFile(path.join(dir, 'input'), data);
    for (const [fps, quality] of [[12, 65], [8, 42], [5, 25]]) {
      const filter = `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1`;
      await transcode(dir, ['-protocol_whitelist', 'file', '-max_pixels', String(pixels), '-f', format === 'mp4' ? 'mov' : 'gif', '-i', 'input',
        '-map', '0:v:0', '-t', String(seconds), '-an', '-vf', filter, '-threads', '2', '-c:v', 'libwebp_anim', '-quality', String(quality), '-loop', '0', 'out.webp'], signal);
      const sticker = await readFile(path.join(dir, 'out.webp'));
      const meta = await decodeImage(() => image(sticker).metadata());
      if (!(meta.pages > 1)) return staticSticker(sticker);
      if (sticker.length <= motionLimit) return { sticker, isAnimated: true, width: 512, height: 512 };
    }
    throw new UserError('Animasi melebihi 500 KiB. Coba klip yang lebih pendek atau sederhana.');
  });
}

export async function stickerImage(data) {
  requireInput(formatOf(data) === 'webp', 'Balas stiker WebP WhatsApp.');
  return decodeImage(() => image(data).resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).png().toBuffer());
}

export async function checkAudio(data, mime) {
  const metadata = await parseBuffer(data, { mimeType: mime }, { duration: true, skipCovers: true }).catch(() => null);
  const codec = metadata?.format.codec || '';
  const valid = mime === 'audio/mpeg' ? formatOf(data) === 'mp3' && /Layer 3$/.test(codec) :
    mime === 'audio/ogg' && data.subarray(0, 4).toString() === 'OggS' && /^opus$/i.test(codec);
  requireInput(valid && Number.isFinite(metadata.format.duration) && metadata.format.duration > 0, 'MP3 atau trek Opus rusak atau tidak sesuai dengan format lampiran.');
  return metadata.format;
}

export async function checkDownload(data, format, signal) {
  requireInput(formatOf(data) === format, 'Isi file tidak sesuai dengan format media yang didukung.');
  if (format === 'mp3') return checkAudio(data, 'audio/mpeg');
  if (format !== 'mp4') return decodeImage(() => image(data).resize(1, 1).raw().toBuffer());
  await temporaryMedia(async dir => {
    await writeFile(path.join(dir, 'video.mp4'), data);
    await transcode(dir, ['-abort_on', 'empty_output', '-protocol_whitelist', 'file', '-max_pixels', String(pixels), '-f', 'mov', '-i', 'video.mp4',
      '-map', '0:v:0', '-frames:v', '1', '-an', '-f', 'null', '-'], signal);
  });
}

async function photoOnlyAnimation(dir, durationMs, signal) {
  for (const quality of [78, 52, 32]) {
    await transcode(dir, ['-loop', '1', '-framerate', `2000/${durationMs}`, '-i', 'frame.png', '-frames:v', '2', '-an',
      '-threads', '2', '-c:v', 'libwebp', '-quality', String(quality), '-loop', '0', 'sticker.webp'], signal);
    const sticker = await readFile(path.join(dir, 'sticker.webp'));
    if (sticker.length <= motionLimit) return sticker;
  }
  throw new UserError('Stiker suara melebihi batas animasi 500 KiB. Coba foto yang lebih sederhana.');
}

const sampleRate = 48000;
const splitPreviewSeconds = 30;
const minClipSeconds = 0.25;
const minClipMessage = 'Gunakan MP3 dengan durasi minimal 0,25 detik.';

async function splitAudioInputs(dir, input, signal) {
  await transcode(dir, [...input, '-map', '0:a:0', '-t', String(splitPreviewSeconds), '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'track.pcm'], signal);
  const samples = (await stat(path.join(dir, 'track.pcm'))).size / Float32Array.BYTES_PER_ELEMENT;
  requireInput(samples >= minClipSeconds * sampleRate, minClipMessage);
  const count = Math.ceil(samples / (seconds * sampleRate));
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor(i * samples / count), end = Math.floor((i + 1) * samples / count);
    return ['-f', 'f32le', '-ar', String(sampleRate), '-ac', '1', '-i', 'track.pcm', '-af', `atrim=start_sample=${start}:end_sample=${end},asetpts=PTS-STARTPTS`];
  });
}

async function renderSoundStickers(photo, audio, split, signal) {
  signal?.throwIfAborted();
  requireInput(['jpeg', 'png', 'webp'].includes(formatOf(photo)), 'Gunakan foto JPG, PNG, atau WebP.');
  requireInput(formatOf(audio) === 'mp3', 'Lampiran audio harus MP3 asli, bukan pesan suara.');
  await checkAudio(audio, 'audio/mpeg');
  const frame = await decodeImage(() => square(photo, '#00000000').png().toBuffer());
  return temporaryMedia(async dir => {
    await Promise.all([writeFile(path.join(dir, 'frame.png'), frame), writeFile(path.join(dir, 'audio.mp3'), audio)]);
    const mp3 = ['-f', 'mp3', '-i', 'audio.mp3'];
    const inputs = split ? await splitAudioInputs(dir, mp3, signal) : [[...mp3, '-map', '0:a:0']];
    const parts = [];
    const previews = new Map();
    for (const input of inputs) {
      await transcode(dir, [...input, '-vn', '-map_metadata', '-1', '-ac', '1', '-ar', String(sampleRate), '-c:a', 'libopus', '-b:a', '48k', 'clip.ogg'], signal);
      const track = path.join(dir, 'clip.ogg');
      requireInput((await stat(track)).size <= maxMediaBytes, 'Audio hasil konversi melebihi 12 MiB. Gunakan MP3 yang lebih pendek.');
      const clip = await readFile(track);
      const { format } = await parseBuffer(clip, { mimeType: 'audio/ogg' }, { duration: true });
      const duration = format.duration;
      requireInput(Number.isFinite(duration) && duration >= minClipSeconds, minClipMessage);
      const ms = Math.round(duration * 1000);
      if (!previews.has(ms)) previews.set(ms, await photoOnlyAnimation(dir, ms, signal));
      parts.push({ sticker: previews.get(ms), audio: clip, seconds: Math.ceil(duration) });
    }
    return parts;
  });
}

export async function makeSoundSticker(photo, audio, signal) {
  const [sticker] = await renderSoundStickers(photo, audio, false, signal);
  return sticker;
}

export function splitSoundSticker(photo, audio, signal) {
  return renderSoundStickers(photo, audio, true, signal);
}
