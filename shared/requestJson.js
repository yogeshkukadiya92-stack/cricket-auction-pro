/** Bound headers and body reads; cancelled or timed-out writes must remain pending. */
export async function requestJson(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  const abort = () => controller.abort(externalSignal.reason);
  if (externalSignal?.aborted) abort();
  else externalSignal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const { onEtag, ...fetchOptions } = options;
    const response = await fetch(url, { ...fetchOptions, signal: controller.signal });
    if (response.status === 304) return null;
    const data = await response.json().catch(error => {
      if (response.ok || controller.signal.aborted) throw error;
      return {}; // A proxy may return HTML on failure.
    });
    if (!response.ok) throw Object.assign(new Error(data.error || `Request failed (${response.status}). Please retry.`), { status: response.status });
    if (response.headers.get('etag')) onEtag?.(response.headers.get('etag'));
    return data;
  } catch (error) {
    if (timedOut) throw Object.assign(new Error('The server is taking too long. Check your connection and retry.'), { name: 'TimeoutError' });
    throw error;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abort);
  }
}

/** Instantiate within a scoped effect: validators are never shared between accounts or pages. */
export function createJsonPoller() {
  let etag = '';
  return (url, options = {}, timeoutMs = 10000) => requestJson(url, {
    ...options,
    headers: { ...options.headers, ...(etag ? { 'If-None-Match': etag } : {}) },
    onEtag: value => { etag = value; },
  }, timeoutMs);
}

// Retry only idempotent startup reads. Never replay pending writes or login.
export function loadSession(signal, timeoutMs = 6000) {
  return startupRead('/api/auth/me', signal, timeoutMs);
}

export async function loadRoster(signal, timeoutMs = 20000) {
  return startupRead('/api/db/bootstrap', signal, timeoutMs);
}

async function startupRead(url, signal, timeoutMs) {
  const read = () => requestJson(url, { signal, cache: 'no-store' }, timeoutMs);
  try {
    return await read();
  } catch (error) {
    const temporary = [408, 500, 502, 503, 504].includes(error.status)
      || error.name === 'TimeoutError' || error instanceof TypeError;
    if (!temporary || signal?.aborted) throw error;
    await new Promise(resolve => setTimeout(resolve, 350 + Math.random() * 300));
    signal?.throwIfAborted();
    return read();
  }
}
