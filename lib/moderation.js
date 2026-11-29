import { groupMember, isAdmin, memberIds, tag } from './utils.js';
import { errorCode } from './log.js';

export function spamSettings(ctx) {
  if (!ctx.group) return { ...ctx.config.antiSpam, action: 'warn' };
  const settings = { ...ctx.config.antiSpam, ...ctx.store.settings(ctx.jid).antiSpam };
  if (!['warn', 'delete', 'kick'].includes(settings.action)) settings.action = 'warn';
  return settings;
}

export async function moderate(sock, msg, ctx, isCommand) {
  const settings = spamSettings(ctx);
  if (!settings.enabled) return false;
  const cache = ctx.memory.spam;
  const now = ctx.receivedAt;
  const previous = cache.get(ctx.scopeKey, now) || { events: [], until: 0 };
  if (previous.until > now) return true;
  const events = previous.events.filter(event => event.time > now - settings.window * 1000);
  const sticker = ctx.parts.type === 'stickerMessage';
  events.push({ time: now, sticker, command: isCommand });
  const reason = isCommand && events.filter(e => e.command).length > settings.commands ? 'commands'
    : sticker && events.filter(e => e.sticker).length > settings.stickers ? 'stickers'
    : events.length > settings.flood ? 'flood' : null;
  if (!reason) {
    cache.set(ctx.scopeKey, { events, until: 0 }, settings.window * 1000);
    return false;
  }
  cache.set(ctx.scopeKey, { events: [], until: now + settings.cooldown * 1000 }, settings.cooldown * 1000);
  const labels = { flood: 'pesan beruntun', commands: 'perintah beruntun', stickers: 'stiker beruntun' };
  const warning = `Terdeteksi ${labels[reason]}. Tunggu ${settings.cooldown} detik.`;
  if (!ctx.group) {
    ctx.log('moderation.trigger', { scope: 'private', result: reason });
    await ctx.reply(warning);
    return true;
  }
  let meta;
  try { meta = await ctx.getGroup(); }
  catch (error) {
    ctx.log('moderation.metadata.error', { result: errorCode(error) });
    return true;
  }
  const member = groupMember(meta, ctx.sender);
  ctx.signal.throwIfAborted();
  if (isAdmin(member)) {
    cache.delete(ctx.scopeKey);
    return false;
  }
  let notice = `${tag(ctx.sender)} · ${warning}`;
  if (settings.action === 'delete' || settings.action === 'kick') {
    if (!member || !memberIds(sock.user).some(id => isAdmin(groupMember(meta, id)))) {
      notice += ' Hanya peringatan: tindakan memerlukan akses admin bot.';
    } else {
      try {
        if (settings.action === 'delete') await sock.sendMessage(ctx.jid, { delete: msg.key });
        else {
          const result = await sock.groupParticipantsUpdate(ctx.jid, [member.id], 'remove');
          if (String(result?.[0]?.status) !== '200') throw new Error('Remove failed');
        }
      } catch (error) {
        ctx.log('moderation.error', { result: errorCode(error) });
        notice += ' Tindakan tidak berhasil; peringatan tetap berlaku.';
      }
    }
  }
  ctx.log('moderation.trigger', { scope: 'group', result: reason });
  ctx.signal.throwIfAborted();
  await sock.sendMessage(ctx.jid, { text: notice, mentions: [ctx.sender] });
  return true;
}

export async function onCooldown(command, ctx) {
  const key = `${ctx.scopeKey}|${command.name}`;
  const now = ctx.receivedAt;
  const entry = ctx.memory.cooldowns.get(key, now);
  if (entry && entry.until > now) {
    if (!entry.notified) {
      entry.notified = true;
      await ctx.reply(`Tunggu ${Math.ceil((entry.until - now) / 1000)} detik sebelum memakai ${ctx.prefix}${command.name} lagi.`);
    }
    return true;
  }
  const seconds = command.cooldown ?? ctx.config.cooldownSeconds;
  if (seconds > 0) ctx.memory.cooldowns.set(key, { until: now + seconds * 1000, notified: false }, seconds * 1000);
  return false;
}
