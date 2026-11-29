import { mediaRef, validateMedia } from './media-input.js';
import { requireInput, UserError } from './errors.js';

export function audioHelp(prefix) {
  return `*Stiker suara · Foto + MP3*\n1. Balas foto dengan ${prefix}audiosticker.\n2. Kirim MP3 di chat ini dalam 5 menit (maks. 12 MiB per file).\n\nHasil: satu stiker dengan audio utuh. MP3 1 menit → stiker 1 menit.\nUntuk pratinjau 30 detik dalam bagian pendek: ${prefix}audiosticker --split\nBatalkan pilihan foto: ${prefix}audiosticker cancel`;
}

async function combine({ photo, split }, mp3, ctx) {
  await ctx.heavy(async () => {
    const image = await ctx.services.readMedia(photo);
    const audio = await ctx.services.readMedia(mp3);
    const parts = split ? await ctx.services.splitSoundSticker(image, audio) : [await ctx.services.makeSoundSticker(image, audio)];
    for (const [index, part] of parts.entries()) {
      try { await ctx.sendSoundSticker(part); }
      catch (error) {
        if (!index) throw error;
        ctx.memory.photos.delete(ctx.scopeKey);
        throw new UserError(`${index} dari ${parts.length} bagian terkirim. Pengiriman berhenti pada bagian ${index + 1}.`, 'sound_sticker_upload');
      }
    }
  });
  ctx.memory.photos.delete(ctx.scopeKey);
}

export async function audioCommand(args, ctx) {
  if (args.length === 1 && args[0] === 'cancel') {
    ctx.memory.photos.delete(ctx.scopeKey);
    return ctx.reply('Alur stiker suara dibatalkan.');
  }
  const split = args.length === 1 && args[0] === '--split';
  requireInput(!args.length || split, audioHelp(ctx.prefix));
  const refs = [mediaRef(ctx.parts), mediaRef(ctx.quoted)].filter(Boolean);
  const photo = refs.find(r => r.kind === 'photo');
  const mp3 = refs.find(r => r.kind === 'mp3');
  const pending = ctx.memory.photos.get(ctx.scopeKey);
  const selected = photo ? { photo, split } : pending && { photo: pending.photo, split: split || pending.split };
  if (mp3 && selected) return combine(selected, mp3, ctx);
  requireInput(photo && refs.length === 1, audioHelp(ctx.prefix));
  validateMedia(photo);
  ctx.memory.photos.set(ctx.scopeKey, { photo, split }, 300000);
  const result = split ? 'hingga 30 detik pertama · maks. 3 stiker' : 'satu stiker · durasi penuh';
  await ctx.reply(`*Foto dipilih · Menunggu MP3*\nKirim MP3 sebagai audio atau dokumen di chat ini dalam 5 menit.\n\nHasil: ${result}\nBatas file: 12 MiB\nBatalkan: ${ctx.prefix}audiosticker cancel`);
}

export async function continueAudio(ctx) {
  const selection = ctx.memory.photos.get(ctx.scopeKey);
  if (!selection) return false;
  const ref = mediaRef(ctx.parts);
  if (!ref || !['audio', 'document'].includes(ref.transport)) return false;
  requireInput(ref.kind === 'mp3', 'Masih menunggu file MP3. Pesan suara dan format lain tidak didukung.');
  await combine(selection, ref, ctx);
  return true;
}
