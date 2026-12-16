import { createHash, createHmac } from 'node:crypto';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const MAX_PRIVATE_CAPTURE_BYTES = 5 * 1024 * 1024;
const hmac = (key, value, encoding) => createHmac('sha256', key).update(value, 'utf8').digest(encoding);

function encodePathSegment(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, character =>
    '%' + character.charCodeAt(0).toString(16).toUpperCase()
  );
}

function safeObjectKey(value) {
  const key = String(value || '');
  if (!key || key.length > 900 || key.startsWith('/') || key.includes('\\') ||
      key.split('/').some(segment => !segment || segment === '.' || segment === '..' || segment.startsWith('.')) ||
      !/^[a-zA-Z0-9/_.-]+$/.test(key)) {
    throw new Error('invalid_editorial_media_key');
  }
  return key;
}

export function getEditorialMediaStorageConfig(env = process.env) {
  const accountId = String(env.EDITORIAL_MEDIA_R2_ACCOUNT_ID || '').trim();
  const bucket = String(env.EDITORIAL_MEDIA_R2_BUCKET || '').trim();
  const accessKeyId = String(env.EDITORIAL_MEDIA_R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env.EDITORIAL_MEDIA_R2_SECRET_ACCESS_KEY || '');
  const publicBaseUrl = String(env.EDITORIAL_MEDIA_PUBLIC_BASE_URL || '').trim();

  if (!accountId || !bucket || !accessKeyId || !secretAccessKey || !publicBaseUrl) return null;
  if (!/^[a-f0-9]{32}$/i.test(accountId)) return null;
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) return null;
  if (accessKeyId.length > 128 || secretAccessKey.length < 32 || secretAccessKey.length > 256) return null;

  let publicUrl;
  try {
    publicUrl = new URL(publicBaseUrl);
    if (publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password ||
        publicUrl.search || publicUrl.hash || publicUrl.hostname.endsWith('.r2.dev') ||
        publicUrl.hostname.endsWith('.r2.cloudflarestorage.com')) return null;
  } catch { return null; }

  return {
    accountId,
    bucket,
    accessKeyId,
    secretAccessKey,
    publicBaseUrl: publicUrl.href.endsWith('/') ? publicUrl.href : publicUrl.href + '/'
  };
}

export function getEditorialPrivateCaptureStorageConfig(env = process.env) {
  const accountId = String(env.GUIDED_CAPTURE_R2_ACCOUNT_ID || '').trim();
  const bucket = String(env.GUIDED_CAPTURE_R2_BUCKET || '').trim();
  const accessKeyId = String(env.GUIDED_CAPTURE_R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env.GUIDED_CAPTURE_R2_SECRET_ACCESS_KEY || '');
  const privateBucketConfirmed = String(env.GUIDED_CAPTURE_R2_PRIVATE_BUCKET_CONFIRMED || '').trim() === 'true';
  if (!accountId || !bucket || !accessKeyId || !secretAccessKey || !privateBucketConfirmed) return null;
  if (!/^[a-f0-9]{32}$/i.test(accountId)) return null;
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) return null;
  if (accessKeyId.length > 128 || secretAccessKey.length < 32 || secretAccessKey.length > 256) return null;
  return { accountId, bucket, accessKeyId, secretAccessKey, publicBaseUrl: null };
}

export function editorialMediaPublicUrl(config, objectKey) {
  const key = safeObjectKey(objectKey);
  const base = new URL(config.publicBaseUrl);
  const prefix = base.pathname.endsWith('/') ? base.pathname : base.pathname + '/';
  base.pathname = prefix + key.split('/').map(encodePathSegment).join('/');
  return base.href;
}

