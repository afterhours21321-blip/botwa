import { randomInt } from 'node:crypto';
import { limitedText, requireInput } from '../lib/errors.js';
import { fold } from '../lib/automation.js';

const ttl = 5 * 60000;
const trivia = [
  ['Planet terbesar di tata surya?', ['Mars', 'Jupiter', 'Venus', 'Saturnus'], 1],
  ['Simbol kimia untuk emas?', ['Ag', 'Fe', 'Au', 'Cu'], 2],
  ['Angklung berasal dari provinsi mana?', ['Bali', 'Papua', 'Jawa Timur', 'Jawa Barat'], 3],
  ['Berapa sisi sebuah segi enam?', ['6', '7', '8', '5'], 0],
  ['Samudra terluas di dunia?', ['Hindia', 'Atlantik', 'Pasifik', 'Arktik'], 2],
  ['Bahasa pemrograman yang dijalankan Node.js?', ['Ruby', 'JavaScript', 'Go', 'Swift'], 1]
];
const choices = ['batu', 'kertas', 'gunting'];

export default [
  {
    name: 'pilih', category: 'Permainan', description: 'Pilih satu opsi secara acak dari daftarmu.',
    usage: '<opsi 1> | <opsi 2> [| …]', example: 'Nasi goreng | Bakso | Soto',
    execute(sock, msg, args, ctx) {
      const options = args.join(' ').split('|');
      requireInput(options.length >= 2 && options.length <= 12, `Masukkan 2–12 opsi. Contoh: ${ctx.prefix}pilih Nasi goreng | Bakso`);
      const values = options.map(option => limitedText(option, 100, 'Opsi'));
      requireInput(new Set(values.map(fold)).size === values.length, 'Setiap opsi harus berbeda.');
      return ctx.reply(`Pilihan dari ${values.length} opsi: ${values[randomInt(values.length)]}`);
    }
  },
  {
    name: 'guess', category: 'Permainan', cooldown: 1, description: 'Tebak angka 1–100 dalam tujuh kesempatan.',
    usage: '[angka]', example: '50',
    async execute(sock, msg, args, ctx) {
      const key = `guess|${ctx.scopeKey}`;
      const game = ctx.memory.games.get(key);
      if (!args.length) {
        if (!game) ctx.memory.games.set(key, { number: randomInt(1, 101), left: 7 }, ttl);
        return ctx.reply(`Tebak angka 1–100: ${ctx.prefix}guess 50. Sisa ${game?.left ?? 7} kesempatan.`);
      }
      requireInput(args.length === 1 && /^\d{1,3}$/.test(args[0]) && +args[0] >= 1 && +args[0] <= 100, 'Pilih satu angka 1–100.');
      requireInput(game, `Mulai permainan baru: ${ctx.prefix}guess`);
      const guess = +args[0];
      if (guess === game.number || --game.left === 0) {
        ctx.memory.games.delete(key);
        return ctx.reply(guess === game.number ? 'Benar! Kamu menang. 🎉' : `Kesempatan habis. Angkanya ${game.number}.`);
      }
      await ctx.reply(`${guess < game.number ? 'Lebih besar' : 'Lebih kecil'}! Sisa ${game.left} kesempatan.`);
    }
  },
  {
    name: 'trivia', category: 'Permainan', cooldown: 1, description: 'Jawab kuis pilihan ganda.', usage: '[A|B|C|D]', example: 'B',
    async execute(sock, msg, args, ctx) {
      const key = `trivia|${ctx.scopeKey}`;
      let round = ctx.memory.games.get(key);
      if (!args.length) {
        if (!round) round = ctx.memory.games.set(key, trivia[randomInt(trivia.length)], ttl);
        return ctx.reply(`${round[0]}\n${round[1].map((v, i) => `${'ABCD'[i]}. ${v}`).join('\n')}\nJawab: ${ctx.prefix}trivia B`);
      }
      requireInput(args.length === 1 && /^[a-d]$/i.test(args[0]), 'Jawab dengan A, B, C, atau D.');
      requireInput(round, `Mulai kuis baru: ${ctx.prefix}trivia`);
      ctx.memory.games.delete(key);
      await ctx.reply(args[0].toUpperCase() === 'ABCD'[round[2]] ? 'Benar! 🎉' : `Jawaban yang benar: ${round[1][round[2]]}.`);
    }
  },
  {
    name: 'rps', category: 'Permainan', description: 'Main batu, kertas, gunting melawan bot.', usage: '<batu|kertas|gunting>', example: 'kertas',
    async execute(sock, msg, args, ctx) {
      const word = args[0]?.toLowerCase();
      const player = Math.max(choices.indexOf(word), ['rock', 'paper', 'scissors'].indexOf(word));
      requireInput(args.length === 1 && player >= 0, 'Pilih batu, kertas, atau gunting.');
      const bot = randomInt(3);
      const result = ['Seri!', 'Kamu menang!', 'Bot menang!'][(player - bot + 3) % 3];
      await ctx.reply(`Kamu: ${choices[player]} · Bot: ${choices[bot]}\n${result}`);
    }
  }
];
