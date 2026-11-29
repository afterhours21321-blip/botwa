
import { createBratSticker } from '../lib/brat.js';
import { limitedText } from '../lib/errors.js';

export default {
  name: 'brat',
  category: 'Media', description: 'Buat stiker teks Brat.', usage: '<teks>', example: 'Halo dunia',

  async execute(sock, msg, args, context) {
    const text = limitedText(args.join(' '), 45);
    await context.heavy(async () => {
      await context.reply('🎨 Membuat Brat sticker...');

      const sticker = await createBratSticker(text, false, context.signal);

      await context.send({ sticker });
    });
  }
};
