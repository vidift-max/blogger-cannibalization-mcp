import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteEditorialMediaObject } from '../src/editorial-media-storage.js';

const config = {
  accountId: '0123456789abcdef0123456789abcdef',
  bucket: 'private-captures',
  accessKeyId: 'test-access-key',
  secretAccessKey: 'x'.repeat(40),
  publicBaseUrl: null
};

test('private capture object deletion treats storage 404 as idempotent success', async () => {
  let request;
  const result = await deleteEditorialMediaObject({
    config,
    objectKey: 'guided-captures/user/blog/run/image.webp',
    now: new Date('2026-12-17T12:00:00.000Z'),
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: false, status: 404 };
    }
  });

  assert.equal(result, true);
  assert.equal(request.options.method, 'DELETE');
  assert.match(request.url, /guided-captures\/user\/blog\/run\/image\.webp$/);
  assert.ok(request.options.headers.authorization.startsWith('AWS4-HMAC-SHA256 '));
});

test('private capture object deletion accepts successful storage response', async () => {
  const result = await deleteEditorialMediaObject({
    config,
    objectKey: 'guided-captures/user/blog/run/image.webp',
    fetchImpl: async () => ({ ok: true, status: 204 })
  });
  assert.equal(result, true);
});

test('private capture object deletion keeps non-404 storage failures retryable', async () => {
  await assert.rejects(
    deleteEditorialMediaObject({
      config,
      objectKey: 'guided-captures/user/blog/run/image.webp',
      fetchImpl: async () => ({ ok: false, status: 503 })
    }),
    /editorial_media_storage_delete_failed/
  );
});

test('private capture object deletion keeps network failures retryable', async () => {
  await assert.rejects(
    deleteEditorialMediaObject({
      config,
      objectKey: 'guided-captures/user/blog/run/image.webp',
      fetchImpl: async () => { throw new Error('network unavailable'); }
    }),
    /editorial_media_storage_delete_failed/
  );
});
