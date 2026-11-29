import { sendSoundSticker } from './sound-sticker.js';
import { errorCode } from './log.js';
import { UserError } from './errors.js';

export function createStickerOutput(sock, jid, quoted, signal, log) {
  let lastSticker, previews;
  return {
    async send(content) {
      signal.throwIfAborted();
      try {
        const sent = await sock.sendMessage(jid, content, { quoted });
        if (content.sticker) lastSticker = sent ?? quoted;
        return sent;
      } catch (error) {
        if (!content.sticker || signal.aborted || error instanceof UserError) throw error;
        throw new UserError('Stiker gagal dikirim. Coba lagi sebentar.', 'sticker_send');
      }
    },
    async sendSoundSticker(media) {
      const sent = await sendSoundSticker(sock, quoted, media, signal, previews ??= new Map());
      lastSticker = sent;
      return sent;
    },
    async finish() {
      if (!lastSticker || signal.aborted) return;
      const sticker = lastSticker;
      lastSticker = undefined;
      try { await sock.sendMessage(jid, { text: 'made by Ryuu' }, { quoted: sticker }); }
      catch (error) {
        log('sticker.brand.error', { result: errorCode(error) });
      }
    }
  };
}
