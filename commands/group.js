import { limitedText, requireInput } from '../lib/errors.js';
import { fold } from '../lib/automation.js';
import { isAdmin, isPerson, normalize, tag, unique } from '../lib/utils.js';

const memberCount = group => Number.isSafeInteger(group.size) && group.size >= group.participants.length ? group.size : group.participants.length;

export default [
  {
    name: 'groupinfo', category: 'Grup', groupOnly: true, description: 'Lihat nama, deskripsi, dan jumlah admin grup.',
    async execute(sock, msg, args, ctx) {
      requireInput(!args.length, `Gunakan ${ctx.prefix}groupinfo`);
      const g = await ctx.getGroup();
      await ctx.reply(`*${g.subject}*\nAnggota: ${memberCount(g)} · Admin: ${g.participants.filter(isAdmin).length}\n${g.desc?.slice(0, 1000) || 'Belum ada deskripsi.'}`);
    }
  },
  {
    name: 'members', category: 'Grup', groupOnly: true, description: 'Hitung anggota grup saat ini.',
    async execute(sock, msg, args, ctx) {
      requireInput(!args.length, `Gunakan ${ctx.prefix}members`);
      await ctx.reply(`Jumlah anggota: ${memberCount(await ctx.getGroup())}`);
    }
  },
  {
    name: 'mentionall', category: 'Grup', groupOnly: true, admin: true, cooldown: 60,
    description: 'Tandai seluruh anggota dengan pesan opsional.', usage: '[pesan]', example: 'Rapat mulai 10 menit lagi.',
    async execute(sock, msg, args, ctx) {
      const text = limitedText(args.join(' ') || 'Perhatian, semuanya!', 300);
      const ids = unique((await ctx.getGroup()).participants.map(p => normalize(p.id)).filter(isPerson));
      for (let i = 0; i < ids.length; i += 50) {
        const mentions = ids.slice(i, i + 50);
        await ctx.send({ text: `${text}\n${mentions.map(tag).join(' ')}`, mentions });
      }
    }
  },
  {
    name: 'poll', category: 'Grup', groupOnly: true, description: 'Buat polling WhatsApp dengan satu pilihan per orang.',
    usage: '<pertanyaan> | <opsi 1> | <opsi 2> [| …]', example: 'Makan di mana? | Kantin | Taman',
    async execute(sock, msg, args, ctx) {
      const [question, ...options] = args.join(' ').split('|');
      requireInput(options.length >= 2 && options.length <= 12, 'Polling memerlukan 2–12 opsi, dipisahkan dengan |.');
      const name = limitedText(question, 255, 'Pertanyaan');
      const values = options.map(o => limitedText(o, 100, 'Opsi'));
      requireInput(new Set(values.map(fold)).size === values.length, 'Setiap opsi harus berbeda.');
      await ctx.send({ poll: { name, values, selectableCount: 1 } });
    }
  }
];
