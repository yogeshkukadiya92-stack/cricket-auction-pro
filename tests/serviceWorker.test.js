import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://auction.example';
const html = '<script src="/assets/index-Abcdef12.js"></script><link href="/assets/index-Ghijkl34.css">';
const page = body => new Response(body, { headers: { 'content-type': 'text/html' } });

test('offline navigation uses a complete shell and leaves API requests to the network', async () => {
  const listeners = new Map();
  const entries = new Map();
  const removed = [];
  const cache = {
    match: async request => entries.get(request.url || request)?.clone(),
    put: async (request, response) => entries.set(request.url || request, response.clone()),
    addAll: async urls => {
      if (urls.some(url => url.includes('Unavailable'))) throw new Error('Asset missing');
      for (const url of urls) entries.set(url, new Response('asset'));
    },
  };
  let network = async () => page(html);
  runInNewContext(source, {
    self: {
      location: { origin },
      addEventListener: (name, handler) => listeners.set(name, handler),
      clients: { claim: async () => {} },
    },
    caches: {
      open: async () => cache,
      keys: async () => ['another-app', 'cricket-auction-pro-shell-v4'],
      delete: async key => removed.push(key),
    },
    fetch: request => network(request),
    URL, setTimeout, clearTimeout,
  });

  function dispatch(type, pathname, mode) {
    let response, background;
    listeners.get(type)({
      request: { url: origin + pathname, method: 'GET', mode },
      respondWith: value => { response = value; },
      waitUntil: value => { background = value; },
    });
    return { response, background };
  }

  await dispatch('install').background;
  await dispatch('activate').background;
  assert.deepEqual(removed, ['cricket-auction-pro-shell-v4']);
  assert.ok(entries.has('/assets/index-Abcdef12.js'));
  assert.ok(entries.has('/assets/index-Ghijkl34.css'));
  const broken = '<script src="/assets/index-Unavailable.js"></script>';
  network = async () => page(broken);
  const upgrade = dispatch('fetch', '/', 'navigate');
  await upgrade.response;
  await upgrade.background;
  network = async () => { throw new Error('Offline'); };
  const offline = dispatch('fetch', '/?mode=players&tournamentId=example', 'navigate');
  assert.equal(await (await offline.response).text(), html);
  await offline.background;
  assert.equal(dispatch('fetch', '/api/db/bootstrap', 'cors').response, undefined);
});
