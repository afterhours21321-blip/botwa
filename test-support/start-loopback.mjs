import { createServer } from 'node:http';
import path from 'node:path';

if (path.basename(process.argv[1] || '') === 'index.js') {
  const { DEFAULT_CONNECTION_CONFIG } = await import('@whiskeysockets/baileys');
  const server = createServer();
  const watchdog = setTimeout(() => process.exit(91), 10000);
  watchdog.unref();
  server.once('upgrade', (request, socket) => {
    process.stdout.write('loopback.upgrade\n');
    process.emit('SIGTERM');
    socket.destroy();
    server.close();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  DEFAULT_CONNECTION_CONFIG.waWebSocketUrl = `ws://127.0.0.1:${server.address().port}`;
}
