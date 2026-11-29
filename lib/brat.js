import sharp from "sharp";
import { temporaryMedia, transcode } from './ffmpeg.js';
import { readFile } from "node:fs/promises";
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

function makeSvg(text, fadeOpacity = 1) {
  const words = text.split(" ");

  const longestWord = Math.max(
    1,
    ...words.map((word) => Array.from(word).length),
  );

  const fontSize = Math.max(
    30,
    Math.min(
      82,
      430 / (1 + 1.25 * (words.length - 1)),
      430 / (longestWord * 0.6),
    ),
  );

  const lineHeight = fontSize * 1.25;
  const startY = fontSize * 1.5;

  const content = words
    .map((word, lineIndex) => {
      const characters = Array.from(word);

      const spans = characters
        .map((char, index) => {
          const opacity =
            lineIndex === words.length - 1 && index === characters.length - 1
              ? fadeOpacity
              : 1;

          return `<tspan opacity="${opacity}">${escapeXml(char)}</tspan>`;
        })
        .join("");

      return `
      <text
        x="42"
        y="${startY + lineIndex * lineHeight}"
        text-anchor="start"
        dominant-baseline="middle"
        font-family="Arial, Helvetica, sans-serif"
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

export async function createBratSticker(text, animated = false, signal) {
  signal?.throwIfAborted();
  const cleaned = String(text).trim().replace(/\s+/g, " ");

  const chars = Array.from(cleaned);

  if (!chars.length) {
    throw new Error("Teks tidak boleh kosong.");
  }

  if (chars.length > 45) {
    throw new Error("Maksimal 45 karakter.");
  }

  if (!animated) {
    return sharp(Buffer.from(makeSvg(cleaned)))
      .webp({
        quality: 90,
        effort: 5,
      })
      .toBuffer();
  }

  return temporaryMedia(async tempDir => {
    const frames = [
      { text: "", opacity: 1 },
      { text: "", opacity: 1 },
      { text: "", opacity: 1 },
    ];

    let typed = "";

    for (const char of chars) {
      typed += char;

      if (char === " ") continue;

      frames.push({
        text: typed,
        opacity: 0.35,
      });

      frames.push({
        text: typed,
        opacity: 1,
      });
    }

    for (let i = 0; i < frames.length; i++) {
      signal?.throwIfAborted();
      const filename = path.join(
        tempDir,
        `frame-${String(i).padStart(3, "0")}.png`,
      );

      await sharp(Buffer.from(makeSvg(frames[i].text, frames[i].opacity)))
        .png()
        .toFile(filename);
    }

    const output = path.join(tempDir, "brat.webp");

    await transcode(tempDir, [
        "-framerate",
        "30",
        "-start_number",
        "0",
        "-i",
        path.join(tempDir, "frame-%03d.png"),
        "-an",
        "-vf", "tpad=stop_mode=clone:stop=24",
        "-c:v",
        "libwebp_anim",
        "-lossless",
        "0",
        "-quality",
        "75",
        "-preset",
        "text",
        "-loop",
        "0",
        output,
      ], signal);

    return await readFile(output);
  });
}
