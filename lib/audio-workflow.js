import { mediaRef, validateMedia } from './media-input.js';
import { requireInput, UserError } from './errors.js';

export function audioHelp(prefix) {
  return `*Stiker suara · Pilih media*\n1. Kirim foto atau stiker tanpa suara (statis atau animasi) di chat ini dalam 5 menit. GIF dan MP4 juga bisa.\n2. Setelah media dipilih, kirim MP3 (maks. 12 MiB per file).\n\nBalas foto atau stiker tanpa suara dengan ${prefix}audiosticker untuk langsung memilihnya. Audio disertakan utuh; untuk pratinjau 30 detik gunakan ${prefix}audiosticker --split.\nBatalkan: ${prefix}audiosticker cancel`;
}

const selectionMs = 5 * 60 * 1000;
const isVisual = ref => ['photo', 'motion', 'sticker'].includes(ref.kind);

function selectionRef(parts) {
  requireInput(!(parts.type === 'stickerMessage' && parts.node?.audioMessage), 'Stiker ini sudah memiliki suara. Pilih foto atau stiker tanpa suara.');
  return mediaRef(parts);
}

async function selectVisual(visual, split, prefix, ctx) {
  validateMedia(visual);
  ctx.memory.photos.set(ctx.scopeKey, { visual, split, prefix }, selectionMs);
  const label = { photo: 'Foto', motion: 'Animasi/video', sticker: 'Stiker tanpa suara' }[visual.kind];
  const result = split ? 'hingga 30 detik pertama · maks. 3 stiker' : 'satu stiker · durasi penuh';
  await ctx.reply(`*${label} dipilih · Menunggu MP3*\nKirim MP3 sebagai audio atau dokumen di chat ini dalam 5 menit.\n\nHasil: ${result}\nBatas file: 12 MiB\nBatalkan: ${prefix}audiosticker cancel`);
}

async function combine({ visual, split }, mp3, ctx) {
  await ctx.heavy(async () => {
    const image = await ctx.services.readMedia(visual);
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
  const refs = [ctx.parts, ctx.quoted].map(selectionRef).filter(Boolean);
  if (!refs.length) {
    ctx.memory.photos.set(ctx.scopeKey, { split, prefix: ctx.prefix }, selectionMs);
    return ctx.reply(audioHelp(ctx.prefix));
  }
  const visual = refs.find(isVisual);
  const mp3 = refs.find(r => r.kind === 'mp3');
  const pending = ctx.memory.photos.get(ctx.scopeKey);
  const selected = visual || pending?.visual;
  const useSplit = split || Boolean(pending?.split && (!visual || !pending.visual));
  if (mp3 && selected) return combine({ visual: selected, split: useSplit }, mp3, ctx);
  requireInput(visual && refs.length === 1, audioHelp(ctx.prefix));
  return selectVisual(visual, useSplit, ctx.prefix, ctx);
}

export async function continueAudio(ctx) {
  const selection = ctx.memory.photos.get(ctx.scopeKey);
  if (!selection) return false;
  const ref = selection.visual ? mediaRef(ctx.parts) : selectionRef(ctx.parts);
  if (ref && !selection.visual) {
    requireInput(isVisual(ref), 'Pilih foto atau stiker tanpa suara dulu, lalu kirim MP3.');
    await selectVisual(ref, selection.split, selection.prefix, ctx);
    return true;
  }
  if (!ref || !['audio', 'document'].includes(ref.transport)) return false;
  requireInput(ref.kind === 'mp3', 'Masih menunggu file MP3. Pesan suara dan format lain tidak didukung.');
  await combine(selection, ref, ctx);
  return true;
}
