import { selectEditorialContext } from './editorial-context.js';
import { analyzePosts } from './analysis.js';

function buildEditorialBrief({ corpus, query, sourceTitle = '', limit = 8 }) {
  const searchText = [query, sourceTitle].filter(Boolean).join(' ');
  const context = selectEditorialContext(corpus, searchText, limit);
  const analysisContext = selectEditorialContext(corpus, searchText,
    Math.max(12, Math.min(Number(limit) || 8, 20)));

  const documentKey = item => String(item.document_type || 'article') + ':' + String(item.id);
  const relevantIds = new Set(analysisContext.map(documentKey));
  const displayedDocumentIds = new Set(context.map(documentKey));
  // Compare both articles and pages; prefix internal IDs because posts/pages
  // may have overlapping numeric primary keys in separate database tables.
  const relevantDocuments = corpus.filter(item => relevantIds.has(documentKey(item)));
  const analysisDocuments = relevantDocuments.map(item => ({
    ...item, source_id: item.id, id: documentKey(item)
  }));
  const analysisDocumentMap = new Map(analysisDocuments.map(item => [String(item.id), item]));
  const findings = analyzePosts(analysisDocuments)
    .filter(finding =>
      (finding.posts || []).some(post => relevantIds.has(String(post.id)))
    )
    .slice(0, 20)
    .map(finding => ({
      score: finding.score,
      risk: finding.risk,
      classification: finding.classification,
      recommendation: finding.recommendation,
      intent_difference: Boolean(finding.intent_difference),
      shared_terms: finding.shared_terms || [],
      shared_phrases: finding.shared_phrases || [],
      topics: finding.shared_topics || [],
      different_topics: finding.different_topics || [],
      posts: (finding.posts || []).map(post => {
        const document = analysisDocumentMap.get(String(post.id));
        return {
          id: String(document?.source_id ?? post.id),
          blog_id: document?.blog_id == null ? null : String(document.blog_id),
          blog_name: document?.blog_name || '',
          blog_url: document?.blog_url || '',
          document_type: document?.document_type || 'article',
          title: document?.title || post.title || '',
          url: document?.url || post.url || ''
        };
      })
    }));

  const highRiskDocuments = [...new Set(
    findings
      .filter(finding => finding.risk === 'HIGH')
      .flatMap(finding => (finding.posts || []).map(post => documentKey(post)))
      .filter(key => displayedDocumentIds.has(key))
      .map(key => String(analysisDocumentMap.get(key)?.source_id ?? key))
  )];

  const occupiedTopics = [
    ...new Set(
      findings
        .flatMap(finding => finding.topics || [])
        .filter(Boolean)
    )
  ];

  return {
    query,
    source_title: sourceTitle,
    relevant_documents: context,
    cannibalization_findings: findings,
    occupied_topics: occupiedTopics,
    high_risk_document_ids: highRiskDocuments
  };
}

export { buildEditorialBrief };
