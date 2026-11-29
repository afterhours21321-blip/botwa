import { requireInput } from '../lib/errors.js';

export default {
  name: 'download', category: 'Media', cooldown: 10, description: 'Unduh media publik dari Wikimedia Commons atau Internet Archive.',
  usage: '<URL file>', example: 'https://commons.wikimedia.org/wiki/File:Example.jpg',
  detail: 'Gunakan halaman File: Commons atau URL /download/ Internet Archive. JPG, PNG, WebP, GIF, MP4, MP3; maksimal 12 MiB.',
  async execute(sock, msg, args, ctx) {
    requireInput(args.length === 1, `Contoh: ${ctx.prefix}download https://commons.wikimedia.org/wiki/File:Example.jpg`);
    await ctx.heavy(async () => ctx.send(await ctx.services.downloadPublic(args[0])));
  }
};
