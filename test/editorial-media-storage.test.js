import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getEditorialMediaStorageConfig,
  editorialMediaPublicUrl,
  signEditorialMediaRequest,
  putEditorialMediaObject,
  getEditorialPrivateCaptureStorageConfig,
  putPrivateEditorialCaptureObject,
  getPrivateEditorialCaptureObject
} from '../src/editorial-media-storage.js';

const env = {
  EDITORIAL_MEDIA_R2_ACCOUNT_ID: 'a'.repeat(32),
  EDITORIAL_MEDIA_R2_BUCKET: 'blogger-editorial-media',
  EDITORIAL_MEDIA_R2_ACCESS_KEY_ID: 'test-access-key',
  EDITORIAL_MEDIA_R2_SECRET_ACCESS_KEY: 's'.repeat(40),
  EDITORIAL_MEDIA_PUBLIC_BASE_URL: 'https://media.example.com/assets/'
};

test('R2 storage remains disabled until every required setting is valid', () => {
  assert.equal(getEditorialMediaStorageConfig({}), null);
  assert.equal(getEditorialMediaStorageConfig({ ...env, EDITORIAL_MEDIA_PUBLIC_BASE_URL: 'http://media.example.com' }), null);
  assert.equal(getEditorialMediaStorageConfig({ ...env, EDITORIAL_MEDIA_PUBLIC_BASE_URL: 'https://bucket.r2.dev' }), null);
  assert.equal(getEditorialMediaStorageConfig({ ...env, EDITORIAL_MEDIA_R2_ACCOUNT_ID: 'bad' }), null);
  assert.equal(getEditorialMediaStorageConfig({ ...env, EDITORIAL_MEDIA_R2_BUCKET: 'bad_bucket' }), null);
  assert.ok(getEditorialMediaStorageConfig(env));
});

test('public media URL uses a validated immutable object key and custom HTTPS domain', () => {
  const config = getEditorialMediaStorageConfig(env);
  assert.equal(
    editorialMediaPublicUrl(config, 'users/12/blogs/7/abc123.webp'),
    'https://media.example.com/assets/users/12/blogs/7/abc123.webp'
  );
  for (const key of ['', '../secret', '/absolute', 'users//file', 'users\\file']) {
    assert.throws(() => editorialMediaPublicUrl(config, key), /invalid_editorial_media_key/);
  }
});

test('SigV4 request signing includes host, content type, payload hash and immutable cache policy', () => {
  const config = getEditorialMediaStorageConfig(env);
  const signed = signEditorialMediaRequest({
    config,
    method: 'PUT',
    objectKey: 'users/12/blogs/7/abc123.webp',
    contentType: 'image/webp',
    body: Buffer.from('image-bytes'),
    now: new Date('2026-12-10T12:34:56.000Z')
  });
  assert.equal(signed.url, 'https://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r2.cloudflarestorage.com/blogger-editorial-media/users/12/blogs/7/abc123.webp');
  assert.match(signed.headers.authorization, /^AWS4-HMAC-SHA256 Credential=test-access-key\/20261210\/auto\/s3\/aws4_request,/);
  assert.match(signed.headers.authorization, /SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date/);
  assert.match(signed.headers.authorization, /Signature=[a-f0-9]{64}$/);
  assert.match(signed.headers.authorization, /Signature=0d21a6f56e95665173d7d47e6d874586d4592438bc5668873ee9df56da2100d4$/);
  assert.equal(signed.headers['x-amz-date'], '20261210T123456Z');
  assert.equal(signed.headers['content-type'], 'image/webp');
  assert.equal(signed.headers['cache-control'], 'public, max-age=31536000, immutable');
});

test('upload adapter sends the object only through the injected server-side fetch and returns stable URL', async () => {
  const config = getEditorialMediaStorageConfig(env);
  let request;
  const result = await putEditorialMediaObject({
    config,
    objectKey: 'users/12/blogs/7/abc123.png',
    contentType: 'image/png',
    body: Buffer.from('png-bytes'),
    now: new Date('2026-12-10T12:34:56.000Z'),
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(null, { status: 200, headers: { etag: '"stored"' } });
    }
  });
  assert.equal(request.options.method, 'PUT');
  assert.equal(request.options.body.toString(), 'png-bytes');
  assert.match(request.options.headers.authorization, /^AWS4-HMAC-SHA256/);
  assert.equal(result.publicUrl, 'https://media.example.com/assets/users/12/blogs/7/abc123.png');
  assert.equal(result.etag, '"stored"');
});

test('upload adapter fails closed when storage is missing or R2 rejects the write', async () => {
  await assert.rejects(
    putEditorialMediaObject({ config: null, objectKey: 'users/1/file.png', contentType: 'image/png', body: Buffer.from('x') }),
    /editorial_media_storage_unavailable/
  );
  await assert.rejects(
    putEditorialMediaObject({
      config: getEditorialMediaStorageConfig(env),
      objectKey: 'users/1/file.png',
      contentType: 'image/png',
      body: Buffer.from('x'),
      fetchImpl: async () => new Response(null, { status: 403 })
    }),
    /editorial_media_storage_upload_failed/
  );
});

