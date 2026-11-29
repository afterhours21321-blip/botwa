# Phase 2 engineering review — 2026-11-29

Scope: first-party source, dependency lock and local Baileys patch, isolated v1 JSON fixtures, and synthetic sessions. The baseline was the working directory, not a Git revision. No production message, credential, or workload trace was needed.

## What the previous tests established, and what they missed

- The connection tests cover single-owner backoff, terminal reasons, handler detachment, coalesced credential saves and shutdown. The loopback test exercises the actual startup entrypoint and a WebSocket upgrade. Neither proves successful WhatsApp authentication or subsequent end-to-end delivery.
- The previous queue tests covered a single large batch and work *waiting* to start at disconnect. They did not cover overlapping upserts, slow authorization already in progress, stale uploads, or process cleanup. Runtime work now has a socket lifetime; metadata lookups share an in-flight promise, not a cache of permission decisions. New group actions use the role on the transport participant's current membership row. Group queue keys use the primary participant regardless of optional address hints.
- The previous reminder test covered rejection by the socket, not successful send followed by failure to persist the removal. Now a read barrier claims an item after earlier writes settle. In-process claims distinguish sending, acknowledged, and committing. An acknowledged item retries persistence; an unrelated reminder can proceed on a replacement socket. A process crash between send and commit still has at-least-once semantics.
- Existing media tests really encode/decode WebP, Opus and the beta protobuf. Some download fixtures, however, had only a JPEG prefix or ID3 marker. Tests now use generated JPEG, MP3 and MP4 data. Downloads check an image/video frame or MP3 metadata before forwarding the original bytes. This isn't a whole-file integrity proof. WhatsApp attachments separately verify their expected size and SHA-256 when supplied.
- Credential preflight checked `creds.json`, but the upstream key reader swallowed per-record read/parse errors. The versioned patch distinguishes absent records from unreadable existing ones. No key migration or scanning of every Signal record at startup is performed.

## Command-by-command review

Both configured prefixes reach the same registry and cooldowns. Ordinary message text, quoted authors and configured `ownerNumber` are not administrative credentials.

| Command | Behavior or boundary checked |
| --- | --- |
| `menu` | Category/page/detail navigation; `cari` and `search` return descriptions, constraints and prefix-correct help. Results do not execute commands. |
| `ping` | Tests exercise deduplication, queue pressure, redelivery and an unrelated sender making progress. Extra arguments remain tolerated. |
| `info` | Static public bot/library summary, without secrets or account identifiers; existing permissive argument behavior retained. |
| `antispam` | Admin/group enforcement, numeric limits, explicit moderation actions and case-insensitive settings; role/target selected by primary participant. |
| `autoreply` | Chat-local literal phrase matching, bounded add/update/delete/list, admin in groups; settings writes observe socket retirement. |
| `autoreact` | Same ownership and rule limits, plus single-grapheme emoji validation and reaction to the actual message key. |
| `welcome` | Admin template changes, batched participant mentions, `on`/`off`/`status`; group-name requests share the socket lifetime. |
| `goodbye` | Removal event only, configured chat/template, no self-mention; no further batches from a retired socket. |
| `groupinfo` | Fresh group metadata; admin count now uses the same strict role predicate as permission checks. |
| `members` | Concurrent requests share one outstanding lookup; later requests see a fresh snapshot. |
| `mentionall` | Admin-only, max 300 characters, bounded mention batches; quoted identity does not authorize it. |
| `poll` | Native Baileys single-choice payload; question/option bounds and normalized duplicate rejection. |
| `sticker` | Current or quoted supported media; elapsed time, bytes, pixels and output WebP limits bounded; FFmpeg is abortable. |
| `toimg` | Requires a quoted WebP sticker; returns the first frame, including from the native sound-sticker wrapper. |
| `audiosticker` | Caption/quote, reverse quote, sender/chat isolation, expiry/cancel, ordered split and partial failure. Equal-duration parts reuse only this job's visual. |
| `stickersound` | Quotes a sticker with a track; validates actual MP3/Opus metadata in addition to declared MIME. |
| `stickerinfo` | Bounded text reply from quoted sticker metadata without downloading the attachment; reported dimensions are descriptive. |
| `brat` | Bounded, XML-escaped text rendered locally by Sharp; heavy-job admission applies. |
| `bratvid` | Same input bound; shared FFmpeg lifecycle, no repeated rasterization of the 24-frame closing hold. |
| `download` | HTTPS platform allowlists, redirect checks, streamed byte limit, media checks and connection cancellation. |
| `tts` | Offline ID/EN synthesis; explicit text wins over a quoted text/caption; either path enforces 300 characters. |
| `ai` | Only explicit prompts, isolated expiring history, reset, bounded provider response, timeout/cancellation and sanitized errors. |
| `remind` | Duration, text and per-user quotas; creator/chat-only list, move and cancel; active sends cannot be edited. |
| `afk` | Reason length and alias handling; notices for mentions/replies require present group membership. |
| `back` | Clears the sender's known AFK aliases; takes no arguments. |
| `guess` | Per-chat/player state, seven moves, numeric range, expiry, win/loss feedback. |
| `trivia` | Per-player question, bounded answer set, expiry and completion. |
| `rps` | Indonesian and English choices, one valid argument, no persistent game state. |

