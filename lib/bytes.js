import { requireInput } from './errors.js';

export async function readBounded(stream, limit, tooLarge = `Media terlalu besar (maksimal ${limit / 1048576} MiB).`) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    requireInput(bytes <= limit, tooLarge);
    chunks.push(chunk);
  }
  requireInput(bytes > 0, 'Respons kosong.');
  return Buffer.concat(chunks, bytes);
}
