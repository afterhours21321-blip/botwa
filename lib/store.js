import { link, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { UserError } from './errors.js';
import { isPerson } from './utils.js';

const dictionary = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const timestamp = value => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;

function validState(state) {
  if (state?.version !== 1 || !dictionary(state.chats) || !dictionary(state.afk) || !Array.isArray(state.reminders)) return false;
  const validRules = rules => Array.isArray(rules) && rules.length <= 20 && rules.every(r => typeof r?.key === 'string' && r.key.length && typeof r.value === 'string');
  const validGreeting = g => dictionary(g) && typeof g.enabled === 'boolean' && (g.template === undefined || typeof g.template === 'string');
  const validSpam = s => dictionary(s) && (s.enabled === undefined || typeof s.enabled === 'boolean') &&
    ['flood', 'commands', 'stickers', 'window', 'cooldown'].every(k => s[k] === undefined || (Number.isSafeInteger(s[k]) && s[k] > 0));
  if (!Object.values(state.chats).every(chat => dictionary(chat) && ['replies', 'reactions'].every(k => chat[k] === undefined || validRules(chat[k])) &&
      ['welcome', 'goodbye'].every(k => chat[k] === undefined || validGreeting(chat[k])) && (chat.antiSpam === undefined || validSpam(chat.antiSpam)))) return false;
  if (!Object.entries(state.afk).every(([id, e]) => Array.isArray(e?.ids) && e.ids.includes(id) && e.ids.every(isPerson) && typeof e.reason === 'string' && timestamp(e.since))) return false;
  const ids = new Set();
  return state.reminders.every(r => {
    if (!r || typeof r.id !== 'string' || !r.id || ids.has(r.id) || typeof r.chat !== 'string' ||
        !(r.chat.endsWith('@g.us') || isPerson(r.chat)) || !isPerson(r.owner) || (r.chat.endsWith('@g.us') && !isPerson(r.mention)) ||
        typeof r.text !== 'string' || !timestamp(r.due) || (r.retryAt !== undefined && !timestamp(r.retryAt)) ||
        (r.attempts !== undefined && !(Number.isSafeInteger(r.attempts) && r.attempts >= 0 && r.attempts <= 10))) return false;
    ids.add(r.id);
    return true;
  });
}

function decode(bytes) {
  try {
    const state = JSON.parse(bytes);
    if (validState(state)) return state;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new UserError('Format data bot tidak valid.', 'state_format');
}

async function writeNew(file, bytes) {
  const handle = await open(file, 'wx', 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
  } catch (error) { await rm(file, { force: true }); throw error; }
}

export async function backupStore(source, destination) {
  const bytes = await readFile(source);
  decode(bytes);
  const temp = `${destination}.${randomUUID()}.tmp`;
  await writeNew(temp, bytes);
  try { await link(temp, destination); }
  finally { await rm(temp, { force: true }); }
}

export async function openStore(file) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  let state;
  try { state = decode(await readFile(file)); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = { version: 1, chats: {}, afk: {}, reminders: [] };
  }

  let tail = Promise.resolve();
  function update(mutate) {
    const write = tail.then(async () => {
      const draft = structuredClone(state);
      const result = mutate(draft);
      if (typeof result?.then === 'function') {
        Promise.resolve(result).catch(() => {});
        throw new TypeError('Store mutations must be synchronous');
      }
      if (!validState(draft)) throw new UserError('Perubahan data bot tidak valid.', 'state_format');
      const temp = `${file}.${randomUUID()}.tmp`;
      await writeNew(temp, JSON.stringify(draft));
      try { await rename(temp, file); }
      catch (error) { await rm(temp, { force: true }); throw error; }
      state = draft;
      return result;
    });
    tail = write.catch(() => {});
    return write;
  }
  return {
    get state() { return state; }, update,
    inspect: read => tail.then(() => read(state)),
    settings: jid => state.chats[jid] || {},
    editChat: (jid, mutate) => update(draft => mutate(draft.chats[jid] ??= {}))
  };
}
