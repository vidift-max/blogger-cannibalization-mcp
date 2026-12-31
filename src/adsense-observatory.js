export const ADSENSE_READONLY_SCOPE = 'https://www.googleapis.com/auth/adsense.readonly';
export const MINIMUM_ANONYMIZED_COHORT_SIZE = 5;

const SITE_STATES = new Set([
  'REQUIRES_REVIEW',
  'GETTING_READY',
  'READY',
  'NEEDS_ATTENTION'
]);

function safeCount(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function safeText(value, max = 300) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

function positiveMetric(value) {
  const number = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function normalizeAdsenseSite(site = {}) {
  const rawState = safeText(site.state, 40).toUpperCase();
  return {
    resource_name: /^accounts\/[a-z0-9_-]+\/sites\/[a-z0-9.-]+$/i.test(String(site.name || ''))
      ? String(site.name) : null,
    domain: safeText(site.domain, 253).toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '') || null,
    state: SITE_STATES.has(rawState) ? rawState : 'UNKNOWN',
    ads_txt_state: safeText(site.adsTxtState, 40).toUpperCase() || null,
    auto_ads_enabled: typeof site.autoAdsEnabled === 'boolean' ? site.autoAdsEnabled : null
  };
}


export function detectAdCodeSignals({documents = [], themeXml = ''} = {}) {
  const html = [
    ...documents.filter(item => item && typeof item.content_html === 'string').map(item => item.content_html),
    typeof themeXml === 'string' ? themeXml : ''
  ].join('\n');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const externalAdScripts = scripts.filter(([,attributes]) =>
    /(?:pagead2\.googlesyndication\.com|googlesyndication\.com\/pagead).*adsbygoogle\.js|adsbygoogle\.js/i.test(attributes)
  ).length;
  const inlineAdScripts = scripts.filter(([,attributes,body]) =>
    !/\bsrc\s*=/i.test(attributes) &&
    /adsbygoogle/i.test(body) &&
    /ca-pub-\d{8,}/i.test(body)
  ).length;
  const adSlots = (html.match(/<ins\b[^>]*class\s*=\s*["'][^"']*adsbygoogle[^"']*["']/gi) || []).length;
  return {
    detected: externalAdScripts > 0 || inlineAdScripts > 0 || adSlots > 0,
    external_ad_script_count: externalAdScripts,
    inline_ad_script_count: inlineAdScripts,
    ad_slot_count: adSlots,
    publisher_ids_omitted: true,
    note: 'Static HTML signal only. It does not prove an ad was requested, rendered, or viewed.'
  };
}

export function classifyAdsenseApproval(siteState) {
  switch (String(siteState || '').toUpperCase()) {
    case 'READY': return 'approved';
    case 'REQUIRES_REVIEW':
    case 'GETTING_READY': return 'under_review';
    case 'NEEDS_ATTENTION': return 'restricted';
    default: return 'unknown';
  }
}

export function classifyAdServingEvidence({ siteState, adCodeDetected = false, report = null } = {}) {
  const impressions = positiveMetric(report?.impressions);
  const adRequests = positiveMetric(report?.ad_requests);
  const matchedAdRequests = positiveMetric(report?.matched_ad_requests);
  if (impressions > 0) {
    return {
      state: 'observed_impressions',
      evidence: { impressions, ad_requests: adRequests, matched_ad_requests: matchedAdRequests },
      provesRenderedAds: true
    };
  }
  if (adRequests > 0 || matchedAdRequests > 0) {
    return {
      state: 'ad_requests_only',
      evidence: { impressions: 0, ad_requests: adRequests, matched_ad_requests: matchedAdRequests },
      provesRenderedAds: false
    };
  }
  if (adCodeDetected === true) {
    return {
      state: 'code_detected_only',
      evidence: { ad_code_detected: true, report_available: report?.available === true },
      provesRenderedAds: false
    };
  }
  if (String(siteState || '').toUpperCase() === 'READY' && report?.available === true) {
    return {
      state: 'ready_no_activity',
      evidence: { site_ready: true, report_available: true },
      provesRenderedAds: false
    };
  }
  return {
    state: 'unknown',
    evidence: { ad_code_detected: false, report_available: report?.available === true },
    provesRenderedAds: false
  };
}

export function buildPrivateMonetizationObservation({
  site = {},
  catalog = {},
  adCodeDetected = false,
  report = null,
  approvalDate = null,
  historicalArticleCount = null,
  historicalCountEvidence = null,
  niche = '',
  nicheConfidence = 'unknown'
} = {}) {
  const normalizedSite = normalizeAdsenseSite(site);
  const complete = catalog.complete === true;
  const serving = classifyAdServingEvidence({
    siteState: normalizedSite.state,
    adCodeDetected,
    report
  });
  const hasHistoricalProof = Number.isSafeInteger(historicalArticleCount) &&
    historicalArticleCount >= 0 &&
    Boolean(approvalDate) &&
    Boolean(safeText(historicalCountEvidence, 1000));
  return {
    approval_state: classifyAdsenseApproval(normalizedSite.state),
    ad_serving_state: serving.state,
    site_state: normalizedSite.state,
    ads_txt_state: normalizedSite.ads_txt_state,
    auto_ads_enabled: normalizedSite.auto_ads_enabled,
    current_article_count: complete ? safeCount(catalog.article_count) : null,
    current_page_count: complete ? safeCount(catalog.page_count) : null,
    catalog_complete: complete,
    approval_date: hasHistoricalProof ? safeText(approvalDate, 20) : null,
    historical_article_count: hasHistoricalProof ? historicalArticleCount : null,
    historical_count_evidence: hasHistoricalProof ? safeText(historicalCountEvidence, 1000) : null,
    niche: safeText(niche, 120).toLowerCase() || null,
    niche_confidence: ['high', 'medium', 'low', 'unknown'].includes(nicheConfidence)
      ? nicheConfidence : 'unknown',
    ad_serving_evidence: serving.evidence,
    proves_rendered_ads: serving.provesRenderedAds
  };
}

export function buildAnonymizedMonetizationCohort(observations = []) {
  if (!Array.isArray(observations)) throw new Error('observations_must_be_array');
  const eligible = observations.filter(item =>
    item &&
    item.status === 'approved_for_aggregation' &&
    item.share_anonymized === true &&
    item.consent_active === true &&
    item.reviewed === true &&
    safeText(item.niche, 120) &&
    safeText(item.blog_fingerprint, 160)
  );
  const byBlog = new Map();
  for (const item of eligible) {
    const niche = safeText(item.niche, 120).toLowerCase();
    if (!byBlog.has(niche)) byBlog.set(niche, new Map());
    const blogs = byBlog.get(niche);
    if (!blogs.has(item.blog_fingerprint)) blogs.set(item.blog_fingerprint, item);
  }
  const cohorts = [];
  for (const [niche, blogs] of byBlog) {
    if (blogs.size < MINIMUM_ANONYMIZED_COHORT_SIZE) continue;
    const rows = [...blogs.values()];
    const counts = rows
      .map(row => safeCount(row.historical_article_count))
      .filter(value => value !== null)
      .sort((a, b) => a - b);
    const median = counts.length
      ? (counts.length % 2
          ? counts[(counts.length - 1) / 2]
          : (counts[counts.length / 2 - 1] + counts[counts.length / 2]) / 2)
      : null;
    cohorts.push({
      niche,
      cohort_size: rows.length,
      approved_sites_observed: rows.filter(row => row.approval_state === 'approved').length,
      historical_article_count_sample_size: counts.length,
      median_historical_article_count: median,
      causal_claim: false,
      confidence: counts.length >= MINIMUM_ANONYMIZED_COHORT_SIZE ? 'medium' : 'low',
      note: 'Observational aggregate only. Article count is not a universal approval threshold.'
    });
  }
  return cohorts;
}
