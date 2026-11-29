import { applyKeywords, greetParticipants } from './automation.js';
import { handleAfk } from './afk.js';
import { continueAudio } from './audio-workflow.js';
import { ExpiringMap } from './cache.js';
import { createOutboundRetryCache } from './outbound-retry.js';
import { UserError } from './errors.js';
import { log as defaultLog, errorCode } from './log.js';
import { moderate, onCooldown } from './moderation.js';
import { groupMember, identity, isAdmin, isPerson, memberIds, messageParts, normalize, parseCommand, reply } from './utils.js';
import { socketScope } from './socket-scope.js';
import { askAI } from './ai.js';
import { downloadPublic } from './downloader.js';
import { makeEmojiSticker, makeSoundSticker, makeSticker, splitSoundSticker, stickerImage, stickerVideo } from './media.js';
import { createStickerOutput } from './sticker-output.js';
import { readMedia } from './media-input.js';
import { speak } from './speech.js';

function servicesFor(signal, overrides) {
  return { askAI: (config, messages) => askAI(config, messages, undefined, signal),
    downloadPublic: input => downloadPublic(input, undefined, signal), readMedia: ref => readMedia(ref, undefined, signal),
    makeSoundSticker: (visual, audio) => makeSoundSticker(visual, audio, signal),
    splitSoundSticker: (visual, audio) => splitSoundSticker(visual, audio, signal), makeSticker: data => makeSticker(data, signal),
    stickerVideo: (data, track) => stickerVideo(data, track, signal),
    makeEmojiSticker: emoji => makeEmojiSticker(emoji, signal), speak: (text, voice) => speak(text, voice, signal), stickerImage, ...overrides };
}
const visible = new Set(['conversation', 'extendedTextMessage', 'imageMessage', 'videoMessage', 'ptvMessage',
  'audioMessage', 'documentMessage', 'stickerMessage', 'contactMessage', 'contactsArrayMessage', 'locationMessage',
  'liveLocationMessage', 'pollCreationMessage', 'pollCreationMessageV2', 'pollCreationMessageV3']);

