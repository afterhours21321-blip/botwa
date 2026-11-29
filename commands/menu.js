import { requireInput } from '../lib/errors.js';

const order = ['Umum', 'Grup', 'Otomatisasi', 'Media', 'Asisten', 'Pribadi', 'Permainan'];
const access = cmd => cmd.admin ? (cmd.groupOnly ? ' · admin grup' : ' · admin jika di grup') : cmd.groupOnly ? ' · grup' : '';

export default {
  name: 'menu', category: 'Umum', description: 'Jelajahi kategori dan contoh penggunaan perintah.',
  usage: '[halaman|kategori|perintah|cari <kata>]', example: 'cari suara', cooldown: 1,
  async execute(sock, msg, args, { config, commands, prefix: p, reply }) {
    const title = `*${config.botName} · Menu*`;
    const list = [...commands.values()].sort((a, b) => a.name.localeCompare(b.name));
    if (['cari', 'search'].includes(args[0]?.toLowerCase())) {
      const terms = args.slice(1).join(' ').normalize('NFKC').toLowerCase().trim();
      requireInput(terms && terms.length <= 80, `Gunakan ${p}menu cari <kata>, misalnya ${p}menu cari suara.`);
      const words = terms.split(/\s+/);
      const matches = list.filter(cmd => {
        const text = `${cmd.name} ${cmd.category || 'Umum'} ${cmd.description}`.normalize('NFKC').toLowerCase();
        return words.every(term => text.includes(term));
      });
      if (!matches.length) return reply(`Tidak ada perintah yang cocok. Lihat semua kategori: ${p}menu`);
      return reply(`${title} › Pencarian (${matches.length})\n${matches.slice(0, 8).map(cmd => `${p}${cmd.name}${access(cmd)} — ${cmd.description}`).join('\n')}${matches.length > 8 ? '\nPersempit kata pencarian untuk hasil lainnya.' : ''}\nDetail: ${p}menu ${matches[0].name}`);
    }
    const pages = [];
    for (const category of new Set([...order, ...list.map(cmd => cmd.category || 'Umum')])) {
      const group = list.filter(cmd => (cmd.category || 'Umum') === category);
      for (let i = 0; i < group.length; i += 5) pages.push({ category, items: group.slice(i, i + 5) });
    }
    if (!args.length) {
      const index = pages.map((page, i) => `${i + 1}. ${page.category} · ${page.items.map(cmd => cmd.name).join(', ')}`);
      return reply(`${title}\n${index.join('\n')}\n\nBuka halaman: ${p}menu 1\nCari fitur: ${p}menu cari suara\nLihat contoh: ${p}menu audiosticker`);
    }
    const query = args.join(' ').toLowerCase();
    const cmd = commands.get(query);
    if (cmd) {
      return reply(`${title} › ${cmd.category || 'Umum'}${access(cmd)}\n*${p}${cmd.name}* — ${cmd.description}\nGunakan: ${p}${cmd.name}${cmd.usage ? ' ' + cmd.usage : ''}\nContoh: ${p}${cmd.name}${cmd.example ? ' ' + cmd.example : ''}${cmd.detail ? '\n' + cmd.detail : ''}`);
    }
    const index = /^\d+$/.test(query) ? Number(query) - 1 : pages.findIndex(page => page.category.toLowerCase() === query);
    const page = pages[index];
    requireInput(page, `Halaman tidak ditemukan. Gunakan ${p}menu 1–${pages.length} atau ${p}menu <perintah>.`);
    const lines = page.items.map(cmd => `*${p}${cmd.name}*${access(cmd)}\n${cmd.description}`);
    const nav = [index > 0 && `‹ ${p}menu ${index}`, `${index + 1}/${pages.length}`, index + 1 < pages.length && `${p}menu ${index + 2} ›`].filter(Boolean);
    await reply(`${title} › ${page.category}\n\n${lines.join('\n\n')}\n\n${nav.join('   ')}\nDetail: ${p}menu ${page.items[0].name}`);
  }
};
