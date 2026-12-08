import { selectEditorialContext } from './editorial-context.js';
import { analyzePosts } from './analysis.js';

function buildEditorialBrief({ corpus, query, sourceTitle = '', limit = 8 }) {
  const searchText = [query, sourceTitle].filter(Boolean).join(' ');
  const context = selectEditorialContext(corpus, searchText, limit);
  const analysisContext = selectEditorialContext(corpus, searchText,
    Math.max(12, Math.min(Number(limit) || 8, 20)));

  const relevantIds = new Set(
    analysisContext.filter(item => item.document_type === 'article').map(item => String(item.id))
  );
  const displayedArticleIds = new Set(
    context.filter(item => item.document_type === 'article').map(item => String(item.id))
  );
  const relevantArticles = corpus.filter(item =>
    (item.document_type || 'article') === 'article' && relevantIds.has(String(item.id))
  );
  const findings = analyzePosts(relevantArticles)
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
        const document = corpus.find(item => String(item.id) === String(post.id));
        return {
          id: String(post.id),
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
      .flatMap(finding => (finding.posts || []).map(post => String(post.id)))
      .filter(id => displayedArticleIds.has(id))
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