## Measurements

Windows, Node 26.13.1; synthetic sockets, temporary local files. These are counts of operations, not throughput or production latency estimates.

| Workload | Before | After |
| --- | ---: | ---: |
| One batch of 32 `.members` commands from different participants in the same group | 32 calls to `groupMetadata` | 1 call; 32 replies |
| Send 10 due reminders successfully, counting committed `store.update` calls after creation | 20 full-state commits | 10 commits; 10 sends |
| Split one photo and a 24-second generated tone into three native stickers; count child processes using Node's `child_process` diagnostics channel | 7 FFmpeg launches | 5 launches; 3 stickers |

For `bratvid Halo`, decoded animation duration was 1166 ms before and after. Production logs now separate time waiting in the message queue (`waitMs`) from execution time (`ms`). The socket's own uploads may finish after disconnect; an upload already accepted by the network cannot be revoked. The bot checks the socket lifetime before relaying the sound sticker.

## Verification and change map

The original 40 tests passed before edits. The final isolated `npm ci` applied the pinned Baileys patch, `npm run check` loaded 28 commands, and `npm test` passed 60/60 (none skipped). The clean install used the existing FFmpeg executable. The suite includes the real `npm start` entrypoint with loopback transport, actual filesystem rename failures, a running FFmpeg child being cancelled, real media decoding, and native sound-sticker wire tests. The backup CLI produced a byte-identical synthetic snapshot. `node --check` passed on 53 first-party JS/MJS modules; `npm audit` reported zero known advisories. No new dependency or lockfile change. Live account pairing, phone playback, and remote provider availability were outside this verification.

| Area | Changed paths |
| --- | --- |
| Startup, storage and recovery | `index.js`, `package.json`, `lib/preflight.js`, `lib/store.js`, `lib/reminders.js`, `.gitignore` |
| Socket lifetime, identity and diagnostics | `lib/socket-scope.js`, `lib/runtime.js`, `lib/utils.js`, `lib/afk.js`, `lib/moderation.js`, `lib/automation.js`, `lib/log.js`, `patches/@whiskeysockets+baileys+6.7.24.patch` |
| Services and processing | `lib/bytes.js`, `lib/media-input.js`, `lib/media.js`, `lib/ffmpeg.js`, `lib/brat.js`, `lib/speech.js`, `lib/sound-sticker.js`, `lib/ai.js`, `lib/downloader.js` |
| Commands | `commands/antispam.js`, `commands/automation.js`, `commands/brat.js`, `commands/bratvid.js`, `commands/group.js`, `commands/media.js`, `commands/menu.js`, `commands/remind.js` |
| Verification | `test/connection.test.js`, `test/media.test.js`, `test/reminders.test.js`, `test/services.test.js`, `test/sound-sticker.test.js`, `test/stale-work.test.js`, `test/storage-recovery.test.js` |
| Documentation | `README.md`, `docs/phase-2-review.md` |

## Storage and next decisions

- Keep JSON v1 and one process per data file. Writes are validated, flushed to an exclusively created temporary file beside the target, then renamed. Readers see committed state; mutators are synchronous. Directory metadata is not explicitly fsynced, so this is not a guarantee against every power-loss scenario.
- See the [operator instructions](../README.md#data-log-dan-pengujian) for non-overwriting application-data snapshots and restore into a separate file. Publishing a backup requires hard-link support. Protect backups as personal data. Backing up WhatsApp authentication is a separate, private operator procedure.
- First validate current beta playback, reconnect, and provider connectivity with a dedicated staging account. Then collect queue waits, retry rates, store sizes and write latency over a representative period. No production load or filesystem measurements justified a database migration in this pass.
- If multi-process operation becomes necessary, introduce a storage adapter and transactional claims, import a validated copy into a separate database, reconcile counts/identities/due times, test recovery and rollback, and cut over **one writer** only after approval. Keep the original snapshot. Evaluate the Baileys upgrade and authentication-store lifecycle separately from that migration.
