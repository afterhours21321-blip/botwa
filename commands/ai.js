import { limitedText } from '../lib/errors.js';

export default {
  name: 'ai', category: 'Asisten', cooldown: 8, description: 'Tanya AI dengan konteks percakapan pribadi per chat.',
  usage: '<pertanyaan>|reset', example: 'Beri ide kegiatan akhir pekan.',
  detail: 'Hanya percakapan perintah AI milikmu yang dikirim ke OpenAI. Konteks hilang setelah 10 menit atau saat reset.',
  async execute(sock, msg, args, ctx) {
    const prompt = limitedText(args.join(' '), 1200, 'Pertanyaan');
    const history = ctx.memory.history;
    if (prompt.toLowerCase() === 'reset') {
      history.delete(ctx.scopeKey);
      return ctx.reply('Konteks AI dihapus.');
    }
    const messages = [...(history.get(ctx.scopeKey) || []), { role: 'user', content: prompt }];
    const answer = await ctx.heavy(() => ctx.services.askAI(ctx.config.ai, messages));
    await ctx.reply(answer);
    history.set(ctx.scopeKey, [...messages, { role: 'assistant', content: answer }].slice(-6), 600000);
  }
};