export function signEditorialMediaRequest({ config, method, objectKey, contentType = 'application/octet-stream', body = Buffer.alloc(0), cacheControl = 'public, max-age=31536000, immutable', now = new Date() }) {
  const key = safeObjectKey(objectKey);
  const dateStamp = now.toISOString().replace(/[:-]|\.\d{3}/g, '').slice(0, 8);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const host = config.accountId + '.r2.cloudflarestorage.com';
  const canonicalUri = '/' + encodePathSegment(config.bucket) + '/' + key.split('/').map(encodePathSegment).join('/');
  const payloadHash = sha256(body);
  const headers = {
    'cache-control': cacheControl,
    'content-type': String(contentType).trim().toLowerCase(),
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate
  };
  const signedHeaders = Object.keys(headers).sort().join(';');
  const canonicalHeaders = Object.keys(headers).sort()
    .map(name => name + ':' + String(headers[name]).trim().replace(/\s+/g, ' ') + '\n').join('');
  const canonicalRequest = [
    String(method).toUpperCase(),
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');
  const scope = dateStamp + '/auto/s3/aws4_request';
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256(canonicalRequest)
  ].join('\n');
  const dateKey = hmac('AWS4' + config.secretAccessKey, dateStamp);
  const regionKey = hmac(dateKey, 'auto');
  const serviceKey = hmac(regionKey, 's3');
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = hmac(signingKey, stringToSign, 'hex');
  const authorization = 'AWS4-HMAC-SHA256 Credential=' + config.accessKeyId + '/' + scope +
    ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;

  return {
    url: 'https://' + host + canonicalUri,
    headers: {
      'cache-control': headers['cache-control'],
      'content-type': headers['content-type'],
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      authorization
    }
  };
}

export async function putEditorialMediaObject({ config, objectKey, contentType, body, fetchImpl = fetch, now = new Date() }) {
  if (!config) throw new Error('editorial_media_storage_unavailable');
  if (!Buffer.isBuffer(body) || !body.length) throw new Error('editorial_media_body_required');
  const signed = signEditorialMediaRequest({ config, method: 'PUT', objectKey, contentType, body, now });
  let response;
  try {
    response = await fetchImpl(signed.url, {
      method: 'PUT',
      headers: signed.headers,
      body
    });
  } catch {
    throw new Error('editorial_media_storage_request_failed');
  }
  if (!response.ok) throw new Error('editorial_media_storage_upload_failed');
  return {
    objectKey: safeObjectKey(objectKey),
    publicUrl: editorialMediaPublicUrl(config, objectKey),
    etag: response.headers?.get?.('etag') || null,
    contentType
  };
}


export async function putPrivateEditorialCaptureObject({ config, objectKey, contentType, body, fetchImpl = fetch, now = new Date() }) {
  if (!config) throw new Error('editorial_capture_storage_unavailable');
  if (!Buffer.isBuffer(body) || !body.length) throw new Error('editorial_capture_body_required');
  if (body.length > MAX_PRIVATE_CAPTURE_BYTES) throw new Error('editorial_capture_body_too_large');
  const signed = signEditorialMediaRequest({
    config, method: 'PUT', objectKey, contentType, body,
    cacheControl: 'private, no-store', now
  });
  let response;
  try {
    response = await fetchImpl(signed.url, { method: 'PUT', headers: signed.headers, body });
  } catch {
    throw new Error('editorial_capture_storage_request_failed');
  }
  if (!response.ok) throw new Error('editorial_capture_storage_upload_failed');
  return { objectKey: safeObjectKey(objectKey), etag: response.headers?.get?.('etag') || null };
}

export async function getPrivateEditorialCaptureObject({ config, objectKey, fetchImpl = fetch, now = new Date() }) {
  if (!config) throw new Error('editorial_capture_storage_unavailable');
  const signed = signEditorialMediaRequest({
    config, method: 'GET', objectKey, contentType: 'application/octet-stream',
    body: Buffer.alloc(0), cacheControl: 'private, no-store', now
  });
  let response;
  try {
    response = await fetchImpl(signed.url, { method: 'GET', headers: signed.headers });
  } catch {
    throw new Error('editorial_capture_storage_request_failed');
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('editorial_capture_storage_read_failed');
  const declaredLength = Number(response.headers?.get?.('content-length') || 0);
  if (declaredLength > MAX_PRIVATE_CAPTURE_BYTES) throw new Error('editorial_capture_object_too_large');
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_PRIVATE_CAPTURE_BYTES) throw new Error('editorial_capture_object_too_large');
  return {
    body,
    contentType: response.headers?.get?.('content-type') || 'application/octet-stream'
  };
}

export async function deleteEditorialMediaObject({ config, objectKey, fetchImpl = fetch, now = new Date() }) {
  if (!config) throw new Error('editorial_media_storage_unavailable');
  const signed = signEditorialMediaRequest({
    config, method: 'DELETE', objectKey, contentType: 'application/octet-stream',
    body: Buffer.alloc(0), now
  });
  let response;
  try {
    response = await fetchImpl(signed.url, {
      method: 'DELETE',
      headers: signed.headers
    });
  } catch {
    throw new Error('editorial_media_storage_delete_failed');
  }
  if (!response.ok && response.status !== 404) {
    throw new Error('editorial_media_storage_delete_failed');
  }
  return true;
}
