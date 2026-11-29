import { randomBytes } from 'node:crypto';
import { limitedText, requireInput } from './errors.js';
import { errorCode } from './log.js';
import { tag } from './utils.js';

const units = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
const owned = (r, ctx) => r.chat === ctx.jid && (ctx.ids.includes(r.owner) || ctx.ids.includes(r.mention));
const claimsByStore = new WeakMap();

export function myReminders(ctx) {
  return ctx.store.state.reminders.filter(r => owned(r, ctx)).sort((a, b) => a.due - b.due);
}

function delayFor(ctx, duration) {
  const match = /^(\d{1,7})([smhd])$/i.exec(duration);
  const delay = match && Number(match[1]) * units[match[2].toLowerCase()];
  requireInput(delay >= 1000 && delay <= 30 * units.d, `Pilih durasi 1 detik–30 hari. Contoh: ${ctx.prefix}remind 15m Minum air`);
  return delay;
}

export function addReminder(ctx, duration, input) {
  const delay = delayFor(ctx, duration);
  const text = limitedText(input, 500, 'Isi pengingat');
  return ctx.store.update(state => {
    ctx.signal?.throwIfAborted();
    requireInput(state.reminders.filter(r => owned(r, ctx)).length < 20 && state.reminders.length < 2000, 'Daftar pengingat penuh. Hapus pengingat lama.');
    const id = randomBytes(8).toString('hex');
    state.reminders.push({ id, chat: ctx.jid, owner: ctx.actor, mention: ctx.sender, due: ctx.now() + delay, text });
    return id;
  });
}

function editableIndex(state, ctx, id) {
  ctx.signal?.throwIfAborted();
  const index = state.reminders.findIndex(r => r.id === id && owned(r, ctx));
  requireInput(index !== -1, 'Pengingat tidak ditemukan di daftarmu untuk chat ini.');
  requireInput(!claimsByStore.get(ctx.store)?.has(id), 'Pengingat sudah sedang dikirim.');
  return index;
}

export function moveReminder(ctx, id, duration) {
  const delay = delayFor(ctx, duration);
  return ctx.store.update(state => {
    const r = state.reminders[editableIndex(state, ctx, id)];
    r.due = ctx.now() + delay;
    delete r.retryAt; delete r.attempts; delete r.sending;
  });
}

export function cancelReminder(ctx, id) {
  return ctx.store.update(state => {
    state.reminders.splice(editableIndex(state, ctx, id), 1);
  });
}

export function createReminderDelivery(store, log, now = Date.now) {
  let socket, timer, running;
  const claims = claimsByStore.get(store) || new Map();
  claimsByStore.set(store, claims);
  async function deliver() {
    const active = socket;
    if (!active) return;
    for (const candidate of store.state.reminders) {
      if (socket !== active) break;
      if ((candidate.retryAt || candidate.due) > now()) continue;
      const { id } = candidate;
      if (claims.get(id) === 'sending' || claims.get(id) === 'committing') continue;
      if (claims.get(id) !== 'sent') {
        const item = await store.inspect(state => {
          const current = state.reminders.find(r => r.id === id);
          if (socket !== active || claims.has(id) || !current || (current.retryAt || current.due) > now()) return;
          claims.set(id, 'sending');
          return current;
        });
        if (!item) continue;
        if (socket !== active) { claims.delete(id); break; }
        try {
          const mentions = item.chat.endsWith('@g.us') ? [item.mention] : [];
          const text = `⏰ ${mentions.length ? tag(item.mention) + ' · ' : ''}${item.text}`;
          await active.sendMessage(item.chat, { text, mentions }, { messageId: `3EB0${id.toUpperCase()}` });
          claims.set(id, 'sent');
        } catch (error) {
          log('reminder.send.error', { result: errorCode(error) });
          try {
            await store.update(state => {
              const r = state.reminders.find(r => r.id === id);
              if (!r) return;
              delete r.sending;
              r.attempts = Math.min((r.attempts || 0) + 1, 10);
              r.retryAt = now() + Math.min(3600000, 5000 * 2 ** (r.attempts - 1));
            });
          } finally { claims.delete(id); }
          continue;
        }
      }
      claims.set(id, 'committing');
      try { await store.update(state => { state.reminders = state.reminders.filter(r => r.id !== id); }); }
      catch (error) { claims.set(id, 'sent'); throw error; }
      claims.delete(id);
      log('reminder.delivered', { scope: candidate.chat.endsWith('@g.us') ? 'group' : 'private' });
    }
  }
  function tick() {
    if (!running) {
      const job = deliver().catch(error => log('reminder.store.error', { result: errorCode(error) })).finally(() => {
        if (running === job) running = undefined;
      });
      running = job;
    }
    return running;
  }
  function stop(closedSocket) {
    if (closedSocket && closedSocket !== socket) return;
    clearInterval(timer);
    socket = undefined;
    running = undefined;
  }
  return {
    start(sock) {
      stop();
      socket = sock;
      timer = setInterval(tick, 2000);
      timer.unref();
      return tick();
    }, stop, tick
  };
}
