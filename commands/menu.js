import { requireInput } from '../lib/errors.js';
import { spamSettings } from '../lib/moderation.js';

const order = ['Umum', 'Grup', 'Otomatisasi', 'Media', 'Asisten', 'Pribadi', 'Permainan'];
const access = cmd => cmd.admin ? (cmd.groupOnly ? ' · admin grup' : ' · admin jika di grup') : cmd.groupOnly ? ' · grup' : '';

const categoryOf = cmd => cmd.category || 'Umum';

function directory(name, label) {
  return { name, category: 'Umum', description: 'Jelajahi kategori dan contoh penggunaan perintah.',
    usage: '[halaman|kategori|perintah|cari <kata>]', example: 'cari suara', cooldown: 1,
    execute(sock, msg, args, ctx) { return browse(args, ctx, `${ctx.prefix}${name}`, `*${ctx.config.botName} · ${label}*`); } };
}

function browse(args, { commands, prefix: p, reply }, base, title) {
  const list = [...commands.values()].sort((a, b) => a.name.localeCompare(b.name));
  const row = cmd => `${p}${cmd.name}${access(cmd)} — ${cmd.description}`;
  const home = `Semua kategori: ${base}`;
  if (['cari', 'search'].includes(args[0]?.toLowerCase())) {
    const terms = args.slice(1).join(' ').normalize('NFKC').toLowerCase().trim();
    requireInput(terms && terms.length <= 80, `Gunakan ${base} cari <kata>, misalnya ${base} cari suara.`);
    const words = terms.split(/\s+/);
    const matches = list.filter(cmd => {
      const text = `${cmd.name} ${categoryOf(cmd)} ${cmd.description}`.normalize('NFKC').toLowerCase();
      return words.every(term => text.includes(term));
    });
    if (!matches.length) return reply(`Tidak ada perintah yang cocok. Coba satu kata, misalnya ${base} cari stiker.\n${home}`);
    const count = matches.length > 8 ? `8 dari ${matches.length} hasil · persempit kata pencarian` : `${matches.length} hasil`;
    return reply(`${title} › Pencarian\n${count}\n\n${matches.slice(0, 8).map(row).join('\n')}\n\nCara pakai: ${base} ${matches[0].name}\n${home}`);
  }

  const categories = [], pages = [];
  for (const category of new Set([...order, ...list.map(categoryOf)])) {
    const items = list.filter(cmd => categoryOf(cmd) === category);
    if (!items.length) continue;
    const first = pages.length + 1;
    for (let i = 0; i < items.length; i += 5) pages.push({ category, items: items.slice(i, i + 5) });
    const range = first === pages.length ? first : `${first}–${pages.length}`;
    categories.push({ category, items, range });
  }
  if (!args.length) {
    const index = categories.map(({ category, items, range }) => `${base} ${category.toLowerCase()} · ${items.length} perintah (hlm. ${range})`);
    return reply(`${title}\n${list.length} perintah · ${categories.length} kategori\n\n*Ketik kategori untuk membuka*\n${index.join('\n')}\n\nPer halaman: ${base} 1\nCari fitur: ${base} cari suara\nPintasan chat: ${p}panel`);
  }

  const query = args.join(' ').toLowerCase();
  const cmd = commands.get(query);
  if (cmd) {
    const category = categoryOf(cmd), run = `${p}${cmd.name}`;
    const blocks = [`${title} › ${category}`, `*${run}*${access(cmd)}\n${cmd.description}`,
      `Gunakan: ${run}${cmd.usage ? ' ' + cmd.usage : ''}`, cmd.example && `Contoh: ${run} ${cmd.example}`, cmd.detail,
      `Kembali ke ${category}: ${base} ${category.toLowerCase()}`];
    return reply(blocks.filter(Boolean).join('\n\n'));
  }
  const n = Number(query);
  const page = /^\d+$/.test(query) ? pages[n - 1] : categories.find(({ category }) => category.toLowerCase() === query);
  requireInput(page, `Kategori atau halaman tidak ditemukan. Ketik ${base} untuk daftar kategori, atau pilih halaman 1–${pages.length}.`);
  const { category, items } = page;
  const nav = Number.isNaN(n) ? `${items.length} perintah` : `Halaman ${n}/${pages.length}`;
  const links = [n > 1 && `Sebelumnya: ${base} ${n - 1}`, n < pages.length && `Berikutnya: ${base} ${n + 1}`, home];
  return reply(`${title} › ${category}\n${nav}\n\n${items.map(row).join('\n\n')}\n\nCara pakai: ${base} ${items[0].name}\n${links.filter(Boolean).join('\n')}`);
}

export default [directory('menu', 'Menu'), directory('list', 'Daftar perintah'), {
  name: 'panel', category: 'Umum', description: 'Lihat status dan pintasan untuk chat ini.', cooldown: 1,
  execute(sock, msg, args, ctx) {
    const { prefix: p, selfChat, group } = ctx;
    requireInput(!args.length, `Buka ${p}panel untuk pintasan atau ${p}list cari <kata> untuk mencari fitur.`);
    const chat = selfChat ? 'Pesan ke diri sendiri' : group ? 'Grup' : 'Chat pribadi';
    const quick = [group && `${p}groupinfo — Ringkasan grup`, `${p}remind list — Pengingat saya`, `${p}list audiosticker — Panduan stiker suara`];
    return ctx.reply(`*${ctx.config.botName} · Panel*\n${chat} · Anti-spam ${spamSettings(ctx).enabled ? 'aktif' : 'nonaktif'}\n\n*Pintasan chat*\n${quick.filter(Boolean).join('\n')}\n\n*Jelajahi perintah*\n${p}list — Semua kategori\n${p}list cari suara — Cari berdasarkan kata`);
  }
}];
