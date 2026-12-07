import { isIP } from 'node:net';

function normalizedHost(host) {
  return String(host || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

function isUnsafeHost(host) {
  const value = String(host || '').toLowerCase();
  if (!value || value === 'localhost' || value.endsWith('.localhost') || value.endsWith('.local')) return true;
  if (isIP(value)) return true;
  return false;
}

function isHomepage(url) {
  return url.pathname === '/' || url.pathname === '';
}

function sameContentPath(a, b) {
  return a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '') &&
    a.search === b.search;
}

export async function inspectRedirectChain(input, expectedHost, fetchImpl = globalThis.fetch, options = {}) {
  const maxHops = Math.min(8, Math.max(1, Number(options.maxHops) || 8));
  const timeoutMs = Math.min(10000, Math.max(1000, Number(options.timeoutMs) || 7000));
  let current;
  try { current = new URL(String(input)); } catch {
    return { url: String(input || ''), status: 'invalid_url', chain: [], finalUrl: null, classification: 'invalid_url' };
  }
  const original = new URL(current.href);
  const host = normalizedHost(expectedHost);
  if (!['http:', 'https:'].includes(current.protocol) ||
      normalizedHost(current.hostname) !== host || isUnsafeHost(current.hostname)) {
    return { url: original.href, status: 'blocked', chain: [], finalUrl: null, classification: 'blocked_url' };
  }

  const chain = [];
  const visited = new Set();
  for (let hop = 0; hop <= maxHops; hop += 1) {
    if (visited.has(current.href)) {
      return { url: original.href, status: 'loop', chain, finalUrl: current.href, classification: 'redirect_loop' };
    }
    visited.add(current.href);
    let response;
    try {
      response = await fetchImpl(current.href, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'user-agent': 'BloggerSEO-RedirectDiagnostics/1.0' }
      });
      if (response.status === 405 || response.status === 501 || response.status === 204) {
        // HEAD 204 does not prove that the page's GET response is empty or healthy.
        // Verify with a minimal GET so the diagnostic reflects what crawlers/users fetch.
        response = await fetchImpl(current.href, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { range: 'bytes=0-0', 'user-agent': 'BloggerSEO-RedirectDiagnostics/1.0' }
        });
      }
    } catch (error) {
      return { url: original.href, status: 'network_error', chain, finalUrl: current.href,
        classification: 'network_error', error: String(error?.name || 'fetch_failed').slice(0, 80) };
    }

    const entry = { url: current.href, statusCode: response.status };
    chain.push(entry);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return { url: original.href, status: response.status, chain, finalUrl: current.href, classification: 'redirect_without_location' };
      }
      let next;
      try { next = new URL(location, current); } catch {
        return { url: original.href, status: response.status, chain, finalUrl: current.href, classification: 'invalid_location' };
      }
      entry.location = next.href;
      if (!['http:', 'https:'].includes(next.protocol) ||
          normalizedHost(next.hostname) !== host || isUnsafeHost(next.hostname)) {
        return { url: original.href, status: response.status, chain, finalUrl: next.href, classification: 'external_redirect_blocked' };
      }
      if (visited.has(next.href)) {
        return { url: original.href, status: 'loop', chain, finalUrl: next.href, classification: 'redirect_loop' };
      }
      if (hop === maxHops) {
        return { url: original.href, status: response.status, chain, finalUrl: next.href, classification: 'too_many_redirects' };
      }
      current = next;
      continue;
    }

    let classification = 'no_redirect';
    if (current.protocol === 'https:' && original.protocol === 'http:' &&
        sameContentPath(new URL(current.href), original)) classification = 'https_normalization';
    else if (chain.length > 1 && isHomepage(current)) classification = 'redirect_to_homepage';
    else if (chain.length > 1) classification = 'redirect_chain';
    else if (response.status >= 400) classification = 'http_error';

    return { url: original.href, status: response.status, chain, finalUrl: current.href, classification };
  }
  return { url: original.href, status: 'too_many_redirects', chain, finalUrl: current.href, classification: 'too_many_redirects' };
}

export { normalizedHost };

/**
 * A live HTTP check can supersede an older Google redirect snapshot only when
 * the HTTP check happened after the application's latest URL Inspection.
 */
export function isFreshNoRedirectVerification(inspection = {}, diagnostic = {}) {
  const classification = String(diagnostic.classification || '').toLowerCase();
  if (!['no_redirect', 'https_normalization'].includes(classification)) return false;
  const checkedAt = Date.parse(diagnostic.checkedAt || diagnostic.checked_at || '');
  const inspectedAt = Date.parse(inspection.inspectedAt || inspection.inspected_at || '');
  return Number.isFinite(checkedAt) &&
    (!Number.isFinite(inspectedAt) || checkedAt >= inspectedAt);
}