export function createRuntime({ config, commands, store, now = Date.now, log = defaultLog, overrides = {} }) {
  const outbound = createOutboundRetryCache({ now, log });
  const startedAtSeconds = Math.floor(now() / 1000);
  const memory = Object.fromEntries(Object.entries({ spam: 5000, cooldowns: 10000, notices: 5000, games: 2000,
    photos: 256, history: 500, seen: 10000, afkAliases: 100 }).map(([key, limit]) => [key, new ExpiringMap(now, limit)]));
  const queues = new Map();
  const scopes = new WeakMap();
  function scopeFor(sock) {
    if (!scopes.has(sock)) {
      const scope = socketScope(sock);
      scopes.set(sock, { ...scope, services: servicesFor(scope.signal, overrides) });
    }
    return scopes.get(sock);
  }
  const pendingBySocket = new WeakMap();
  let queued = 0, lastPressure = -Infinity;
  const shared = { config, commands, store, now, log, memory };
  let processing = 0;
  async function heavy(work) {
    if (processing >= 3) throw new UserError('Bot sedang memproses permintaan lain. Coba lagi sebentar.', 'busy');
    processing++;
    try { return await work(); } finally { processing--; }
  }

  async function dispatch(sock, msg, ctx, input, finishOutput) {
    const started = now();
    const command = commands.get(input?.name);
    const fields = { command: command?.name, scope: ctx.selfChat ? 'self' : ctx.group ? 'group' : 'private', waitMs: Math.max(0, started - ctx.receivedAt) };
    let failure;
    try {
      if (msg.key.fromMe && !ctx.selfChat && !input) {
        const selection = memory.photos.get(ctx.scopeKey);
        if (!selection || (selection.visual && !['audioMessage', 'documentMessage'].includes(ctx.parts.type))) return;
      }
      if (await moderate(sock, msg, ctx, Boolean(input))) return;
      ctx.signal.throwIfAborted();
      const greeted = await handleAfk(ctx, command?.name);
      ctx.signal.throwIfAborted();
      if (!input) {
        if (await continueAudio(ctx) || await applyKeywords(msg, ctx)) return;
        if (ctx.selfChat && !greeted && ctx.parts.text && ['conversation', 'extendedTextMessage'].includes(ctx.parts.type)) {
          await ctx.reply(`Bot aktif di chat ini. Ketik ${ctx.prefix}menu untuk melihat perintah.`);
        }
        return;
      }
      if (!command) {
        if (ctx.selfChat) await ctx.reply(`Perintah tidak ditemukan. Ketik ${input.prefix}menu untuk melihat daftar.`);
        return;
      }
      ctx.prefix = input.prefix;
      if (command.groupOnly && !ctx.group) throw new UserError('Perintah ini hanya untuk grup.', 'group_only');
      if (command.admin && ctx.group && !isAdmin(groupMember(await ctx.getGroup(), ctx.sender))) throw new UserError('Hanya admin grup yang bisa memakai perintah ini.', 'permission');
      if (await onCooldown(command, ctx)) {
        log('command.cooldown', fields);
        return;
      }
      if (input.tooLong) throw new UserError('Perintah terlalu panjang (maksimal 8192 karakter).');
      ctx.signal.throwIfAborted();
      await command.execute(sock, msg, input.args, ctx);
      log('command.done', { ...fields, result: 'ok', ms: now() - started });
    } catch (error) {
      if (ctx.signal.aborted) return;
      log(command ? 'command.error' : 'message.error', { ...fields, result: errorCode(error), ms: now() - started });
      failure = error instanceof UserError ? error.message : 'Permintaan gagal diproses. Coba lagi sebentar.';
    } finally { await finishOutput(); }
    if (failure && !ctx.signal.aborted) {
      try { await ctx.reply(failure); }
      catch (error) { log('reply.error', { result: errorCode(error) }); }
    }
  }

  function message(sock, msg, type = 'notify') {
    const key = msg?.key;
    const scope = scopeFor(sock);
    const { signal } = scope;
    if (signal.aborted || !msg?.message || typeof key?.id !== 'string' || !key.id || typeof key.remoteJid !== 'string') return;
    const group = key.remoteJid.endsWith('@g.us');
    if (group && key.fromMe) return;
    if (!group && !isPerson(key.remoteJid)) return;
    if (!group && outbound.wasSentByBot(key.id)) return;
    const ownIds = memberIds(sock.authState?.creds?.me ?? sock.user);
    const destination = group ? key.remoteJid : normalize(key.remoteJid);
    const selfChat = !group && ownIds.includes(destination);
    const fromAccount = selfChat || key.fromMe === true;
    if (type === 'append') {
      const sent = Number(msg.messageTimestamp), current = Math.floor(now() / 1000);
      if (!fromAccount || !Number.isSafeInteger(sent) || sent < Math.max(startedAtSeconds, current - 120) || sent > current + 5) return;
    }
    const user = fromAccount ? { sender: ownIds[0], ids: ownIds, actor: ownIds[0] } : identity(key, group);
    if (!isPerson(user.sender) || (!fromAccount && ownIds.some(id => user.ids.includes(id)))) return;
    const parts = messageParts(msg.message);
    if (!visible.has(parts.type)) return;
    const input = parseCommand(parts.text, config);
    if (fromAccount && !selfChat && !commands.has(input?.name)) {
      if (input || !['imageMessage', 'stickerMessage', 'videoMessage', 'audioMessage', 'documentMessage'].includes(parts.type)) return;
    }
    const jid = selfChat ? user.actor : destination;
    const scopeKey = `${jid}|${user.actor}`;
    const eventKey = fromAccount ? `fromMe|${user.actor}|${key.id}` : `${scopeKey}|${key.id}`;
    let pending = pendingBySocket.get(sock);
    if (memory.seen.get(eventKey) || pending?.has(eventKey)) return;
    const previous = queues.get(scopeKey);
    if (queued >= 512 || previous?.count >= 48) {
      if (now() - lastPressure >= 5000) {
        lastPressure = now();
        log('queue.full', { count: queued, result: previous?.count >= 48 ? 'sender' : 'global' });
      }
      return;
    }
    let metadata;
    const output = createStickerOutput(sock, destination, msg, signal, log);
    const ctx = { ...shared, ...user, group, selfChat, jid, scopeKey, parts, quoted: messageParts(parts.info.quotedMessage),
      receivedAt: now(), prefix: config.prefix, heavy, signal, services: scope.services,
      reply: text => { signal.throwIfAborted(); return reply(sock, destination, text, msg); },
      send: output.send, sendSoundSticker: output.sendSoundSticker,
      editChat: change => store.editChat(jid, chat => { signal.throwIfAborted(); return change(chat); }),
      getGroup: async () => {
        const meta = await (metadata ??= scope.getGroup(jid));
        signal.throwIfAborted();
        return meta;
      } };
    if (!pending) { pending = new Set(); pendingBySocket.set(sock, pending); }
    pending.add(eventKey);
    const queue = previous || { tail: Promise.resolve(), count: 0 };
    queues.set(scopeKey, queue);
    queue.count++;
    queued++;
    queue.tail = queue.tail.then(() => {
      if (signal.aborted || memory.seen.get(eventKey)) return;
      memory.seen.set(eventKey, true, 300000);
      return dispatch(sock, msg, ctx, input, output.finish);
    }).catch(error => log('dispatch.error', { result: errorCode(error) })).finally(() => {
      pending.delete(eventKey);
      queued--;
      if (--queue.count === 0) queues.delete(scopeKey);
    });
    return queue.tail;
  }

  return {
    message, socketOptions: outbound.socketOptions,
    disconnect: sock => scopeFor(sock).close(),
    sweepPrivateCaches() { memory.photos.sweep(); memory.history.sweep(); outbound.sweep(); },
    async upsert(sock, event) {
      if (!['notify', 'append'].includes(event?.type) || !Array.isArray(event.messages)) return;
      const accepted = [];
      for (const msg of event.messages) {
        try { const job = message(sock, msg, event.type); if (job) accepted.push(job); }
        catch (error) { log('message.parse.error', { result: errorCode(error) }); }
      }
      await Promise.all(accepted);
    },
    participants: (sock, event) => greetParticipants(sock, event, store, log, scopeFor(sock)).catch(error => log('greeting.error', { result: errorCode(error) }))
  };
}
