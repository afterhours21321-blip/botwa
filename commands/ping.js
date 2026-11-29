export default {
  name: 'ping', category: 'Umum',
  description: 'Cek respons bot',

  async execute(sock, msg, args, context) {
    await context.reply('Pong!');
  }
};
