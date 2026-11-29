import makeWASocket from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import path from 'node:path';
import config from './config.js';
import { loadCommands } from './lib/commands.js';
import { backupStore, openStore } from './lib/store.js';
import { createRuntime } from './lib/runtime.js';
import { createReminderDelivery } from './lib/reminders.js';
import { errorCode, log, protectSignalLogs } from './lib/log.js';
import { createConnection } from './lib/connection.js';
import { openSession } from './lib/session.js';
import { createOutboundRetryCache } from './lib/outbound-retry.js';
import { validateConfig, checkMediaSetup, checkStoragePaths } from './lib/preflight.js';
import { UserError } from './lib/errors.js';

async function main() {
  protectSignalLogs();
  const args = process.argv.slice(2);
  const backup = args.length === 2 && args[0] === '--backup' && args[1].trim();
  if (args.length && !backup && !(args.length === 1 && args[0] === '--check')) throw new UserError('Opsi startup tidak dikenal.', 'startup_args');
  validateConfig(config);
  await checkStoragePaths(config, backup || undefined);
  if (backup) {
    await backupStore(config.dataFile, backup);
    log('storage.backup', { result: 'ok' });
    return;
  }
  let failed = 0;
  const commands = await loadCommands(undefined, (event, fields) => { failed++; log(event, fields); });
  const checking = args[0] === '--check';
  if (!commands.size || (checking && failed)) throw new UserError('Periksa modul perintah.', 'command_registry');
  if (checking) {
    await checkMediaSetup();
    log('startup.check', { result: 'ok', count: commands.size });
    return;
  }
  const store = await openStore(path.resolve(config.dataFile));
  const { state, saveCreds } = await openSession(path.resolve(config.sessionDir));
  const runtime = createRuntime({ config, commands, store });
  const outbound = createOutboundRetryCache({ log });
  const maintenance = setInterval(() => { runtime.sweepPrivateCaches(); outbound.sweep(); }, 60000);
  maintenance.unref();
  const silent = pino({ level: 'silent' });
  const pairingPhone = process.env.BOT_PAIRING_PHONE?.trim();
  if (pairingPhone && !/^[1-9]\d{6,14}$/.test(pairingPhone)) throw new UserError('Gunakan nomor internasional tanpa tanda +.', 'pairing_phone_invalid');
  const connection = createConnection({ connect: () => {
    // Baileys sets me before the phone approves the code. Retry an unfinished link as a new registration.
    if (state.creds.pairingCode && !state.creds.registered && !state.creds.account) delete state.creds.me;
    return makeWASocket({ auth: state, logger: silent, ...outbound.socketOptions });
  }, saveCreds, pairingPhone,
    showPairingCode: code => console.log(`WhatsApp pairing code: ${code}`),
    delivery: createReminderDelivery(store, log), runtime, log, count: commands.size,
    showQR: qr => { if (process.stdout.isTTY) qrcode.generate(qr, { small: true }); },
    onTerminal: () => { clearInterval(maintenance); process.exitCode = 1; } });
  const shutdown = () => { clearInterval(maintenance); connection.stop().then(() => log('connection.stopped')); };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  connection.start();
}

main().catch(error => {
  log('startup.error', { result: errorCode(error) });
  process.exitCode = 1;
});
