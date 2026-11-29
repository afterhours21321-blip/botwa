import { EventEmitter, once } from 'node:events';
import pino from 'pino';
import { addTransactionCapability, Curve, DEFAULT_CONNECTION_CONFIG, encodeBigEndian, getBinaryNodeChild, getBinaryNodeChildren, initAuthCreds,
  encodeWAMessage, jidNormalizedUser, proto, unpadRandomMax16, xmppPreKey, xmppSignedPreKey } from '@whiskeysockets/baileys';
import { makeMessagesRecvSocket } from '@whiskeysockets/baileys/lib/Socket/messages-recv.js';
import { protectSignalLogs } from '../lib/log.js';

protectSignalLogs();
export const phone = '22@s.whatsapp.net', lid = '222@lid', linked = '22:2@s.whatsapp.net', group = '10000@g.us';
const self = '99@s.whatsapp.net', selfLid = '999@lid';
const logger = pino({ level: 'silent' });
const node = (tag, attrs, content) => ({ tag, attrs, content });

function device(state) {
  const data = new Map();
  const keys = addTransactionCapability(state?.keys ?? {
    get: async (type, ids) => Object.fromEntries(ids.map(id => [id, data.get(`${type}|${id}`)])),
    set: async update => { for (const [type, items] of Object.entries(update)) for (const [id, v] of Object.entries(items)) data.set(`${type}|${id}`, v); }
  }, logger, DEFAULT_CONNECTION_CONFIG.transactionOpts);
  const auth = { creds: state?.creds ?? initAuthCreds(), keys };
  return { auth, signal: DEFAULT_CONNECTION_CONFIG.makeSignalRepository(auth) };
}

export function network(config = {}, senderState) {
  const sender = device(senderState), recipient = device(), companion = device(), ownPhone = device();
  const ownCompanion = device();
  const devices = new Map([[phone, recipient], [lid, recipient], [linked, companion], ['222:2@lid', companion], [self, ownPhone], [selfLid, ownPhone],
    ['99:3@s.whatsapp.net', ownCompanion], ['999:3@lid', ownCompanion]]);
  sender.auth.creds.me = { id: '99:1@s.whatsapp.net', lid: selfLid };
  const ws = new EventEmitter(), ev = new EventEmitter(), sent = [], events = new EventEmitter();
  ws.isOpen = true;
  ev.buffer = ev.flush = () => {};
  let preKeyId = 0;
  async function publicBundle(jid) {
    const peer = devices.get(jid);
    if (!peer) throw new Error(`No synthetic device at ${jid}`);
    const { creds, keys } = peer.auth;
    const key = Curve.generateKeyPair(), id = ++preKeyId;
    await keys.set({ 'pre-key': { [id]: key } });
    return node('user', { jid }, [node('registration', {}, encodeBigEndian(creds.registrationId, 4)),
      node('identity', {}, creds.signedIdentityKey.public), xmppSignedPreKey(creds.signedPreKey), xmppPreKey(key, id)]);
  }
  const testTransport = {
    authState: sender.auth, user: sender.auth.creds.me, signalRepository: sender.signal, ws, ev,
    processingMutex: { mutex: work => work() }, upsertMessage: async (message, type) => ev.emit('messages.upsert', { type, messages: [message] }),
    onUnexpectedError: e => events.emit('error', e),
    groupMetadata: async () => ({ addressingMode: 'pn', participants: [{ id: phone }] }),
    executeUSyncQuery: async ({ users }) => ({ list: users.map(({ id }) => ({ id, devices: { deviceList:
      [self, selfLid].includes(jidNormalizedUser(id)) ? [{ id: 0 }, { id: 1, keyIndex: 1 }, { id: 3, keyIndex: 3 }] : [{ id: 0 }, { id: 2, keyIndex: 2 }] } })) }),
    query: async request => {
      if (request.attrs.xmlns !== 'encrypt') throw new Error('Unexpected fixture IQ');
      const users = getBinaryNodeChildren(getBinaryNodeChild(request, 'key'), 'user');
      return node('iq', {}, [node('list', {}, await Promise.all(users.map(u => publicBundle(u.attrs.jid))))]);
    },
    sendNode: async stanza => { if (stanza.tag === 'message') sent.push(stanza); else if (stanza.tag === 'ack') events.emit('ack'); }
  };
  const sock = makeMessagesRecvSocket({ ...DEFAULT_CONNECTION_CONFIG, logger, testTransport, ...config });
  async function decrypt(stanza, destination) {
    const to = getBinaryNodeChildren(getBinaryNodeChild(stanza, 'participants'), 'to').find(n => n.attrs.jid === destination);
    if (!to) throw new Error(`No envelope for synthetic device ${destination}`);
    const enc = getBinaryNodeChild(to, 'enc');
    const bytes = await devices.get(destination).signal.decryptMessage({ jid: sender.auth.creds.me.id, type: enc.attrs.type, ciphertext: enc.content });
    return proto.Message.decode(unpadRandomMax16(bytes));
  }
  async function decryptGroup(stanza, destination = phone) {
    const distribution = await decrypt(stanza, destination);
    const { signal } = devices.get(destination);
    await signal.processSenderKeyDistributionMessage({ item: distribution.senderKeyDistributionMessage, authorJid: sender.auth.creds.me.id });
    const bytes = await signal.decryptGroupMessage({ group, authorJid: sender.auth.creds.me.id, msg: getBinaryNodeChild(stanza, 'enc').content });
    return proto.Message.decode(unpadRandomMax16(bytes));
  }
  async function retry(id, from, extra = {}) {
    const ack = once(events, 'ack', { signal: AbortSignal.timeout(3000) });
    ws.emit('CB:receipt', node('receipt', { type: 'retry', id, from, ...extra }, [node('retry', { count: '1', id })]));
    await ack;
  }
  async function receivePhoneCopy(destinationJid, text, attrs) {
    const data = encodeWAMessage({ deviceSentMessage: { destinationJid, message: { conversation: text } } });
    const { type, ciphertext } = await ownPhone.signal.encryptMessage({ jid: sender.auth.creds.me.id, data });
    const upsert = once(ev, 'messages.upsert', { signal: AbortSignal.timeout(3000) });
    ws.emit('CB:message', node('message', { from: self, type: 'text', ...attrs }, [node('enc', { v: '2', type }, ciphertext)]));
    const [event] = await upsert;
    return event;
  }
  return { sock, sent, retry, decrypt, decryptGroup, receivePhoneCopy, replaceCompanion() {
    const fresh = device(); devices.set(linked, fresh); devices.set('222:2@lid', fresh);
  } };
}
