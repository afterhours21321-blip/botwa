import { UserError } from './errors.js';
import { readBounded } from './bytes.js';

export async function askAI(config, messages, fetcher = fetch, lifetime) {
  if (!config.apiKey) throw new UserError('AI belum diaktifkan. Pengelola bot perlu mengatur OPENAI_API_KEY.', 'ai_setup');
  try {
    const timeout = AbortSignal.timeout(25000);
    const response = await fetcher('https://api.openai.com/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: lifetime ? AbortSignal.any([timeout, lifetime]) : timeout,
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.model, max_completion_tokens: 600, store: false,
        messages: [{ role: 'system', content: 'Jawab singkat dan jelas dalam bahasa pengguna.' }, ...messages] })
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) throw new UserError('Kuota AI sedang penuh. Coba lagi nanti.', 'ai_rate');
      if ([401, 403, 404].includes(response.status)) throw new UserError('Konfigurasi AI perlu diperiksa oleh pengelola bot.', 'ai_setup');
      throw new UserError('Layanan AI sedang tidak tersedia.', 'ai_provider');
    }
    let data;
    try { data = JSON.parse(await readBounded(response.body, 128 * 1024, 'Respons AI terlalu besar.')); }
    catch { throw new UserError('Respons AI tidak valid atau terlalu besar. Coba lagi nanti.', 'ai_response'); }
    const answer = data?.choices?.[0]?.message?.content;
    if (typeof answer !== 'string' || !answer.trim()) throw new UserError('AI tidak mengirim jawaban. Coba pertanyaan lain.', 'ai_empty');
    return answer.trim().slice(0, 3500);
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('AI tidak dapat dihubungi. Coba lagi nanti.', 'ai_connection');
  }
}
