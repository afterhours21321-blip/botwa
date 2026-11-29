import sharp from "sharp";
import { temporaryMedia, transcode } from './ffmpeg.js';
import { limitedText, requireInput, UserError } from './errors.js';
import { stillLimit, motionLimit } from './media.js';
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

function escapeXml(text) {
  return text.replace(
    /[<>&'"]/g,
    (char) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        "'": "&apos;",
        '"': "&quot;",
      })[char],
  );
}

const fontFamily = 'Arial, Helvetica, sans-serif';

async function fitText(text) {
  const words = text.split(' ');
  const maxSize = 82;
  const ink = await sharp({ text: { text: escapeXml(words.join('\n')), font: `${fontFamily} ${maxSize}`, dpi: 72 } }).metadata()
    .catch(() => { throw new UserError('Teks tidak dapat ditampilkan. Coba huruf atau emoji lain.'); });
  return Math.min(maxSize, 420 * maxSize / ink.width, 430 / (1 + 1.25 * (words.length - 1)));
}

function makeSvg(text, fontSize, fading = '') {
  const words = text.split(' ');

  const lineHeight = fontSize * 1.25;
  const startY = fontSize * 1.5;

  const content = words
    .map((word, lineIndex) => {
      const spans = fading && lineIndex === words.length - 1
        ? `${escapeXml(word.slice(0, -fading.length))}<tspan opacity="0.35">${escapeXml(fading)}</tspan>`
        : escapeXml(word);

      return `
      <text
        x="42"
        y="${startY + lineIndex * lineHeight}"
        text-anchor="start"
        dominant-baseline="middle"
        font-family="${fontFamily}"
        font-size="${fontSize}"
        font-weight="400"
        fill="#111111"
      >${spans}</text>
    `;
    })
    .join("");

  return `
    <svg xmlns="http://www.w3.org/2000/svg"
         width="512"
         height="512"
         viewBox="0 0 512 512">
      <rect width="512" height="512" fill="#ffffff"/>
      ${content}
    </svg>
  `;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

async function* typingFrames(text, fontSize, signal) {
  const frame = (typed, fading) => sharp(Buffer.from(makeSvg(typed, fontSize, fading))).ensureAlpha().raw().toBuffer();
  const blank = await frame('');
  for (let i = 0; i < 3; i++) yield blank;
  let typed = '';
  for (const { segment } of segmenter.segment(text)) {
    signal?.throwIfAborted();
    typed += segment;
    if (segment === ' ') continue;
    yield await frame(typed, segment);
    yield await frame(typed);
  }
}

export async function createBratSticker(text, animated = false, signal) {
  signal?.throwIfAborted();
  const cleaned = limitedText(String(text).replace(/\s+/g, ' '), 45);
  requireInput(!/[\u0000-\u001f\ufffe\uffff]/u.test(cleaned), 'Teks mengandung karakter yang tidak bisa ditampilkan.');
  const fontSize = await fitText(cleaned);

  if (!animated) {
    const frame = sharp(Buffer.from(makeSvg(cleaned, fontSize)));
    for (const quality of [90, 70, 50]) {
      signal?.throwIfAborted();
      const sticker = await frame.clone().webp({ quality, effort: 5 }).toBuffer();
      if (sticker.length <= stillLimit) return sticker;
    }
    throw new UserError('Stiker Brat melebihi 100 KiB. Coba teks yang lebih pendek.');
  }

  return temporaryMedia(async tempDir => {
    const output = path.join(tempDir, 'brat.webp');
    for (const quality of [75, 55, 35]) {
      await transcode(tempDir, ['-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '512x512', '-framerate', '30',
        '-i', 'pipe:0', '-an', '-vf', 'tpad=stop_mode=clone:stop=24', '-c:v', 'libwebp_anim', '-lossless', '0',
        '-preset', 'text', '-quality', String(quality), '-loop', '0', 'brat.webp'], signal, typingFrames(cleaned, fontSize, signal));
      if ((await stat(output)).size <= motionLimit) return readFile(output);
    }
    throw new UserError('Animasi Brat melebihi 500 KiB. Coba teks yang lebih pendek.');
  });
}
