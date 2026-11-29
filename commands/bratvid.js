
import { createBratSticker } from '../lib/brat.js';
import { limitedText } from '../lib/errors.js';

export default {
  name: 'bratvid',
  category: 'Media', description: 'Buat stiker Brat dengan animasi mengetik.', usage: '<teks>', example: 'Halo dunia', cooldown: 8,

  async execute(sock, msg, args, context) {
    const text = limitedText(args.join(' '), 45);
    await context.heavy(async () => {
      await context.reply('Membuat animated Brat sticker...');

      const sticker = await createBratSticker(text, true, context.signal);

      await context.send({ sticker, isAnimated: true });
    });
  }
};
