import { fold, greetings, isEmoji } from '../lib/automation.js';
import { limitedText, requireInput } from '../lib/errors.js';

function keywordCommand(name, field, description, example) {
  return {
    name, category: 'Otomatisasi', admin: true, description, example,
    usage: 'list | add <kata> | <respons> | del <kata>',
    async execute(sock, msg, [op = 'list', ...args], ctx) {
      op = op.toLowerCase();
      const input = args.join(' ');
      if (op === 'list' && !input) {
        const rules = ctx.store.settings(ctx.jid)[field] || [];
        const title = field === 'replies' ? 'Balasan otomatis' : 'Reaksi otomatis';
        const items = rules.map((r, i) => `${i + 1}. ${r.key} → ${r.value}`);
        const base = `${ctx.prefix}${name}`;
        return ctx.reply(`*${title} · ${rules.length} aturan*\n\n${items.join('\n') || 'Belum ada aturan di chat ini.'}\n\nTambah: ${base} ${example}${rules.length ? `\nHapus: ${base} del <kata>` : ''}`);
      }
      requireInput(['add', 'del'].includes(op), `Contoh: ${ctx.prefix}${name} ${example}`);
      const sep = input.indexOf('|');
      if (op === 'add') requireInput(sep > 0, `Pisahkan kata dan respons dengan |. Contoh: ${ctx.prefix}${name} ${example}`);
      const key = limitedText(fold(op === 'del' ? input : input.slice(0, sep)), 40, 'Kata kunci');
      const value = op === 'add' ? limitedText(input.slice(sep + 1), 300, 'Respons') : '';
      if (op === 'add' && field === 'reactions') requireInput(isEmoji(value), 'Pilih tepat satu emoji.');
      await ctx.editChat(chat => {
        const rules = chat[field] ??= [];
        const index = rules.findIndex(rule => rule.key === key);
        if (op === 'del') {
          requireInput(index >= 0, 'Kata kunci tidak ditemukan.');
          rules.splice(index, 1);
        } else if (index >= 0) rules[index].value = value;
        else {
          requireInput(rules.length < 20, 'Maksimal 20 aturan per jenis di chat ini.');
          rules.push({ key, value });
        }
      });
      await ctx.reply(op === 'del' ? 'Aturan dihapus.' : 'Aturan disimpan.');
    }
  };
}

function greetingCommand(name, description, example) {
  return {
    name, description, example, category: 'Grup', admin: true, groupOnly: true,
    usage: '[on [pesan dengan {user} dan {group}]|off|status]',
    async execute(sock, msg, [op = 'status', ...args], ctx) {
      op = op.toLowerCase();
      const current = ctx.store.settings(ctx.jid)[name];
      if (op === 'status' && !args.length) return ctx.reply(`${name}: ${current?.enabled ? 'on' : 'off'}\n${current?.template || greetings[name]}`);
      requireInput(op === 'on' || (op === 'off' && !args.length), `Contoh: ${ctx.prefix}${name} ${example}`);
      const template = args.length ? limitedText(args.join(' '), 300, 'Pesan') : undefined;
      await ctx.editChat(chat => { chat[name] = { ...chat[name], enabled: op === 'on', ...(template && { template }) }; });
      await ctx.reply(`${name}: ${op}.`);
    }
  };
}

export default [
  keywordCommand('autoreply', 'replies', 'Balas kata atau frasa tertentu di chat ini.', 'add jam buka | Kami buka pukul 09.00.'),
  keywordCommand('autoreact', 'reactions', 'Beri reaksi emoji pada kata tertentu.', 'add selamat | 🎉'),
  greetingCommand('welcome', 'Atur sambutan anggota baru.', 'on Halo {user}, selamat datang di {group}!'),
  greetingCommand('goodbye', 'Atur pesan perpisahan anggota.', 'on Sampai jumpa, {user}!')
];