test('private capture storage does not require a public media domain', () => {
  const config = getEditorialPrivateCaptureStorageConfig({
    GUIDED_CAPTURE_R2_ACCOUNT_ID: 'a'.repeat(32),
    GUIDED_CAPTURE_R2_BUCKET: 'private-captures',
    GUIDED_CAPTURE_R2_ACCESS_KEY_ID: 'private-access',
    GUIDED_CAPTURE_R2_SECRET_ACCESS_KEY: 's'.repeat(40),
    GUIDED_CAPTURE_R2_PRIVATE_BUCKET_CONFIRMED: 'true'
  });
  assert.ok(config);
  assert.equal(config.publicBaseUrl, null);
  assert.equal(getEditorialPrivateCaptureStorageConfig({}), null);
});

test('private capture upload signs no-store policy and never returns a public URL', async () => {
  const config = getEditorialPrivateCaptureStorageConfig({
    GUIDED_CAPTURE_R2_ACCOUNT_ID: 'a'.repeat(32),
    GUIDED_CAPTURE_R2_BUCKET: 'private-captures',
    GUIDED_CAPTURE_R2_ACCESS_KEY_ID: 'private-access',
    GUIDED_CAPTURE_R2_SECRET_ACCESS_KEY: 's'.repeat(40),
    GUIDED_CAPTURE_R2_PRIVATE_BUCKET_CONFIRMED: 'true'
  });
  let request;
  const result = await putPrivateEditorialCaptureObject({
    config,
    objectKey: 'users/12/blogs/7/layout-captures/abc.webp',
    contentType: 'image/webp',
    body: Buffer.from('private-image'),
    now: new Date('2026-12-16T12:00:00.000Z'),
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(null, { status: 200, headers: { etag: '"private"' } });
    }
  });
  assert.equal(request.options.method, 'PUT');
  assert.equal(request.options.headers['cache-control'], 'private, no-store');
  assert.equal(result.objectKey, 'users/12/blogs/7/layout-captures/abc.webp');
  assert.equal(Object.hasOwn(result, 'publicUrl'), false);
});

test('private capture download uses authenticated signed GET and returns bytes', async () => {
  const config = getEditorialPrivateCaptureStorageConfig({
    GUIDED_CAPTURE_R2_ACCOUNT_ID: 'a'.repeat(32),
    GUIDED_CAPTURE_R2_BUCKET: 'private-captures',
    GUIDED_CAPTURE_R2_ACCESS_KEY_ID: 'private-access',
    GUIDED_CAPTURE_R2_SECRET_ACCESS_KEY: 's'.repeat(40),
    GUIDED_CAPTURE_R2_PRIVATE_BUCKET_CONFIRMED: 'true'
  });
  let request;
  const object = await getPrivateEditorialCaptureObject({
    config,
    objectKey: 'users/12/blogs/7/layout-captures/abc.webp',
    now: new Date('2026-12-16T12:00:00.000Z'),
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(Buffer.from('private-image'), { status: 200, headers: { 'content-type': 'image/webp' } });
    }
  });
  assert.equal(request.options.method, 'GET');
  assert.equal(request.options.headers['cache-control'], 'private, no-store');
  assert.equal(object.body.toString(), 'private-image');
  assert.equal(object.contentType, 'image/webp');
});

test('private capture object adapter enforces the five-megabyte limit on writes and reads', async () => {
  const config = getEditorialPrivateCaptureStorageConfig({
    GUIDED_CAPTURE_R2_ACCOUNT_ID: 'a'.repeat(32),
    GUIDED_CAPTURE_R2_BUCKET: 'private-captures',
    GUIDED_CAPTURE_R2_ACCESS_KEY_ID: 'private-access',
    GUIDED_CAPTURE_R2_SECRET_ACCESS_KEY: 's'.repeat(40),
    GUIDED_CAPTURE_R2_PRIVATE_BUCKET_CONFIRMED: 'true'
  });
  await assert.rejects(
    putPrivateEditorialCaptureObject({
      config,
      objectKey: 'users/12/blogs/7/layout-captures/large.webp',
      contentType: 'image/webp',
      body: Buffer.alloc(5 * 1024 * 1024 + 1),
      fetchImpl: async () => { throw new Error('must_not_fetch'); }
    }),
    /editorial_capture_body_too_large/
  );
  await assert.rejects(
    getPrivateEditorialCaptureObject({
      config,
      objectKey: 'users/12/blogs/7/layout-captures/large.webp',
      fetchImpl: async () => new Response(Buffer.alloc(5 * 1024 * 1024 + 1), { status: 200 })
    }),
    /editorial_capture_object_too_large/
  );
});
