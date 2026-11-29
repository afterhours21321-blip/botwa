import { addReminder, cancelReminder, moveReminder, myReminders } from '../lib/reminders.js';
import { requireInput } from '../lib/errors.js';
import { personalIds } from '../lib/utils.js';

const dueTime = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
const units = [[86400, 'hari'], [3600, 'jam'], [60, 'menit'], [1, 'detik']];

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
      if (!items.length) return ctx.reply(`Tidak ada pengingat di chat ini.\nBuat pengingat: ${ctx.prefix}remind 15m Minum air`);
      const lines = items.map((r, i) => {
        const seconds = Math.ceil((r.due - ctx.now()) / 1000);
        const unit = units.find(([size]) => seconds >= size);
        const when = unit ? `${Math.floor(seconds / unit[0])} ${unit[1]} lagi` : 'menunggu pengiriman';
        return `${i + 1}. ${r.text}\n${when} · ${dueTime.format(r.due)} UTC\nID: ${r.id}`;
      });
      return ctx.reply(`*Pengingat saya · ${items.length}*\n\n${lines.join('\n\n')}\n\nUbah waktu: ${ctx.prefix}remind move <id> 30m\nBatalkan: ${ctx.prefix}remind cancel <id>`);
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
