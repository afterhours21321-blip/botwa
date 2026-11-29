import { readdir } from 'node:fs/promises';
import { log } from './log.js';

export async function loadCommands(directory = new URL('../commands/', import.meta.url), report = log) {
  const commands = new Map();
  for (const file of (await readdir(directory)).filter(name => name.endsWith('.js')).sort()) {
    const moduleName = /^[\w-]+\.js$/.test(file) ? file.slice(0, -3) : undefined;
    try {
      const { default: exported } = await import(new URL(file, directory));
      for (const command of [exported].flat()) {
        const name = typeof command?.name === 'string' && command.name.toLowerCase();
        if (!name || !/^[a-z0-9_-]+$/.test(name) || typeof command.execute !== 'function' || commands.has(name)) {
          report('command.load.error', { command: moduleName, result: 'invalid_or_duplicate' });
          continue;
        }
        commands.set(name, { ...command, name });
      }
    } catch {
      report('command.load.error', { command: moduleName, result: 'import_failed' });
    }
  }
  return commands;
}
