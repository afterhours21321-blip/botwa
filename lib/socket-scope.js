import { UserError } from './errors.js';

export function socketScope(sock) {
  const controller = new AbortController();
  const { signal } = controller;
  const requests = new Map();
  function getGroup(jid) {
    signal.throwIfAborted();
    if (!requests.has(jid)) {
      const request = new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        Promise.resolve().then(() => {
          signal.throwIfAborted();
          return sock.groupMetadata(jid);
        }).then(meta => {
          if (!Array.isArray(meta?.participants)) throw new Error();
          resolve(meta);
        }).catch(() => reject(new UserError('Data grup tidak tersedia. Coba lagi sebentar.', 'group_metadata')))
          .finally(() => signal.removeEventListener('abort', abort));
      }).finally(() => requests.delete(jid));
      requests.set(jid, request);
    }
    return requests.get(jid);
  }
  return { signal, getGroup, close: () => controller.abort() };
}
