import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, copyFile, cp, mkdir, readdir, rm, symlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';

test('production entrypoint starts Baileys, makes a loopback WebSocket request and shuts down using an isolated empty session', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wa-boot-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = fileURLToPath(new URL('../', import.meta.url));
  for (const file of ['package.json', 'index.js', 'config.js']) await copyFile(path.join(root, file), path.join(dir, file));
  for (const folder of ['lib', 'commands']) await cp(path.join(root, folder), path.join(dir, folder), { recursive: true });
  await symlink(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  const hook = path.join(dir, 'loopback.mjs');
  await copyFile(path.join(root, 'test-support/start-loopback.mjs'), hook);
  await mkdir(path.join(dir, 'ephemeral-auth'));
  const args = process.env.npm_execpath ? [process.env.npm_execpath, 'start'] : ['index.js'];
  const { stdout } = await promisify(execFile)(process.execPath, args, { cwd: dir, timeout: 20000, windowsHide: true,
    env: { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(hook).href}`, BOT_SESSION_DIR: 'ephemeral-auth', BOT_DATA_FILE: 'sandbox/state.json', OPENAI_API_KEY: '' } });
  assert.match(stdout, /connection.connecting/); assert.match(stdout, /loopback.upgrade/); assert.match(stdout, /connection.stopped/);
  assert.doesNotMatch(stdout, /connection\.retry|startup\.error|connection\.open/);
  const entries = await readdir(dir);
  assert.ok(entries.includes('sandbox')); assert.ok(!entries.includes('session') && !entries.includes('data'));
});
