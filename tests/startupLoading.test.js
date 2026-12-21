import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import compression from 'compression';
import { requestJson } from '../shared/requestJson.js';

test('startup requests finish, report failures and time out even during body download', async t => {
  const app = express();
  app.use(compression({ threshold: 1024 }));
  app.get('/ok', (_req, res) => res.json({ success: true, players: Array.from({ length: 500 }, (_, id) => ({ id, name: 'Example player', status: 'AVAILABLE' })) }));
  app.get('/error', (_req, res) => res.status(503).json({ error: 'Database unavailable' }));
  app.get('/slow', (req, res) => { res.type('json'); res.write('{'); req.on('close', () => res.end()); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const result = await requestJson(`${base}/ok`);
  assert.equal(result.players.length, 500);
  await assert.rejects(requestJson(`${base}/error`), /Database unavailable/);
  await assert.rejects(requestJson(`${base}/slow`, {}, 50), /taking too long/);
  const response = await fetch(`${base}/ok`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(response.headers.get('content-encoding'), 'gzip');
  assert.deepEqual(await response.json(), result);
});

test('roster recovers once from a server error and respects session failures and cancellation', async t => {
  const { loadRoster } = await import('../shared/requestJson.js');
  const responses = [500, 200, 401, 503, 503];
  const fetchMock = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/db/bootstrap');
    const status = responses.shift();
    return status === 503 ? new Response('Unavailable', { status }) : Response.json({ success: status === 200 }, { status });
  });
  assert.deepEqual(await loadRoster(), { success: true });
  await assert.rejects(loadRoster(), { status: 401 });
  await assert.rejects(loadRoster(), { status: 503 });
  assert.equal(fetchMock.mock.callCount(), 5);
  const controller = new AbortController();
  fetchMock.mock.mockImplementation(async () => {
    controller.abort();
    throw new TypeError('offline');
  });
  await assert.rejects(loadRoster(controller.signal), /offline/);
  assert.equal(fetchMock.mock.callCount(), 6);
});

test('session startup retries temporary outages but respects sign-out and cancellation', async t => {
  const { loadSession } = await import('../shared/requestJson.js');
  const statuses = [503, 200, 401];
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/auth/me');
    assert.equal(options.cache, 'no-store');
    options.signal.throwIfAborted();
    return Response.json({ user: { id: 'u' } }, { status: statuses.shift() });
  });
  assert.equal((await loadSession()).user.id, 'u');
  await assert.rejects(loadSession(), { status: 401 });
  assert.equal(mock.mock.callCount(), 3);
  await assert.rejects(loadSession(AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(mock.mock.callCount(), 4);
});
