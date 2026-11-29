import { isPerson, normalize, tag, unique, memberIds } from './utils.js';
import { errorCode } from './log.js';

export const fold = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const isEmoji = text => [...segmenter.segment(text)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(text);

function matches(text, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'u').test(text);
}

export async function applyKeywords(msg, ctx) {
  if (!ctx.parts.text || ctx.parts.text.length > 8000) return;
  const text = fold(ctx.parts.text);
  const chat = ctx.store.settings(ctx.jid);
  let matched = false;
  for (const kind of ['replies', 'reactions']) {
    const rule = chat[kind]?.find(rule => matches(text, rule.key));
    const key = `${ctx.scopeKey}|${kind}`;
    if (!rule) continue;
    matched = true;
    if (ctx.memory.notices.get(key)) continue;
    ctx.memory.notices.set(key, true, 5000);
    if (kind === 'replies') await ctx.reply(rule.value);
    else await ctx.send({ react: { text: rule.value, key: msg.key } });
  }
  return matched;
}

export const greetings = { welcome: 'Selamat datang, {user}, di {group}!', goodbye: 'Sampai jumpa, {user}!' };

export async function greetParticipants(sock, { id, action, participants }, store, log, scope) {
  const kind = { add: 'welcome', remove: 'goodbye' }[action];
  const setting = store.settings(id)[kind];
  if (scope.signal.aborted || !id?.endsWith('@g.us') || !kind || !setting?.enabled || !Array.isArray(participants)) return;
  const self = memberIds(sock.user);
  const ids = unique(participants.map(p => normalize(typeof p === 'string' ? p : p.id)).filter(jid => isPerson(jid) && !self.includes(jid)));
  if (!ids.length) return;
  const template = setting.template || greetings[kind];
  let subject = 'grup ini';
  if (template.includes('{group}')) {
    try { subject = (await scope.getGroup(id)).subject || subject; }
    catch (error) { log('greeting.metadata.error', { result: errorCode(error) }); }
  }
  for (let i = 0; i < ids.length; i += 50) {
    if (scope.signal.aborted) return;
    const mentions = ids.slice(i, i + 50);
    const text = template.replace(/\{(user|group)\}/g, (_, key) => key === 'group' ? subject : mentions.map(tag).join(', '));
    await sock.sendMessage(id, { text, mentions: template.includes('{user}') ? mentions : [] });
  }
}
