import { requireInput } from '../lib/errors.js';
import { spamSettings } from '../lib/moderation.js';

const ranges = { flood: [2, 100], commands: [2, 100], stickers: [2, 100], window: [1, 120], cooldown: [1, 3600] };

export default {
  name: 'antispam', category: 'Grup', admin: true, groupOnly: true,
  description: 'Atur batas pesan, perintah, stiker, dan tindakan moderasi.',
  usage: '[status|on|off|set <opsi> <nilai>]', example: 'set stickers 4',
  async execute(sock, msg, args, ctx) {
    const [op = 'status', key, value] = args.map(value => value.toLowerCase());
    if (op === 'status' && args.length <= 1) {
      const s = spamSettings(ctx);
      return ctx.reply(`Anti-spam: ${s.enabled ? 'on' : 'off'} · ${s.action}\nDalam ${s.window} detik: ${s.flood} pesan / ${s.commands} perintah / ${s.stickers} stiker. Jeda: ${s.cooldown} detik.\n${ctx.prefix}antispam set <flood|commands|stickers|window|cooldown|action> <nilai>`);
    }
    let patch;
    if (args.length === 1 && ['on', 'off'].includes(op)) patch = { enabled: op === 'on' };
    else if (op === 'set' && args.length === 3 && key === 'action') {
      requireInput(['warn', 'delete', 'kick'].includes(value), 'Tindakan: warn, delete, atau kick.');
      patch = { action: value };
    } else {
      requireInput(op === 'set' && args.length === 3 && Object.hasOwn(ranges, key), `Lihat opsi: ${ctx.prefix}antispam status`);
      const [min, max] = ranges[key];
      requireInput(/^\d+$/.test(value) && +value >= min && +value <= max, `Nilai ${key}: ${min}–${max}.`);
      patch = { [key]: +value };
    }
    await ctx.editChat(chat => { chat.antiSpam = { ...chat.antiSpam, ...patch }; });
    await ctx.reply('Pengaturan anti-spam disimpan.');
  }
};
