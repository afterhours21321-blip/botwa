import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { generateWAMessageFromContent, getMediaKeys, prepareWAMessageMedia, proto } from '@whiskeysockets/baileys';
import { UserError } from './errors.js';

const opus = 'audio/ogg; codecs=opus';
const windowBytes = 64 * 1024;

async function audioSidecar(blob, media) {
  if (!createHash('sha256').update(blob).digest().equals(media.fileEncSha256)) {
    throw new UserError('Audio unggahan tidak cocok. Kirim ulang MP3.', 'sound_sticker_upload');
  }
  const { iv, macKey } = await getMediaKeys(media.mediaKey, 'audio');
  const signatures = [];
  for (let start = 0; start < blob.length; start += windowBytes) {
    const prefix = start ? blob.subarray(start - 16, start) : iv;
    signatures.push(createHmac('sha256', macKey).update(prefix).update(blob.subarray(start, start + windowBytes)).digest().subarray(0, 10));
  }
  return Buffer.concat(signatures);
}

export async function sendSoundSticker(sock, quoted, { sticker, audio, seconds }, signal, previews) {
  signal?.throwIfAborted();
  if (!('audioStickerMessage' in proto.Message.prototype) || !('audioMessage' in proto.Message.StickerMessage.prototype)) {
    throw new UserError('Dukungan stiker suara belum terpasang. Pengelola: jalankan npm run postinstall dan mulai ulang bot.', 'sound_sticker_setup');
  }
  const jid = quoted.key.remoteJid;
  let encryptedAudio;
  const options = { jid, upload: sock.waUploadToServer, mediaUploadTimeoutMs: 30000 };
  const [visual, track] = await Promise.allSettled([
    previews?.get(sticker) ?? prepareWAMessageMedia({ sticker, mimetype: 'image/webp', width: 512, height: 512, isAnimated: true }, options),
    prepareWAMessageMedia({ audio, mimetype: opus, seconds }, { ...options, upload: async (file, uploadOptions) => {
      encryptedAudio = await readFile(file);
      return sock.waUploadToServer(file, uploadOptions);
    } })
  ]);
  signal?.throwIfAborted();
  if (visual.status === 'rejected' || track.status === 'rejected') {
    throw new UserError('Unggahan stiker atau audio gagal. Coba kirim ulang MP3.', 'sound_sticker_upload');
  }
  previews?.set(sticker, visual.value);
  const stickerMessage = proto.Message.StickerMessage.create({ ...visual.value.stickerMessage });
  const { audioMessage } = track.value;
  audioMessage.streamingSidecar = await audioSidecar(encryptedAudio, audioMessage);
  stickerMessage.audioMessage = audioMessage;
  const outgoing = generateWAMessageFromContent(jid, { audioStickerMessage: { message: { stickerMessage } } }, { userJid: (sock.authState?.creds?.me ?? sock.user).id, quoted });
  signal?.throwIfAborted();
  try { await sock.relayMessage(jid, outgoing.message, { messageId: outgoing.key.id }); }
  catch {
    signal?.throwIfAborted();
    throw new UserError('Stiker suara gagal dikirim. Coba kirim ulang MP3.', 'sound_sticker_send');
  }
  return outgoing;
}
