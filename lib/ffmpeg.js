import ffmpeg from 'ffmpeg-static';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UserError } from './errors.js';

const exec = promisify(execFile);

export async function temporaryMedia(work) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bot-wa-'));
  try { return await work(dir); }
  finally { await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); }
}

export async function transcode(cwd, args, signal, input) {
  signal?.throwIfAborted();
  if (!ffmpeg) throw new UserError('FFmpeg tidak tersedia di server bot.', 'media_setup');
  try {
    const job = exec(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], {
      cwd, signal, windowsHide: true, timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024
    });
    const closed = new Promise(resolve => job.child.once('close', resolve));
    try { await Promise.all([job, input && pipeline(input, job.child.stdin, { signal })]); }
    finally { await closed; }
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code === 'ENOENT') throw new UserError('FFmpeg tidak tersedia di server bot.', 'media_setup');
    if (error.killed) throw new UserError('Pemrosesan media melewati batas waktu. Coba file yang lebih pendek.', 'media_timeout');
    throw new UserError('Media tidak dapat diproses. Cek format atau kirim file lain.', 'media_invalid');
  }
}
