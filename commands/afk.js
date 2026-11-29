import { leaveAfk, setAfk } from '../lib/afk.js';
import { limitedText, requireInput } from '../lib/errors.js';

export default [
  {
    name: 'afk', category: 'Pribadi', description: 'Beri tahu orang yang menandai atau membalasmu di grup.',
    usage: '[alasan]', example: 'Sedang rapat',
    async execute(sock, msg, args, ctx) {
      await setAfk(ctx, args.length ? limitedText(args.join(' '), 160, 'Alasan') : '');
      await ctx.reply('AFK aktif. Alasan ditampilkan saat kamu ditandai/dibalas. Kirim pesan berikutnya untuk kembali.');
    }
  },
  {
    name: 'back', category: 'Pribadi', description: 'Matikan status AFK.',
    async execute(sock, msg, args, ctx) {
      requireInput(!args.length, `Gunakan ${ctx.prefix}back`);
      await ctx.reply(await leaveAfk(ctx) ? 'Selamat kembali! AFK dinonaktifkan.' : 'Kamu tidak sedang AFK.');
    }
  }
];
