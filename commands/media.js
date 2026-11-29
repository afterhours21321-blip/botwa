import { audioCommand } from '../lib/audio-workflow.js';
import { mediaRef } from '../lib/media-input.js';
import { checkAudio } from '../lib/media.js';
import { isEmoji } from '../lib/automation.js';
import { requireInput, limitedText } from '../lib/errors.js';

export default [
  {
    name: 'sticker', category: 'Media', cooldown: 6, description: 'Ubah foto, emoji, atau 10 detik pertama animasi/video menjadi stiker.', usage: '[emoji]',
    detail: 'Balas foto, GIF, WebP, MP4, atau satu emoji. Bisa juga sebagai caption media atau ketik satu emoji setelah perintah. Maksimal 12 MiB per lampiran.',
    async execute(sock, msg, args, ctx) {
      const ref = mediaRef(ctx.parts) || mediaRef(ctx.quoted);
      const emoji = args.join(' ') || (!ref && ctx.quoted.text);
      if (emoji && emoji.length <= 128 && isEmoji(emoji)) return ctx.heavy(async () => ctx.send(await ctx.services.makeEmojiSticker(emoji)));
      requireInput(!args.length && ['photo', 'motion'].includes(ref?.kind), `Balas foto, WebP, MP4, atau GIF dengan ${ctx.prefix}sticker (maksimal 12 MiB), atau ketik ${ctx.prefix}sticker 😎.`);
      await ctx.heavy(async () => ctx.send(await ctx.services.makeSticker(await ctx.services.readMedia(ref))));
    }
  },
  {
    name: 'toimg', category: 'Media', description: 'Ambil gambar PNG dari bingkai pertama stiker.', detail: 'Balas stiker dengan perintah ini.',
    async execute(sock, msg, args, ctx) {
      const ref = mediaRef(ctx.quoted);
      requireInput(!args.length && ref?.kind === 'sticker', `Balas stiker dengan ${ctx.prefix}toimg.`);
      await ctx.heavy(async () => ctx.send({ image: await ctx.services.stickerImage(await ctx.services.readMedia(ref)), mimetype: 'image/png' }));
    }
  },
  {
    name: 'audiosticker', category: 'Media', description: 'Buat stiker WhatsApp dengan suara yang bisa diketuk (beta).', usage: '[--split|cancel]',
    detail: 'Balas foto, lalu kirim MP3 dalam 5 menit (maks. 12 MiB). Bisa juga balas foto dengan dokumen MP3 ber-caption perintah ini. Audio utuh disertakan dalam satu stiker. Ketuk ikon suara untuk memutar; pemutaran klip panjang bergantung pada versi WhatsApp. Opsi --split membagi 30 detik pertama menjadi bagian hingga 10 detik.',
    execute: (sock, msg, args, ctx) => audioCommand(args, ctx)
  },
  {
    name: 'mp3info', category: 'Media', description: 'Periksa durasi dan ukuran file MP3.',
    detail: 'Balas MP3 dengan perintah ini atau gunakan sebagai caption dokumen MP3. Maksimal 12 MiB.',
    async execute(sock, msg, args, ctx) {
      const ref = mediaRef(ctx.parts) || mediaRef(ctx.quoted);
      requireInput(!args.length && ref?.kind === 'mp3', `Balas audio MP3 dengan ${ctx.prefix}mp3info atau gunakan sebagai caption dokumen MP3.`);
      await ctx.heavy(async () => {
        const data = await ctx.services.readMedia(ref);
        const { duration } = await checkAudio(data, 'audio/mpeg');
        const seconds = Math.round(duration);
        const clock = seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '< 1 detik';
        await ctx.reply(`*Info MP3*\nDurasi: ${clock}\nUkuran: ${Math.ceil(data.length / 1024)} KiB\n\nBuat stiker suara: ${ctx.prefix}menu audiosticker`);
      });
    }
  },
  {
    name: 'stickersound', category: 'Media', description: 'Ambil klip audio dari stiker suara yang dibalas.',
    detail: 'Balas stiker suara dengan perintah ini untuk menerima audionya saja.',
    async execute(sock, msg, args, ctx) {
      const track = ctx.quoted.type === 'stickerMessage' && ctx.quoted.node.audioMessage;
      requireInput(!args.length && track, `Balas stiker yang memiliki suara dengan ${ctx.prefix}stickersound.`);
      const mime = (track.mimetype || '').split(';')[0].trim().toLowerCase();
      requireInput(mime === 'audio/ogg' || mime === 'audio/mpeg', 'Format trek audio stiker ini tidak didukung.');
      await ctx.heavy(async () => {
        const audio = await ctx.services.readMedia(mediaRef({ type: 'audioMessage', node: track }));
        await checkAudio(audio, mime);
        await ctx.send({ audio, mimetype: mime === 'audio/ogg' ? 'audio/ogg; codecs=opus' : mime, ptt: false });
      });
    }
  },
  {
    name: 'stickerinfo', category: 'Media', description: 'Cek jenis, dimensi, dan keberadaan audio pada stiker.',
    detail: 'Balas stiker biasa, animasi, atau stiker suara dengan perintah ini.',
    async execute(sock, msg, args, ctx) {
      requireInput(!args.length && ctx.quoted.type === 'stickerMessage', `Balas stiker dengan ${ctx.prefix}stickerinfo.`);
      const s = ctx.quoted.node;
      const size = Number(s.fileLength);
      const dimensions = s.width > 0 && s.height > 0 ? `${s.width} × ${s.height}` : 'tidak tersedia';
      const track = s.audioMessage;
      await ctx.reply([`*Info stiker* · ${s.isAnimated ? 'animasi' : 'statis'}`, `Dimensi: ${dimensions}`,
        size > 0 && `Ukuran visual: ${Math.ceil(size / 1024)} KiB`, `Suara: ${track ? (track.seconds ? `${track.seconds} detik` : 'ada') : 'tidak ada'}`].filter(Boolean).join('\n'));
    }
  },
  {
    name: 'tts', category: 'Asisten', cooldown: 5, description: 'Bacakan teks sebagai pesan suara (Indonesia atau Inggris).',
    usage: '[--id|--en] [teks]', example: 'Selamat pagi semuanya',
    detail: 'Tanpa teks, balas pesan teks atau caption untuk membacakannya. Maksimal 300 karakter.',
    async execute(sock, msg, args, ctx) {
      let voice = 'id';
      if (args[0]?.startsWith('--')) {
        requireInput(['--en', '--id'].includes(args[0].toLowerCase()), 'Pilih bahasa --id atau --en.');
        voice = args.shift().slice(2).toLowerCase();
      }
      const text = limitedText(args.join(' ') || ctx.quoted.text, 300);
      await ctx.heavy(async () => ctx.send(await ctx.services.speak(text, voice)));
    }
  }
];
