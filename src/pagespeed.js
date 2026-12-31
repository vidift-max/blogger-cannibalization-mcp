export function normalizePageSpeedUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

function score(value) {
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

function fieldMetrics(experience) {
  if (!experience?.metrics || typeof experience.metrics !== 'object') return null;
  const metrics = {};
  for (const [id, item] of Object.entries(experience.metrics)) {
    if (!item || typeof item !== 'object') continue;
    metrics[id] = {
      percentile: Number.isFinite(item.percentile) ? item.percentile : null,
      unit: /_MS$/.test(id) ? 'ms' : /_BYTES$/.test(id) ? 'bytes' : 'score',
      category: String(item.category || ''),
      distributions: Array.isArray(item.distributions) ? item.distributions.map(part => ({
        min: Number.isFinite(part.min) ? part.min : null,
        max: Number.isFinite(part.max) ? part.max : null,
        proportion: Number.isFinite(part.proportion) ? part.proportion : null
      })) : []
    };
  }
  return { overallCategory: String(experience.overall_category || ''), metrics };
}

function auditEvidence(details) {
  const items = Array.isArray(details?.items) ? details.items : [];
  return items.slice(0, 8).map(item => {
    const node = item?.node && typeof item.node === 'object' ? item.node : {};
    let url = null;
    try {
      const parsed = new URL(typeof item?.url === 'string' ? item.url : '');
      if (parsed.protocol === 'https:') url = parsed.toString().slice(0, 500);
    } catch {}
    return {
      url,
      selector: typeof node.selector === 'string' ? node.selector.slice(0, 300) : null,
      snippet: typeof node.snippet === 'string' ? node.snippet.replace(/\s+/g, ' ').slice(0, 300) : null,
      nodeType: typeof node.type === 'string' ? node.type.slice(0, 80) : null,
      wastedBytes: Number.isFinite(item?.wastedBytes) ? Math.round(item.wastedBytes) : null,
      wastedMs: Number.isFinite(item?.wastedMs) ? Math.round(item.wastedMs) : null,
      totalBytes: Number.isFinite(item?.totalBytes) ? Math.round(item.totalBytes) : null
    };
  }).filter(item => item.url || item.selector || item.snippet || item.wastedBytes !== null || item.wastedMs !== null);
}

function auditValue(audit) {
  if (!audit || audit.score === null || audit.score === 1 || audit.score === '1') return null;
  const details = audit.displayValue || audit.description || '';
  return {
    id: String(audit.id || ''),
    title: String(audit.title || audit.id || 'Auditoria Lighthouse'),
    score: score(typeof audit.score === 'number' ? audit.score : null),
    displayValue: String(details).slice(0, 240),
    savingsMs: Number.isFinite(audit.details?.overallSavingsMs) ? Math.round(audit.details.overallSavingsMs) : null,
    savingsBytes: Number.isFinite(audit.details?.overallSavingsBytes) ? Math.round(audit.details.overallSavingsBytes) : null,
    evidence: auditEvidence(audit.details)
  };
}

export function normalizePageSpeedReport(payload, strategy = 'mobile', { requestedUrl = null } = {}) {
  const lighthouse = payload?.lighthouseResult;
  if (!lighthouse || !lighthouse.categories || !lighthouse.audits) {
    throw new Error('pagespeed_report_incomplete');
  }
  const categories = {};
  for (const [key, item] of Object.entries(lighthouse.categories)) {
    categories[key] = score(item?.score);
  }
  const metricIds = ['largest-contentful-paint', 'interaction-to-next-paint', 'cumulative-layout-shift',
    'first-contentful-paint', 'speed-index', 'total-blocking-time'];
  const metrics = {};
  for (const id of metricIds) {
    const item = lighthouse.audits[id];
    if (item) metrics[id] = {
      title: String(item.title || id),
      displayValue: String(item.displayValue || ''),
      numericValue: Number.isFinite(item.numericValue) ? Math.round(item.numericValue) : null,
      score: score(typeof item.score === 'number' ? item.score : null)
    };
  }
  const entries = Object.entries(lighthouse.audits);
  const opportunities = entries
    .filter(([, item]) => item?.details?.type === 'opportunity' && item.score !== null && item.score < 1)
    .map(([id, item]) => auditValue({ ...item, id: item.id || id })).filter(Boolean)
    .sort((a, b) => (b.savingsMs || 0) - (a.savingsMs || 0))
    .slice(0, 20);
  const diagnostics = entries
    .filter(([, item]) => item && item.score !== null && item.score < 0.9 && item.details?.type !== 'opportunity')
    .map(([id, item]) => auditValue({ ...item, id: item.id || id })).filter(Boolean).slice(0, 30);
  const imageAuditIds = new Set([
    'uses-optimized-images','modern-image-formats','uses-responsive-images',
    'efficient-animated-content','unsized-images','image-delivery-insight',
    'lcp-discovery-insight','preload-lcp-image','largest-contentful-paint-element'
  ]);
  const imageDiagnostics = entries
    .filter(([id, item]) => imageAuditIds.has(id) && item && item.score !== null)
    .map(([id, item]) => ({
      id,
      title: String(item.title || id),
      score: score(item.score),
      displayValue: String(item.displayValue || item.description || '').slice(0, 240),
      evidence: auditEvidence(item.details)
    }));
  const networkRequests = lighthouse.audits['network-requests']?.details?.items || [];
  const imageResources = networkRequests
    .filter(item => item && (
      String(item.resourceType || '').toLowerCase() === 'image' ||
      String(item.mimeType || '').toLowerCase().startsWith('image/')
    ))
    .slice(0, 100)
    .map(item => {
      let url = null;
      try {
        const parsed = new URL(typeof item.url === 'string' ? item.url : '');
        if (parsed.protocol === 'https:') url = parsed.toString().slice(0, 500);
      } catch {}
      return {
        url,
        mimeType: String(item.mimeType || '').slice(0, 100),
        transferSize: Number.isFinite(item.transferSize) ? Math.round(item.transferSize) : null,
        resourceSize: Number.isFinite(item.resourceSize) ? Math.round(item.resourceSize) : null,
        duration: Number.isFinite(item.networkEndTime) && Number.isFinite(item.networkRequestTime)
          ? Math.max(0, Math.round((item.networkEndTime - item.networkRequestTime) * 1000)) : null,
        priority: String(item.priority || '').slice(0, 30)
      };
    }).filter(item => item.url);
  return {
    requestedAt: new Date().toISOString(),
    requestedUrl: normalizePageSpeedUrl(requestedUrl) || null,
    strategy,
    configuration: {
      apiVersion: 'v5',
      strategy,
      categories: ['performance', 'accessibility', 'best-practices', 'seo']
    },
    finalUrl: normalizePageSpeedUrl(lighthouse.finalDisplayedUrl || lighthouse.finalUrl) || null,
    fetchTime: lighthouse.fetchTime || null,
    lighthouseVersion: lighthouse.lighthouseVersion || null,
    categories,
    metrics,
    fieldData: fieldMetrics(payload.loadingExperience),
    originFieldData: fieldMetrics(payload.originLoadingExperience),
    opportunities,
    diagnostics,
    imageDiagnostics,
    imageResources,
    source: 'Google PageSpeed Insights API / Lighthouse',
    dataCaveat: 'Lighthouse é uma medição laboratorial. Dados de campo do CrUX só aparecem quando disponíveis para a URL ou origem.'
  };
}

export async function requestPageSpeedReport(url, strategy = 'mobile', { apiKey = '', fetchImpl = fetch } = {}) {
  const safeUrl = normalizePageSpeedUrl(url);
  if (!safeUrl) throw new Error('pagespeed_url_not_allowed');
  if (!['mobile', 'desktop'].includes(strategy)) throw new Error('pagespeed_strategy_invalid');
  const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  endpoint.searchParams.set('url', safeUrl);
  endpoint.searchParams.set('strategy', strategy);
  for (const category of ['performance', 'accessibility', 'best-practices', 'seo']) {
    endpoint.searchParams.append('category', category);
  }
  if (apiKey) endpoint.searchParams.set('key', apiKey);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetchImpl(endpoint, { signal: controller.signal, headers: { Accept: 'application/json' } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 429) throw new Error('pagespeed_quota_exceeded');
      if (response.status === 400 || response.status === 403) throw new Error('pagespeed_request_rejected');
      throw new Error('pagespeed_upstream_failed');
    }
    return normalizePageSpeedReport(payload, strategy, { requestedUrl: safeUrl });
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('pagespeed_timeout');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
