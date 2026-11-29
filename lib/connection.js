import { DisconnectReason as reason } from '@whiskeysockets/baileys';
import { errorCode } from './log.js';

const terminal = new Map([[reason.loggedOut, 'logged_out'], [reason.connectionReplaced, 'connection_replaced'],
  [reason.badSession, 'bad_session'], [reason.multideviceMismatch, 'multidevice_mismatch'], [reason.forbidden, 'forbidden']]);

export function createConnection({ connect, saveCreds, runtime, delivery, log, showQR, pairingPhone, showPairingCode, count, onTerminal,
  schedule = setTimeout, cancel = clearTimeout, random = Math.random }) {
  let active, timer, stopped = false, failures = 0, saves = Promise.resolve();
  let savePending = false, saveFailed = false;

  function detach() {
    if (!active) return;
    const { sock, handlers } = active;
    active = undefined;
    for (const [event, handler] of Object.entries(handlers)) sock.ev.off(event, handler);
    runtime.disconnect(sock);
    delivery.stop(sock);
    return sock;
  }

  function stop() {
    stopped = true;
    if (timer !== undefined) cancel(timer);
    timer = undefined;
    detach()?.end(undefined);
    return saves;
  }

  function halt(result) {
    log('connection.terminal.error', { result });
    stop();
    onTerminal(result);
  }

  function retry(error) {
    if (stopped || timer !== undefined) return;
    const code = error?.output?.statusCode;
    const transport500 = code === reason.badSession && error?.message?.startsWith('WebSocket Error (') && error.data instanceof Error;
    if (terminal.has(code) && !transport500) return halt(terminal.get(code));
    const base = code === reason.restartRequired ? 1000 : 3000;
    const delay = Math.min(60000, base * 2 ** Math.min(failures++, 6) + Math.floor(random() * 500));
    const result = transport500 ? 'transport_error' : (Number.isInteger(code) && reason[code]) || 'transient';
    log('connection.retry', { result, count: failures, ms: delay });
    timer = schedule(() => { timer = undefined; start(); }, delay);
  }

  function start() {
    if (stopped || active || timer !== undefined) return;
    let sock;
    try { sock = connect(); }
    catch (error) {
      log('connection.setup.error', { result: errorCode(error) });
      retry(error);
      return;
    }
    const handlers = {
      'creds.update': () => {
        if (savePending || saveFailed) return;
        savePending = true;
        saves = saves.then(() => {
          savePending = false;
          if (!saveFailed) return saveCreds();
        }).catch(error => {
          saveFailed = true;
          log('session.save.error', { result: errorCode(error) });
          if (!stopped) halt('session_save');
          else onTerminal('session_save');
        });
      },
      'connection.update': async ({ connection, lastDisconnect, qr }) => {
        if (qr) {
          log('connection.pairing');
          if (!pairingPhone) showQR(qr);
          else if (!active.codeRequested) {
            const attempt = active;
            attempt.codeRequested = true;
            try {
              const code = await sock.requestPairingCode(pairingPhone);
              if (active === attempt && !attempt.open) showPairingCode(code);
            } catch (error) {
              attempt.codeRequested = false;
              log('connection.pairing.error', { result: errorCode(error) });
            }
          }
        }
        if (connection === 'connecting') log('connection.connecting');
        if (connection === 'open' && !active.open) {
          failures = 0;
          active.open = true;
          log('connection.open', { count });
          delivery.start(sock);
        }
        if (connection === 'close') {
          detach();
          retry(lastDisconnect?.error);
        }
      },
      'messages.upsert': event => runtime.upsert(sock, event),
      'group-participants.update': event => runtime.participants(sock, event)
    };
    active = { sock, handlers: {}, open: false };
    for (const [event, handle] of Object.entries(handlers)) {
      const listener = payload => {
        if (active?.sock !== sock) return;
        try { Promise.resolve(handle(payload)).catch(error => log('event.error', { result: errorCode(error) })); }
        catch (error) { log('event.error', { result: errorCode(error) }); }
      };
      active.handlers[event] = listener;
      sock.ev.on(event, listener);
    }
  }
  return { start, stop };
}
