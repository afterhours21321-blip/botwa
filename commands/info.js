export default {
  name: 'info', category: 'Umum',
  description: 'Informasi bot',

  async execute(sock, msg, args, context) {
    await context.reply(
      `🤖 ${context.config.botName}
Library: Baileys
Runtime: Node.js
Status: Online`
    );
  }
};
