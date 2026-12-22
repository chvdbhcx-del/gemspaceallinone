// Hivo Space for iPhone: which «Ответы ИИ» requests the worker passes on (see aiRelay in worker.js): only to the
// services the app offers (AI_P in hovi/app.js) and only with the headers they need, so it is no open proxy.
const AI_HOSTS = new Set(['generativelanguage.googleapis.com', 'api.openai.com', 'api.anthropic.com', 'openrouter.ai', 'api.groq.com', 'api.deepseek.com']);
const AI_PASS = new Set(['authorization', 'x-api-key', 'anthropic-version', 'x-goog-api-key', 'content-type', 'http-referer', 'x-title']);
export function aiJob(job) {
  if (!job || typeof job !== 'object') return { error: 'пустой запрос' };
  let u;
  try { u = new URL(String(job.url || '')); } catch (e) { return { error: 'неверный адрес сервиса ИИ' }; }
  if (u.protocol !== 'https:' || u.username || u.password) return { error: 'адрес сервиса ИИ должен начинаться с https://' };
  if (!AI_HOSTS.has(u.host)) return { error: 'это не адрес сервиса ИИ' };
  const headers = new Headers();
  for (const [k, v] of Object.entries(job.headers || {})) {
    if (AI_PASS.has(k.toLowerCase()) && typeof v === 'string' && v.length < 4096) headers.set(k, v);
  }
  headers.set('user-agent', 'HivoSpace');
  if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  const body = typeof job.body === 'string' ? job.body : JSON.stringify(job.body || {});
  if (body.length > 14500000) return { error: 'слишком большой запрос' };
  return { url: u.toString(), init: { method: 'POST', headers, body, redirect: 'manual' } };
}
