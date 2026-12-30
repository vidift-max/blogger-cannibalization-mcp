export const MIN_MONETIZATION_COHORT_SIZE = 5;

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function clean(value, max = 120) {
  return String(value ?? '').replace(/[\\u0000-\\u001f\\u007f]/g, '').trim().slice(0, max);
}

export function buildMonetizationCurationDraft(observations = []) {
  if (!Array.isArray(observations)) throw new Error('observations_must_be_array');
  const groups = new Map();
  for (const item of observations) {
    // Only records that have passed an independent review may contribute to a draft.
    if (!item ||
        item.status !== 'approved_for_aggregation' ||
        item.share_anonymized !== true ||
        item.consent_active !== true ||
        item.reviewed !== true) continue;
    const niche = clean(item.niche, 120).toLowerCase();
    const blogFingerprint = clean(item.blog_fingerprint, 160);
    const observationId = clean(item.observation_id, 80);
    if (!niche || !blogFingerprint || !observationId) continue;
    if (!groups.has(niche)) groups.set(niche, new Map());
    const group = groups.get(niche);
    if (!group.has(blogFingerprint)) group.set(blogFingerprint, item);
  }

  const drafts = [];
  for (const [niche, byBlog] of groups) {
    if (byBlog.size < MIN_MONETIZATION_COHORT_SIZE) continue;
    const rows = [...byBlog.values()];
    const verifiedHistoricalCounts = rows
      .filter(row => row.historical_count_verified === true)
      .map(row => validCount(row.historical_article_count))
      .filter(value => value !== null)
      .sort((a, b) => a - b);
    const medianHistoricalCount = verifiedHistoricalCounts.length
      ? (verifiedHistoricalCounts.length % 2
          ? verifiedHistoricalCounts[(verifiedHistoricalCounts.length - 1) / 2]
          : (verifiedHistoricalCounts[verifiedHistoricalCounts.length / 2 - 1] +
             verifiedHistoricalCounts[verifiedHistoricalCounts.length / 2]) / 2)
      : null;
    const approvalCounts = rows.reduce((counts, row) => {
      const state = ['approved','not_approved','under_review','restricted'].includes(row.approval_state)
        ? row.approval_state : 'unknown';
      counts[state] = (counts[state] || 0) + 1;
      return counts;
    }, {});
    const servingCounts = rows.reduce((counts, row) => {
      const state = ['observed_impressions','ad_requests_only','code_detected_only','ready_no_activity','not_detected'].includes(row.ad_serving_state)
        ? row.ad_serving_state : 'unknown';
      counts[state] = (counts[state] || 0) + 1;
      return counts;
    }, {});
    drafts.push({
      cohort: {
        niche,
        cohort_size: rows.length,
        approval_state_counts: approvalCounts,
        ad_serving_state_counts: servingCounts,
        historical_article_count_sample_size: verifiedHistoricalCounts.length,
        median_verified_historical_article_count: medianHistoricalCount,
        confidence: rows.length >= 20 && verifiedHistoricalCounts.length >= 5 ? 'high' : 'medium',
        causal_claim: false,
        status: 'draft',
        pattern_summary: medianHistoricalCount === null
          ? `Amostra observacional de ${rows.length} blogs de ${niche}; não há evidência histórica suficiente para estimar a quantidade de artigos na aprovação.`
          : `Amostra observacional de ${rows.length} blogs de ${niche}; entre ${verifiedHistoricalCounts.length} casos com contagem histórica verificada, a mediana foi ${medianHistoricalCount} artigos. Isso não estabelece um requisito nem prova causalidade.`
      },
      member_observation_ids: rows.map(row => clean(row.observation_id, 80))
    });
  }
  return drafts;
}
