import { jidNormalizedUser, proto } from '@whiskeysockets/baileys';
import { ExpiringMap } from './cache.js';

const hour = 3600000;
const maxMessageBytes = 128 * 1024;

function cacheKey(key) {
  if (key?.fromMe !== true || typeof key.id !== 'string' || !key.id || typeof key.remoteJid !== 'string') return;
  const chat = jidNormalizedUser(key.remoteJid);
  if (chat.endsWith('@g.us') || chat.endsWith('@s.whatsapp.net') || chat.endsWith('@lid')) return `${chat}|${key.id}`;
}

export function createOutboundRetryCache({ now = Date.now, log = () => {} } = {}) {
  const recent = new ExpiringMap(now, 256);
  // An echo can use the account's other address (PN/LID), or outlive its retry payload.
  const sentIds = new ExpiringMap(now, 10000);
  function rememberOutgoingMessage(key, message) {
    const id = cacheKey(key);
    if (!id || !message) return;
    sentIds.set(key.id, true, hour);
    if (recent.get(id)) return;
    try {
      const writer = proto.Message.encode(message);
      if (writer.len && writer.len <= maxMessageBytes) recent.set(id, writer.finish(), hour);
    } catch { log('outbound.cache.error', { result: 'encode' }); }
  }
  async function getMessage(key) {
    const id = cacheKey(key);
    if (!id) return;
    const bytes = recent.get(id);
    log('outbound.lookup', { result: bytes ? 'hit' : 'miss', scope: key.remoteJid.endsWith('@g.us') ? 'group' : 'private' });
    if (bytes) return proto.Message.decode(bytes);
  }
  return { socketOptions: { rememberOutgoingMessage, getMessage }, wasSentByBot: id => Boolean(sentIds.get(id)),
    sweep() { recent.sweep(); sentIds.sweep(); } };
}
