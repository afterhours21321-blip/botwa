import { maxMediaBytes } from './media-input.js';
import { checkDownload } from './media.js';
import { readBounded } from './bytes.js';
import { requireInput, UserError } from './errors.js';

const formats = {
  jpeg: ['image', 'image/jpeg'], png: ['image', 'image/png'], mp4: ['video', 'video/mp4'],
  mp3: ['audio', 'audio/mpeg'], gif: ['document', 'image/gif'], webp: ['document', 'image/webp']
};
const usage = 'Gunakan tautan File: dari Wikimedia Commons atau tautan file /download/ dari Internet Archive.';

function secure(url) { return url.protocol === 'https:' && !url.username && !url.password && !url.port; }

export function sourceFor(input) {
  let url;
  try { url = new URL(input); } catch { throw new UserError(usage); }
  requireInput(input.length <= 2048 && secure(url), usage);
  let provider, filename;
  if (url.hostname === 'commons.wikimedia.org' && url.pathname.startsWith('/wiki/File:')) {
    provider = 'commons';
    try { filename = decodeURIComponent(url.pathname.slice('/wiki/File:'.length)); } catch { throw new UserError(usage); }
    requireInput(filename && !filename.includes('/'), usage);
    url = new URL(`/wiki/Special:Redirect/file/${encodeURIComponent(filename)}`, url.origin);
  } else if (url.hostname === 'upload.wikimedia.org' && url.pathname.startsWith('/wikipedia/commons/')) {
    provider = 'commons';
  } else if (url.hostname === 'archive.org' && /^\/download\/[\w.-]+\/.+$/u.test(url.pathname)) {
    provider = 'archive';
  } else throw new UserError(usage);
  if (!filename) {
    try { filename = decodeURIComponent(url.pathname.split('/').pop()); } catch { throw new UserError(usage); }
  }
  const ext = filename.split('.').pop().toLowerCase();
  const format = ext === 'jpg' ? 'jpeg' : ext;
  requireInput(Object.hasOwn(formats, format), 'Format unduhan: JPG, PNG, WebP, GIF, MP4, atau MP3.');
  url.hash = '';
  url.search = '';
  return { url, provider, format };
}

function trusted(url, provider) {
  if (!secure(url)) return false;
  return provider === 'archive' ? url.hostname === 'archive.org' || url.hostname.endsWith('.archive.org')
    : ['commons.wikimedia.org', 'upload.wikimedia.org'].includes(url.hostname);
}

export async function downloadPublic(input, fetcher = fetch, lifetime) {
  const source = sourceFor(input);
  let url = source.url;
  const timeout = AbortSignal.timeout(30000);
  const signal = lifetime ? AbortSignal.any([timeout, lifetime]) : timeout;
  try {
    for (let hop = 0; hop <= 4; hop++) {
      requireInput(trusted(url, source.provider), 'Pengalihan tautan di luar platform tidak didukung.');
      const response = await fetcher(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'Bot-WA/1.0 (Wikimedia Commons and Internet Archive media downloader)' } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        requireInput(location, 'Tautan pengalihan tidak valid.');
        url = new URL(location, url);
        continue;
      }
      const mime = (response.headers.get('content-type') || '').split(';')[0].toLowerCase();
      if (!response.ok || !response.body || mime.includes('html') || Number(response.headers.get('content-length')) > maxMediaBytes) {
        await response.body?.cancel();
        throw new UserError('File tidak tersedia atau melebihi batas 12 MiB.', 'download_unavailable');
      }
      const data = await readBounded(response.body, maxMediaBytes);
      await checkDownload(data, source.format, signal);
      const [key, mimetype] = formats[source.format];
      return { [key]: data, mimetype, ...(key === 'document' && { fileName: `media.${source.format}` }) };
    }
    throw new UserError('Terlalu banyak pengalihan tautan.');
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('Unduhan gagal atau melewati batas waktu. Coba tautan file lain.', 'download_connection');
  }
}
