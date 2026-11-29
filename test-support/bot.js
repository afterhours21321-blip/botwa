import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import config from '../config.js';
import { loadCommands } from '../lib/commands.js';
import { openStore } from '../lib/store.js';
import { createRuntime } from '../lib/runtime.js';

export const group = '10000@g.us', otherGroup = '20000@g.us';
export const admin = '11@s.whatsapp.net', alice = '22@s.whatsapp.net', bob = '33@s.whatsapp.net', bot = '99@s.whatsapp.net';
const registry = loadCommands();

export async function fixture(t, options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wa-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'bot.json');
  const store = await openStore(file);
  const commands = await registry;
  let time = 1800000000000, counter = 0;
  const now = () => time;
  const records = [], sent = [], removals = [];
  const log = (event, fields) => records.push({ event, ...fields });
  const settings = { ...config, ai: { apiKey: '', model: 'test' }, cooldownSeconds: 0,
    antiSpam: { ...config.antiSpam, enabled: false, ...options.antiSpam }, ...options.config };
  const runtime = createRuntime({ config: settings, store, commands, now, log, overrides: options.overrides });
  const members = [{ id: admin, lid: '111@lid', admin: 'admin' }, { id: alice, lid: '222@lid' }, { id: bob }, { id: bot, admin: 'admin' }];
  const sock = {
    user: { id: '99:1@s.whatsapp.net' },
    groupMetadata: async () => ({ subject: 'Klub', desc: 'Cerita', participants: members }),
    sendMessage: async (jid, payload, options) => { sent.push({ jid, payload, options }); },
    groupParticipantsUpdate: async (...args) => { removals.push(args); return [{ status: '200' }]; }
  };
  function incoming(content, user = alice, chat = group, key = {}) {
    return { key: { remoteJid: chat, participant: chat.endsWith('@g.us') ? user : undefined, id: `test-${++counter}`, ...key },
      message: typeof content === 'string' ? { conversation: content } : content };
  }
  async function send(...args) {
    const before = sent.length;
    await runtime.message(sock, incoming(...args));
    return sent.slice(before).map(m => m.payload);
  }
  return { dir, file, store, commands, now, advance: ms => time += ms, runtime, sock, sent, records, log, removals, members, incoming, send };
}

export function quote(text, quotedMessage, info = {}) {
  return { extendedTextMessage: { text, contextInfo: { quotedMessage, ...info } } };
}
