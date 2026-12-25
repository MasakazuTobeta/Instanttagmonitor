import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

function cachedSite() {
  const origin = 'https://example.test';
  const events = {};
  const self = { location: { origin }, addEventListener: (type, fn) => { events[type] = fn; } };
  const stored = new Map();
  const cache = { put: (request, result) => stored.set(request.url, result) };
  const caches = { open: () => cache, match: request => stored.get(request.url)?.clone() };
  const context = { self, caches, URL };
  runInNewContext(script, context);
  return (path, mode, fetch) => {
    context.fetch = fetch;
    let response;
    const request = { url: origin + path, method: 'GET', mode };
    events.fetch({ request, respondWith: result => { response = result; } });
    return response;
  };
}

test('stable URLs revalidate cached pages and PDFs, keeping the last complete offline copy', async () => {
  const get = cachedSite();
  for (const [path, mode] of [['/app/', 'navigate'], ['/app/sheet.pdf?v=arc', 'cors']]) {
    for (const text of ['old', 'current']) {
      const response = await get(path, mode, (_, options) => {
        assert.equal(options.cache, 'no-cache');
        return new Response(text);
      });
      assert.equal(await response.text(), text);
    }
    const part = await get(path, mode, () => new Response('chunk', { status: 206 }));
    assert.equal(part.status, 206);
    const offline = await get(path, mode, () => { throw new Error('offline'); });
    assert.equal(await offline.text(), 'current');
  }
});
