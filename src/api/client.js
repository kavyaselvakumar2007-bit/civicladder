// Thin API client: every request carries lang so the backend stays bilingual-ready.
// It NEVER returns null/undefined for a "successful" call: a static host that answers
// /api/* with index.html (HTTP 200) is detected and reported as BACKEND_UNAVAILABLE.

const API_BASE = (import.meta.env && import.meta.env.VITE_API_BASE) || '';
const TIMEOUT_MS = 8000;

function apiError(code, extra = {}) {
  const e = new Error(code);
  e.code = code; // NETWORK_ERROR | TIMEOUT | BACKEND_UNAVAILABLE | HTTP_ERROR | <server error code>
  Object.assign(e, extra);
  return e;
}

async function request(path, options = {}, lang = 'en', { retryGet = true } = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const attempt = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        ...options,
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'Accept-Language': lang, ...(options.headers || {}) },
      });
    } catch (e) {
      throw apiError(e && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    if (body === null || typeof body !== 'object') {
      // e.g. Netlify/static hosting returning index.html for /api/* with status 200
      throw apiError('BACKEND_UNAVAILABLE', { status: res.status });
    }
    if (!res.ok) throw apiError(body.error || 'HTTP_ERROR', { status: res.status });
    return body;
  };
  try {
    return await attempt();
  } catch (e) {
    const transient = e.code === 'NETWORK_ERROR' || e.code === 'TIMEOUT';
    if (method === 'GET' && retryGet && transient) {
      await new Promise((r) => setTimeout(r, 500));
      return attempt();
    }
    throw e;
  }
}

export function interpret(text, lang, knownIds, alternatives = []) {
  return request('/api/interpret', { method: 'POST', body: JSON.stringify({ text, lang, knownIds, alternatives }) }, lang);
}

// Idempotency-Key is not required by the server; the UI disables the button while submitting.
export function createComplaint(payload, lang) {
  return request('/api/complaints', { method: 'POST', body: JSON.stringify({ ...payload, lang }) }, lang);
}

export function getComplaint(id, lang) {
  return request(`/api/complaints/${encodeURIComponent(id)}`, {}, lang);
}

export function getComplaints(ids, lang) {
  return request(`/api/complaints?ids=${encodeURIComponent(ids.join(','))}`, {}, lang);
}

export function resolveComplaint(id, lang) {
  return request(`/api/complaints/${encodeURIComponent(id)}/resolve`, { method: 'POST' }, lang);
}

export function demoAdvance(days, lang) {
  return request('/api/demo/advance', { method: 'POST', body: JSON.stringify({ days }) }, lang);
}

export function demoReset(lang) {
  return request('/api/demo/reset', { method: 'POST' }, lang);
}

export function getClock(lang) {
  return request('/api/clock', {}, lang);
}

export async function health() {
  const body = await request('/api/health', {}, 'en', { retryGet: false });
  if (!body.ok) throw apiError('BACKEND_UNAVAILABLE');
  return body;
}

const api = { interpret, createComplaint, getComplaint, getComplaints, resolveComplaint, demoAdvance, demoReset, getClock, health };
export default api;
