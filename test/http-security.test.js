import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAuthorized, readJsonBody } from '../src/http-security.js';

test('production rejects missing token and accepts exact bearer token', () => {
  const req = { headers: { authorization: 'Bearer ' + 'x'.repeat(40) } };
  assert.equal(isAuthorized({ headers: {} }, null, true), false);
  assert.equal(isAuthorized(req, 'x'.repeat(40), true), true);
  assert.equal(isAuthorized({ headers: { authorization: 'Bearer wrong' } }, 'x'.repeat(40), true), false);
});

test('development may run without token', () => {
  assert.equal(isAuthorized({ headers: {} }, null, false), true);
});

test('readJsonBody parses valid JSON POST body', async () => {
  const req = {
    method: 'POST',
    async *[Symbol.asyncIterator]() { yield Buffer.from('{"jsonrpc":"2.0"}'); },
  };
  assert.deepEqual(await readJsonBody(req), { jsonrpc: '2.0' });
});

test('readJsonBody rejects invalid JSON and oversized bodies', async () => {
  const invalid = {
    method: 'POST',
    async *[Symbol.asyncIterator]() { yield Buffer.from('{bad'); },
  };
  await assert.rejects(readJsonBody(invalid), (err) => err.statusCode === 400);

  const oversized = {
    method: 'POST',
    async *[Symbol.asyncIterator]() { yield Buffer.alloc(9); },
  };
  await assert.rejects(readJsonBody(oversized, 8), (err) => err.statusCode === 413);
});

test('readJsonBody ignores bodies on non-POST requests', async () => {
  const req = { method: 'GET', async *[Symbol.asyncIterator]() { throw new Error('must not read'); } };
  assert.equal(await readJsonBody(req), undefined);
});
