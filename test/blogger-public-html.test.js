import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPublicBlogHtml, isPublicIPv4, validatePublicBlogUrl } from '../src/blogger-public-html.js';

test('public HTML snapshot accepts only HTTPS public hostnames without credentials or custom ports', () => {
  assert.equal(validatePublicBlogUrl('https://example.org/blog').hostname, 'example.org');
  for (const value of [
    'http://example.org','https://127.0.0.1','https://192.168.1.1',
    'https://user:pass@example.org','https://example.org:8443',
    'https://service.local','file:///etc/passwd'
  ]) assert.throws(() => validatePublicBlogUrl(value));
});

test('public IPv4 filter rejects private, loopback, link-local, shared and reserved ranges', () => {
  for (const address of ['10.0.0.1','100.64.0.1','127.0.0.1','169.254.1.1','172.16.0.1','192.168.1.1','198.18.0.1','203.0.113.2','224.0.0.1','240.0.0.1']) {
    assert.equal(isPublicIPv4(address), false, address);
  }
  assert.equal(isPublicIPv4('8.8.8.8'), true);
});

test('snapshot pins requests to a validated public IPv4 and hashes returned HTML', async () => {
  const calls = [];
  const result = await fetchPublicBlogHtml('https://blog.example.org/', {
    lookup: async host => {
      assert.equal(host, 'blog.example.org');
      return [{ address: '8.8.8.8', family: 4 }];
    },
    requestOnce: async (url, address) => {
      calls.push({ url: url.toString(), address });
      return { status: 200, contentType: 'text/html; charset=utf-8', html: '<html><body>ok</body></html>' };
    }
  });
  assert.equal(calls[0].address, '8.8.8.8');
  assert.equal(result.bytes, Buffer.byteLength(result.html));
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test('every redirect is revalidated and private redirect destinations are rejected', async () => {
  let requests = 0;
  await assert.rejects(fetchPublicBlogHtml('https://blog.example.org/', {
    lookup: async host => host === 'blog.example.org'
      ? [{ address: '8.8.8.8', family: 4 }]
      : [{ address: '127.0.0.1', family: 4 }],
    requestOnce: async () => {
      requests++;
      return { status: 302, location: 'https://internal.example.org/admin' };
    }
  }), /blog_host_not_public/);
  assert.equal(requests, 1);
});

test('redirect count is bounded and every redirect URL remains HTTPS', async () => {
  let requests = 0;
  await assert.rejects(fetchPublicBlogHtml('https://blog.example.org/', {
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    requestOnce: async url => {
      requests++;
      return { status: 302, location: '/next' };
    }
  }), /blog_redirect_limit/);
  assert.equal(requests, 5);
});

test('rejects DNS responses containing any private address and normalizes DNS errors', async () => {
  await assert.rejects(fetchPublicBlogHtml('https://blog.example.org/', {
    lookup: async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '10.1.2.3', family: 4 }
    ],
    requestOnce: async () => {
      throw new Error('must_not_connect');
    }
  }), /blog_host_not_public/);
  await assert.rejects(fetchPublicBlogHtml('https://blog.example.org/', {
    lookup: async () => { throw new Error('ENOTFOUND'); },
    requestOnce: async () => { throw new Error('must_not_connect'); }
  }), /blog_dns_resolution_failed/);
});

test('rejects non-HTML responses and oversized HTML snapshots', async () => {
  await assert.rejects(fetchPublicBlogHtml('https://blog.example.org/', {
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    requestOnce: async () => ({ status: 200, contentType: 'application/json', html: '{}' })
  }), /blog_response_not_html/);
  await assert.rejects(fetchPublicBlogHtml('https://blog.example.org/', {
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    requestOnce: async () => ({ status: 200, contentType: 'text/html', html: 'x'.repeat(1_500_001) })
  }), /blog_html_too_large_or_empty/);
});

test('rejects redirects to insecure HTTP destinations', async () => {
  await assert.rejects(fetchPublicBlogHtml('https://blog.example.org/', {
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    requestOnce: async () => ({ status: 301, location: 'http://blog.example.org/insecure' })
  }), /blog_url_not_allowed/);
});
