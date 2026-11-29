import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { lstat, realpath } from 'node:fs/promises';
import ffmpeg from 'ffmpeg-static';
import { proto, normalizeMessageContent } from '@whiskeysockets/baileys';
import { UserError } from './errors.js';

function inside(base, target) {
  const rel = path.relative(base, target);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

function checkSeparate(session, file) {
  if (![session, file].every(value => typeof value === 'string' && value.trim()) || inside(session, file) || inside(file, session)) {
    throw new UserError('Pisahkan lokasi sesi dan file data bot.', 'config_paths');
  }
}

async function physical(file) {
  try { return await realpath(file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const entry = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
    const parent = path.dirname(file);
    if (entry || parent === file) throw new UserError('Lokasi penyimpanan tidak valid.', 'config_paths');
    return path.join(await physical(parent), path.basename(file));
  }
}

export async function checkStoragePaths(config, backup) {
  const session = await physical(path.resolve(config.sessionDir));
  for (const file of backup === undefined ? [config.dataFile] : [config.dataFile, backup]) {
    checkSeparate(config.sessionDir, file);
    checkSeparate(session, await physical(path.resolve(file)));
  }
}

export function validateConfig(config) {
  const validPrefix = p => typeof p === 'string' && p.length > 0 && !/\s/.test(p);
  if (!validPrefix(config.prefix) || !Array.isArray(config.aliases ?? []) || !(config.aliases ?? []).every(validPrefix) ||
      !Number.isSafeInteger(config.cooldownSeconds) || config.cooldownSeconds < 0) throw new UserError('Periksa config.js.', 'config_invalid');
  checkSeparate(config.sessionDir, config.dataFile);
  const spam = config.antiSpam;
  if (typeof spam?.enabled !== 'boolean' || (spam.enabled && (!['warn', 'delete', 'kick'].includes(spam.action) ||
      !['window', 'cooldown', 'commands', 'stickers', 'flood'].every(k => Number.isSafeInteger(spam[k]) && spam[k] > 0)))) {
    throw new UserError('Periksa konfigurasi anti-spam.', 'config_invalid');
  }
}

export async function checkMediaSetup() {
  const sample = { audioStickerMessage: { message: { stickerMessage: { audioMessage: { seconds: 1 } } } } };
  const decoded = proto.Message.decode(proto.Message.encode(proto.Message.fromObject(sample)).finish());
  if (normalizeMessageContent(decoded)?.stickerMessage?.audioMessage?.seconds !== 1) throw new UserError('Periksa patch Baileys.', 'sound_sticker_setup');
  try {
    const { stdout } = await promisify(execFile)(ffmpeg, ['-hide_banner', '-encoders'], { windowsHide: true, timeout: 5000 });
    const available = new Set(stdout.split('\n').map(line => line.trim().split(/\s+/)[1]));
    if (!['libwebp', 'libwebp_anim', 'libopus', 'libx264', 'aac'].every(codec => available.has(codec))) throw new Error();
  }
  catch { throw new UserError('Periksa instalasi FFmpeg.', 'media_setup'); }
}
