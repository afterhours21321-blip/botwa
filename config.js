export default {
  botName: 'Bot WA',
  prefix: '.',
  aliases: ['!'],
  ownerNumber: '',
  sessionDir: process.env.BOT_SESSION_DIR || 'session',
  dataFile: process.env.BOT_DATA_FILE || 'data/bot.json',
  cooldownSeconds: 3,
  antiSpam: { enabled: true, flood: 12, commands: 6, stickers: 4, window: 10, cooldown: 30, action: 'warn' },
  ai: { apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL || 'gpt-4o-mini' }
};
