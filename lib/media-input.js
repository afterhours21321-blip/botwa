import { downloadContentFromMessage } from '@whiskeysockets/baileys';
import { addAbortSignal } from 'node:stream';
import { createHash } from 'node:crypto';
import { UserError, requireInput } from './errors.js';
import { readBounded } from './bytes.js';

export const maxMediaBytes = 12 * 1024 * 1024;

export { readBounded };

export function mediaRef({ type, node }) {
  if (!node || !['imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage', 'documentMessage'].includes(type)) return;
  const transport = type.slice(0, -7);
  const mime = typeof node.mimetype === 'string' ? node.mimetype.toLowerCase().split(';')[0].trim() : '';
  const file = transport === 'document' && ['', 'application/octet-stream'].includes(mime) ? node.fileName || '' : '';
  let kind = 'other';
  if (transport === 'sticker') kind = 'sticker';
  else if (transport === 'video' || ['image/gif', 'video/mp4', 'video/quicktime'].includes(mime) || /\.(gif|mp4|mov)$/i.test(file)) kind = 'motion';
  else if (transport === 'image' || ['image/jpeg', 'image/png', 'image/webp'].includes(mime) || /\.(jpe?g|png|webp)$/i.test(file)) kind = 'photo';
  else if (['audio/mpeg', 'audio/mp3', 'audio/x-mp3'].includes(mime) || /\.mp3$/i.test(file)) kind = 'mp3';
  const { fileLength, fileSha256, mediaKey, directPath, url } = node;
  return { kind, transport, node: { fileLength, fileSha256, mediaKey, directPath, url } };
}

export function validateMedia({ node }) {
  const size = Number(node.fileLength || 0);
  requireInput(Number.isSafeInteger(size) && size >= 0 && size <= maxMediaBytes, 'Media terlalu besar atau ukuran tidak valid (maksimal 12 MiB).');
  const key = typeof node.mediaKey === 'string' ? Buffer.from(node.mediaKey, 'base64') : node.mediaKey;
  const hasUrl = typeof node.url === 'string' && node.url.startsWith('https://mmg.whatsapp.net/');
  const hasPath = typeof node.directPath === 'string' && /^\/(?!\/)/.test(node.directPath);
  requireInput(key instanceof Uint8Array && key.length === 32 && (hasUrl || hasPath), 'Media dalam kutipan tidak tersedia. Kirim ulang lampiran dengan perintah pada caption.');
}

export async function readMedia(ref, download = downloadContentFromMessage, lifetime) {
  validateMedia(ref);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const signal = lifetime ? AbortSignal.any([lifetime, controller.signal]) : controller.signal;
  try {
    signal.throwIfAborted();
    const stream = await download(ref.node, ref.transport, { options: { timeout: 20000, signal, maxRedirects: 0 } });
    const data = await readBounded(addAbortSignal(signal, stream), maxMediaBytes);
    const size = Number(ref.node.fileLength || 0), hash = ref.node.fileSha256;
    if ((size && size !== data.length) || (hash != null && !createHash('sha256').update(data).digest().equals(Buffer.from(hash, 'base64')))) {
      throw new UserError('Isi media tidak cocok dengan lampiran. Kirim ulang file.', 'media_integrity');
    }
    return data;
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('Media tidak dapat diunduh dari WhatsApp. Kirim ulang lampirannya.', 'media_download');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export function formatOf(data) {
  if (data.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpeg';
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (/^GIF8[79]a$/.test(data.toString('ascii', 0, 6))) return 'gif';
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (data.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (data.toString('ascii', 0, 3) === 'ID3' || (data[0] === 255 && (data[1] & 0xe0) === 0xe0)) return 'mp3';
}
