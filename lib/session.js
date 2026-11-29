import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { BufferJSON, useMultiFileAuthState } from '@whiskeysockets/baileys';
import { UserError } from './errors.js';

const invalid = () => new UserError('Sesi tidak dapat dibaca dengan aman.', 'session_invalid');
const keyPair = key => Buffer.isBuffer(key?.public) && key.public.length === 32 && Buffer.isBuffer(key.private) && key.private.length === 32;

export async function openSession(folder) {
  let expected;
  try {
    const data = JSON.parse(await readFile(path.join(folder, 'creds.json'), 'utf8'), BufferJSON.reviver);
    if (!keyPair(data?.signedIdentityKey) || !keyPair(data.noiseKey) || !keyPair(data.signedPreKey?.keyPair) ||
        !Number.isInteger(data.registrationId) || !Buffer.isBuffer(data.signedPreKey.signature) || data.signedPreKey.signature.length !== 64 ||
        typeof data.advSecretKey !== 'string' || !data.advSecretKey) throw invalid();
    expected = data.signedIdentityKey.public;
  } catch (error) {
    if (error.code !== 'ENOENT') throw invalid();
    const files = await readdir(folder).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    if (files.length) throw invalid();
  }
  const auth = await useMultiFileAuthState(folder);
  if (expected && !expected.equals(auth.state.creds.signedIdentityKey.public)) throw invalid();
  return auth;
}
