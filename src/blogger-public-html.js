import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import crypto from 'node:crypto';

const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 6_000;
const MAX_REDIRECTS = 4;

function ipv4Number(address) {
  if (net.isIP(address) !== 4) return null;
  return address.split('.').reduce((value, octet) => ((value << 8) | Number(octet)) >>> 0, 0);
}

function inCidr(address, base, bits) {
  const value = ipv4Number(address);
  const network = ipv4Number(base);
  if (value === null || network === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (value & mask) === (network & mask);
}

export function isPublicIPv4(address) {
  if (ipv4Number(address) === null) return false;
  const blocked = [
    ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
    ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],
    ['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],
    ['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]
  ];
  return !blocked.some(([base,bits]) => inCidr(address,base,bits));
}

export function validatePublicBlogUrl(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { throw new Error('blog_url_invalid'); }
  if (url.protocol !== 'https:' || url.username || url.password ||
      (url.port && url.port !== '443') || !url.hostname ||
      net.isIP(url.hostname) !== 0 ||
      /\.(?:localhost|local|internal|test|invalid|example|onion)$/i.test(url.hostname)) {
    throw new Error('blog_url_not_allowed');
  }
  url.hash = '';
  return url;
}

async function resolvePublicIPv4(hostname, lookup) {
  let records;
  try { records = await lookup(hostname, { all: true, verbatim: true }); }
  catch { throw new Error('blog_dns_resolution_failed'); }
  const ipv4 = records.filter(record => record.family === 4);
  if (!ipv4.length || ipv4.some(record => !isPublicIPv4(record.address))) {
    throw new Error('blog_host_not_public');
  }
  return ipv4[0].address;
}

function requestPinnedHttps(url, address) {
  return new Promise((resolve, reject) => {
    const request = https.request({
      protocol: 'https:',
      hostname: url.hostname,
      port: 443,
      method: 'GET',
      path: url.pathname + url.search,
      servername: url.hostname,
      family: 4,
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
      agent: false,
      timeout: TIMEOUT_MS,
      maxHeaderSize: 16 * 1024,
      headers: {
        'user-agent': 'BloggerSEOIntelligence-PublicSnapshot/1.0',
        accept: 'text/html,application/xhtml+xml;q=0.9',
        'accept-encoding': 'identity'
      }
    }, response => {
      const status = Number(response.statusCode || 0);
      const location = response.headers.location || null;
      if ([301,302,303,307,308].includes(status) && location) {
        response.resume();
        return resolve({ status, location });
      }
      const contentType = String(response.headers['content-type'] || '').toLowerCase();
      if (status !== 200 || !/^text\/html(?:\s*;|$)/.test(contentType)) {
        response.resume();
        return reject(new Error(status === 200 ? 'blog_response_not_html' : 'blog_response_unavailable'));
      }
      const chunks = [];
      let bytes = 0;
      response.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) {
          response.destroy(new Error('blog_html_too_large'));
          request.destroy(new Error('blog_html_too_large'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve({
        status, contentType, html: Buffer.concat(chunks).toString('utf8'), bytes
      }));
      response.on('error', reject);
    });
    const absoluteTimeout = setTimeout(() => request.destroy(new Error('blog_fetch_timeout')), TIMEOUT_MS);
    request.on('close', () => clearTimeout(absoluteTimeout));
    request.on('timeout', () => request.destroy(new Error('blog_fetch_timeout')));
    request.on('error', reject);
    request.end();
  });
}

export async function fetchPublicBlogHtml(blogUrl, dependencies = {}) {
  const lookup = dependencies.lookup || dns.lookup;
  const requestOnce = dependencies.requestOnce || requestPinnedHttps;
  let current = validatePublicBlogUrl(blogUrl);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const address = await resolvePublicIPv4(current.hostname, lookup);
    const response = await requestOnce(current, address);
    if (response.location) {
      if (redirects === MAX_REDIRECTS) throw new Error('blog_redirect_limit');
      let redirected;
      try { redirected = new URL(response.location, current).toString(); }
      catch { throw new Error('blog_url_invalid'); }
      current = validatePublicBlogUrl(redirected);
      continue;
    }
    if (Number(response.status) !== 200) throw new Error('blog_response_unavailable');
    if (!/^text\\/html(?:\\s*;|$)/i.test(String(response.contentType || ''))) {
      throw new Error('blog_response_not_html');
    }
    const html = String(response.html || '');
    const bytes = Buffer.byteLength(html, 'utf8');
    if (!html || bytes > MAX_BYTES) throw new Error('blog_html_too_large_or_empty');
    return {
      html, finalUrl: current.toString(), status: response.status,
      contentType: response.contentType, bytes,
      sha256: crypto.createHash('sha256').update(html).digest('hex')
    };
  }
  throw new Error('blog_redirect_limit');
}
