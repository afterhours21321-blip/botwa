import { getContentType, jidNormalizedUser, normalizeMessageContent } from '@whiskeysockets/baileys';

export const normalize = jid => typeof jid === 'string' ? jidNormalizedUser(jid) : '';
export const unique = values => [...new Set(values.filter(Boolean))];
export const isPerson = jid => typeof jid === 'string' && /^\d+(?::\d+)?@(?:s\.whatsapp\.net|lid|c\.us)$/.test(jid);
export const tag = jid => `@${jid.split('@')[0]}`;

export function messageParts(content) {
  const message = normalizeMessageContent(content);
  const type = getContentType(message);
  const node = message?.[type];
  const text = type === 'conversation' ? node : node?.text ?? node?.caption;
  return { type, node, text: typeof text === 'string' ? text.trim() : '', info: node?.contextInfo || {} };
}

export function getMessageText(msg) { return messageParts(msg.message).text; }

export function identity(key, group) {
  const source = group ? key.participant : key.remoteJid;
  const sender = normalize(source);
  if (group) return { sender, ids: [sender], actor: sender };
  const other = sender.endsWith('@lid') ? normalize(key.senderPn) : normalize(key.senderLid);
  const expected = sender.endsWith('@lid') ? '@s.whatsapp.net' : '@lid';
  const ids = unique([sender, other.endsWith(expected) && other].filter(isPerson));
  return { ids, sender, actor: ids.find(id => id.endsWith('@s.whatsapp.net')) || ids[0] };
}

export function memberIds(person) {
  return unique([person?.id, person?.jid, person?.lid].map(normalize));
}

export function groupMember(metadata, id) {
  let match;
  for (const p of metadata.participants) {
    if (!p || !memberIds(p).includes(id)) continue;
    if (match) return;
    match = p;
  }
  return match;
}

export async function personalIds(ctx) {
  if (!ctx.group) return ctx.ids;
  try { return unique([ctx.sender, ...memberIds(groupMember(await ctx.getGroup(), ctx.sender)).filter(isPerson)]); }
  catch { ctx.signal.throwIfAborted(); return [ctx.sender]; }
}

export const isAdmin = p => Boolean(p && (p.admin === 'admin' || p.admin === 'superadmin' || p.isAdmin === true || p.isSuperAdmin === true));

export function parseCommand(text, config) {
  const prefixes = unique([config.prefix, ...(config.aliases || [])]).sort((a, b) => b.length - a.length);
  const prefix = prefixes.find(p => text.startsWith(p));
  if (!prefix) return;
  if (text.length > 8192) {
    const name = text.slice(prefix.length).trimStart().slice(0, 80).split(/\s/, 1)[0];
    if (name) return { prefix, name: name.toLowerCase(), args: [], tooLong: true };
    return;
  }
  const [name, ...args] = text.slice(prefix.length).trim().split(/\s+/);
  if (name) return { prefix, name: name.toLowerCase(), args };
}

export async function reply(sock, jid, text, quoted) {
  return sock.sendMessage(
    jid,
    { text },
    { quoted }
  );
}
