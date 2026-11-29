import { addReminder, cancelReminder, moveReminder, myReminders } from '../lib/reminders.js';
import { requireInput } from '../lib/errors.js';
import { personalIds } from '../lib/utils.js';

export default {
  name: 'remind', category: 'Pribadi', description: 'Jadwalkan, lihat, atau batalkan pengingat di chat ini.',
  usage: '<durasi> <pesan> | list | move <id> <durasi> | cancel <id>', example: '15m Minum air',
  async execute(sock, msg, [op, ...args], ctx) {
    if (ctx.group) {
      const ids = await personalIds(ctx);
      ctx = { ...ctx, ids, actor: ids.find(id => id.endsWith('@s.whatsapp.net')) || ctx.sender };
    }
    op = op?.toLowerCase();
    if (op === 'list') {
      requireInput(!args.length, `Gunakan ${ctx.prefix}remind list`);
      const items = myReminders(ctx);
      return ctx.reply(items.length ? items.map(r => {
        const minutes = Math.ceil((r.due - ctx.now()) / 60000);
        return `${r.id} · ${minutes > 0 ? `${minutes} menit lagi` : 'menunggu pengiriman'} · ${new Date(r.due).toISOString()}\n${r.text}`;
      }).join('\n\n') : 'Tidak ada pengingat di chat ini.');
    }
    if (op === 'move') {
      requireInput(args.length === 2 && /^[a-f0-9]{16}$/.test(args[0]), `Gunakan ${ctx.prefix}remind move <id> <durasi>.`);
      await moveReminder(ctx, args[0], args[1]);
      return ctx.reply(`Pengingat dijadwalkan ulang: ${args[1]} dari sekarang. ID: ${args[0]}`);
    }
    if (op === 'cancel') {
      requireInput(args.length === 1 && /^[a-f0-9]{16}$/.test(args[0]), `Gunakan ID dari ${ctx.prefix}remind list.`);
      await cancelReminder(ctx, args[0]);
      return ctx.reply('Pengingat dibatalkan.');
    }
    const id = await addReminder(ctx, op || '', args.join(' '));
    await ctx.reply(`Pengingat disimpan (${op}). ID: ${id}\nBatalkan: ${ctx.prefix}remind cancel ${id}`);
  }
};
