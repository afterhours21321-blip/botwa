import { isPerson, memberIds, normalize, personalIds, tag, unique } from './utils.js';

async function linkedIds(ctx, ids) {
  if (!ctx.group) return ids;
  let members = ctx.memory.afkAliases.get(ctx.jid);
  if (!members) {
    members = new Map();
    try {
      for (const member of (await ctx.getGroup()).participants) {
        const aliases = memberIds(member);
        for (const id of aliases) members.set(id, aliases);
      }
    } catch { return ids; }
    ctx.memory.afkAliases.set(ctx.jid, members, 300000);
  }
  return unique(ids.flatMap(id => members.get(id) || [id]));
}

async function lookup(ctx, ids) {
  const afk = ctx.store.state.afk;
  const entry = ids.map(id => afk[id]).find(Boolean);
  if (entry || !ctx.group || !Object.keys(afk).length) return entry;
  return (await linkedIds(ctx, ids)).map(id => ctx.store.state.afk[id]).find(Boolean);
}

export async function leaveAfk(ctx) {
  const known = await lookup(ctx, ctx.ids);
  if (!known) return false;
  return ctx.store.update(state => {
    ctx.signal.throwIfAborted();
    const entry = known.ids.map(id => state.afk[id]).find(Boolean);
    if (!entry) return false;
    for (const id of entry.ids) delete state.afk[id];
    return true;
  });
}

export async function setAfk(ctx, reason) {
  const linked = await personalIds(ctx);
  return ctx.store.update(state => {
    ctx.signal.throwIfAborted();
    const ids = unique([...linked, ...linked.flatMap(id => state.afk[id]?.ids || [])]);
    const entry = { ids, reason, since: ctx.now() };
    for (const id of ids) state.afk[id] = entry;
  });
}

export async function handleAfk(ctx, commandName) {
  if (commandName === 'afk' || commandName === 'back') return;
  const returned = await leaveAfk(ctx);
  if (returned) await ctx.reply('Selamat kembali! Status AFK dinonaktifkan.');
  if (!ctx.group || !Object.keys(ctx.store.state.afk).length) return returned;
  const info = ctx.parts.info;
  const mentioned = Array.isArray(info.mentionedJid) ? info.mentionedJid.slice(0, 256) : [];
  const quotedHere = info.quotedMessage && (!info.remoteJid || info.remoteJid === ctx.jid);
  const targets = unique([...mentioned, quotedHere && info.participant].map(normalize).filter(isPerson));
  if (!targets.length) return;
  let group;
  try { group = await ctx.getGroup(); } catch { return; }
  const present = new Map();
  for (const member of group.participants) {
    const ids = memberIds(member);
    for (const id of ids) present.set(id, ids);
  }
  const mentions = [], lines = [];
  for (const id of targets) {
    const entry = present.get(id)?.map(alias => ctx.store.state.afk[alias]).find(Boolean);
    if (!entry || entry.ids.some(id => ctx.ids.includes(id))) continue;
    const key = `${ctx.scopeKey}|afk|${entry.ids[0]}`;
    if (ctx.memory.notices.get(key)) continue;
    ctx.memory.notices.set(key, true, 60000);
    const minutes = Math.max(0, Math.floor((ctx.now() - entry.since) / 60000));
    lines.push(`${tag(id)} sedang AFK (${minutes} menit)${entry.reason ? `: ${entry.reason}` : '.'}`);
    mentions.push(id);
    if (lines.length === 5) break;
  }
  if (lines.length) await ctx.send({ text: lines.join('\n'), mentions });
}
