import { isIP } from 'node:net';

const CONTROL = /[\u0000-\u001f\u007f]/g;
const PROVIDERS = new Set(['openai_chatgpt','anthropic_claude','other_ai','multi_provider','unknown']);
const SOURCE_TYPES = new Set(['public_case','voluntary_submission','official_document']);
const RESULTS = new Set(['approved','rejected','under_review','unknown']);
const EVIDENCE = new Set(['official_verified','public_documented','voluntary_unverified','model_hypothesis']);

function cleanText(value, max, code, min = 0) {
  if (typeof value !== 'string') throw new Error(code);
  const text = value.replace(CONTROL, '').trim();
  if (text.length < min || text.length > max) throw new Error(code);
  return text;
}

function cleanList(value, field) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 12) throw new Error('invalid_' + field);
  return value.map(item => cleanText(item, 180, 'invalid_' + field, 1));
}

export function normalizeExternalResearchQuestion(input = {}) {
  const question = cleanText(input.question, 1200, 'invalid_research_question', 10);
  const niche = input.niche == null ? null : cleanText(input.niche, 120, 'invalid_niche', 1);
  const providerFocus = input.provider_focus || 'any';
  if (!['any','openai_chatgpt','anthropic_claude','other_ai','multi_provider'].includes(providerFocus)) {
    throw new Error('invalid_provider_focus');
  }
  return { question, niche, providerFocus };
}

export function normalizeExternalMonetizationCase(input = {}) {
  const sourceTitle = cleanText(input.source_title, 300, 'invalid_source_title', 3);
  const evidenceSummary = cleanText(input.evidence_summary, 3000, 'invalid_evidence_summary', 20);
  const sourceType = input.source_type || 'public_case';
  let sourceUrl = null;
  if (input.source_url) {
    if (typeof input.source_url !== 'string' || input.source_url.length > 1000) {
      throw new Error('invalid_source_url');
    }
    let source;
    try { source = new URL(input.source_url); } catch { throw new Error('invalid_source_url'); }
    const hostname = source.hostname.toLowerCase().replace(/\.$/, '');
    const localHostname = hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.lan') ||
      hostname === 'home.arpa';
    // Source URLs are stored as provenance only; this module never fetches them.
    // Reject IP literals, including URL-canonicalized integer/hex/octal IPv4 forms.
    if (source.protocol !== 'https:' || source.username || source.password ||
        source.port && source.port !== '443' ||
        localHostname || hostname.startsWith('[') || isIP(hostname) !== 0) {
      throw new Error('invalid_source_url');
    }
    source.search = '';
    source.hash = '';
    sourceUrl = source.toString();
  } else if (sourceType !== 'voluntary_submission') {
    throw new Error('invalid_source_url');
  }
  const provider = input.ai_provider || 'unknown';
  const reportedResult = input.reported_result || 'unknown';
  const evidenceLevel = input.evidence_level || 'voluntary_unverified';
  if (!SOURCE_TYPES.has(sourceType)) throw new Error('invalid_source_type');
  if (!PROVIDERS.has(provider)) throw new Error('invalid_ai_provider');
  if (!RESULTS.has(reportedResult)) throw new Error('invalid_reported_result');
  if (!EVIDENCE.has(evidenceLevel)) throw new Error('invalid_evidence_level');
  if (input.article_count != null && input.article_count_basis == null) throw new Error('article_count_basis_required');
  const count = (value, code) => {
    if (value == null || value === '') return null;
    if (!Number.isSafeInteger(value) || value < 0 || value > 100000) throw new Error(code);
    return value;
  };
  let eventDate = null;
  if (input.event_date != null && input.event_date !== '') {
    if (typeof input.event_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.event_date) ||
        Number.isNaN(Date.parse(input.event_date + 'T00:00:00Z')) ||
        new Date(input.event_date + 'T00:00:00Z').toISOString().slice(0,10) !== input.event_date) throw new Error('invalid_event_date');
    eventDate = input.event_date;
  }
  return {
    sourceUrl,
    sourceTitle,
    sourceType,
    aiProvider: provider,
    creationPlatform: input.creation_platform == null ? null : cleanText(input.creation_platform, 160, 'invalid_creation_platform', 1),
    niche: input.niche == null ? null : cleanText(input.niche, 120, 'invalid_niche', 1),
    siteType: input.site_type == null ? null : cleanText(input.site_type, 120, 'invalid_site_type', 1),
    reportedResult,
    articleCount: count(input.article_count, 'invalid_article_count'),
    pageCount: count(input.page_count, 'invalid_page_count'),
    articleCountBasis: input.article_count_basis == null ? null : cleanText(input.article_count_basis, 500, 'invalid_article_count_basis', 1),
    contentFactors: cleanList(input.content_factors, 'content_factors'),
    rejectionReasons: cleanList(input.rejection_reasons, 'rejection_reasons'),
    changesBeforeResult: cleanList(input.changes_before_result, 'changes_before_result'),
    evidenceSummary,
    eventDate,
    evidenceLevel
  };
}
