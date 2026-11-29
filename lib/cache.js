export class ExpiringMap {
  #entries = new Map();
  constructor(now = Date.now, limit = 5000) {
    this.now = now;
    this.limit = limit;
  }
  get(key, at = this.now()) {
    const item = this.#entries.get(key);
    if (item && item.until > at) return item.value;
    this.delete(key);
  }
  set(key, value, ttlMs) {
    this.delete(key);
    if (this.#entries.size >= this.limit) this.delete(this.#entries.keys().next().value);
    this.#entries.set(key, { value, until: this.now() + ttlMs });
    return value;
  }
  delete(key) { this.#entries.delete(key); }
  sweep() {
    const at = this.now();
    for (const [key, item] of this.#entries) if (item.until <= at) this.delete(key);
  }
}
