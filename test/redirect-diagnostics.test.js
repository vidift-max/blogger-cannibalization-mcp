import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRedirectChain } from '../src/redirect-diagnostics.js';

function response(status, location) {
  return { status, headers: { get: name => name.toLowerCase() === 'location' ? location || null : null } };
}

test('identifies a redirect that lands on the homepage', async () => {
  const result = await inspectRedirectChain(
    'https://www.smarttravelfinance.com/p/old-page.html',
    'smarttravelfinance.com',
    async url => url.endsWith('/old-page.html') ? response(301, '/') : response(200)
  );
  assert.equal(result.classification, 'redirect_to_homepage');
  assert.equal(result.finalUrl, 'https://www.smarttravelfinance.com/');
});

test('identifies HTTPS normalization without treating it as a broken redirect', async () => {
  const result = await inspectRedirectChain(
    'http://www.smarttravelfinance.com/2026/07/post.html',
    'smarttravelfinance.com',
    async url => url.startsWith('http://') ? response(301, 'https://www.smarttravelfinance.com/2026/07/post.html') : response(200)
  );
  assert.equal(result.classification, 'https_normalization');
});

test('detects redirect loops', async () => {
  const result = await inspectRedirectChain(
    'https://www.smarttravelfinance.com/a',
    'smarttravelfinance.com',
    async url => response(302, url.endsWith('/a') ? '/b' : '/a')
  );
  assert.equal(result.classification, 'redirect_loop');
});

test('blocks redirects to another host without fetching the destination', async () => {
  let calls = 0;
  const result = await inspectRedirectChain(
    'https://www.smarttravelfinance.com/a',
    'smarttravelfinance.com',
    async () => { calls += 1; return response(301, 'https://example.org/'); }
  );
  assert.equal(result.classification, 'external_redirect_blocked');
  assert.equal(calls, 1);
});

test('rejects a URL outside the owned blog host', async () => {
  let calls = 0;
  const result = await inspectRedirectChain(
    'https://example.org/a',
    'smarttravelfinance.com',
    async () => { calls += 1; return response(200); }
  );
  assert.equal(result.classification, 'blocked_url');
  assert.equal(calls, 0);
});

test('returns a bounded network error', async () => {
  const result = await inspectRedirectChain(
    'https://www.smarttravelfinance.com/a',
    'smarttravelfinance.com',
    async () => { const error = new Error('timeout'); error.name = 'TimeoutError'; throw error; }
  );
  assert.equal(result.classification, 'network_error');
});

test('uses a minimal range GET when the origin does not support HEAD', async () => {
  const methods = [];
  const result = await inspectRedirectChain(
    'https://www.smarttravelfinance.com/a',
    'smarttravelfinance.com',
    async (_url, options) => {
      methods.push(options.method);
      return response(options.method === 'HEAD' ? 405 : 200);
    }
  );
  assert.deepEqual(methods, ['HEAD', 'GET']);
  assert.equal(result.classification, 'no_redirect');
});

test('verifies a HEAD 204 with a minimal GET before classifying the URL', async () => {
  const methods = [];
  const result = await inspectRedirectChain(
    'https://www.smarttravelfinance.com/a',
    'smarttravelfinance.com',
    async (_url, options) => {
      methods.push(options.method);
      return response(options.method === 'HEAD' ? 204 : 200);
    }
  );
  assert.deepEqual(methods, ['HEAD', 'GET']);
  assert.equal(result.status, 200);
  assert.equal(result.classification, 'no_redirect');
});

test('follows a redirect discovered by GET after HEAD returns 204', async () => {
  const methods = [];
  const result = await inspectRedirectChain(
    'https://www.smarttravelfinance.com/old-page',
    'smarttravelfinance.com',
    async (url, options) => {
      methods.push(options.method);
      if (options.method === 'HEAD' && url.endsWith('/old-page')) return response(204);
      if (url.endsWith('/old-page')) return response(301, '/');
      return response(200);
    }
  );
  assert.deepEqual(methods, ['HEAD', 'GET', 'HEAD']);
  assert.equal(result.classification, 'redirect_to_homepage');
  assert.equal(result.finalUrl, 'https://www.smarttravelfinance.com/');
});

import { isFreshNoRedirectVerification } from '../src/redirect-diagnostics.js';

test('fresh HTTP no-redirect check supersedes an older Google redirect snapshot', () => {
  assert.equal(isFreshNoRedirectVerification(
    { inspected_at: '2026-12-07T05:00:00.000Z' },
    { classification: 'no_redirect', checked_at: '2026-12-07T05:01:00.000Z' }
  ), true);
});

test('older HTTP verification cannot supersede a newer Google inspection', () => {
  assert.equal(isFreshNoRedirectVerification(
    { inspected_at: '2026-12-07T05:02:00.000Z' },
    { classification: 'no_redirect', checked_at: '2026-12-07T05:01:00.000Z' }
  ), false);
});

test('a real current redirect is never downgraded to a historical warning', () => {
  assert.equal(isFreshNoRedirectVerification(
    { inspected_at: '2026-12-07T05:00:00.000Z' },
    { classification: 'redirect_to_homepage', checked_at: '2026-12-07T05:01:00.000Z' }
  ), false);
});

test('HTTPS normalization is accepted as a non-problematic current verification', () => {
  assert.equal(isFreshNoRedirectVerification(
    { inspected_at: '2026-12-07T05:00:00.000Z' },
    { classification: 'https_normalization', checked_at: '2026-12-07T05:01:00.000Z' }
  ), true);
});
