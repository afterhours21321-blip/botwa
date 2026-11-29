export class UserError extends Error {
  constructor(message, code = 'input') {
    super(message);
    this.code = code;
  }
}

export function requireInput(condition, message) {
  if (!condition) throw new UserError(message);
}

export function limitedText(value, max, label = 'Teks') {
  const text = value.trim();
  requireInput(text.length > 0 && [...text].length <= max, `${label} harus 1–${max} karakter.`);
  return text;
}
