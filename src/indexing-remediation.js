const PRIORITY_ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

const ISSUE_ACTIONS = {
  missing_title: { code: 'review_missing_title', priority: 'HIGH', mode: 'approval_required', reason: 'A alteração do título modifica conteúdo publicado e exige prévia e aprovação.' },
  empty_content: { code: 'verify_content_sync', priority: 'HIGH', mode: 'automatic_diagnostic', reason: 'Primeiro confirmar se o catálogo recebeu o conteúdo completo; não publicar conteúdo automaticamente.' },
  images_missing_alt: { code: 'propose_image_alt', priority: 'MEDIUM', mode: 'approval_required', reason: 'O texto alternativo depende do contexto e da finalidade visual de cada imagem.' },
  duplicate_title: { code: 'review_duplicate_intent', priority: 'MEDIUM', mode: 'approval_required', reason: 'Diferenciar títulos exige comparar intenção e conteúdo; não excluir nem redirecionar automaticamente.' },
  no_internal_links: { code: 'propose_contextual_internal_links', priority: 'MEDIUM', mode: 'approval_required', reason: 'Links só devem ser adicionados quando forem úteis e contextualmente relevantes.' },
  long_title: { code: 'review_title_length', priority: 'LOW', mode: 'approval_required', reason: 'O limite é um alerta editorial interno, não uma regra fixa do Google.' },
  short_title: { code: 'review_title_clarity', priority: 'LOW', mode: 'approval_required', reason: 'A clareza do título depende do assunto e da intenção de busca.' },
  short_content_review: { code: 'review_content_usefulness', priority: 'MEDIUM', mode: 'approval_required', reason: 'Não existe quantidade universal de palavras exigida pelo Google.' }
};

function normalized(value) {
  return String(value || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
}

function classifyInspection(row) {
  const state = normalized(row.coverage_state || row.coverageState || row.indexing_state || row.indexingState);
  const robots = normalized(row.robots_txt_state || row.robotsTxtState);
  const fetch = normalized(row.page_fetch_state || row.pageFetchState);
  const error = String(row.inspection_error || row.error || '');
  const googleCanonical = row.google_canonical || row.googleCanonical || '';
  const userCanonical = row.user_canonical || row.userCanonical || '';

  if (error) return { code: 'inspection_error', priority: 'HIGH', mode: 'automatic_diagnostic', reason: 'A consulta falhou; verificar permissão, cota e disponibilidade antes de repetir.' };
  if (robots.includes('disallowed')) return { code: 'robots_block', priority: 'CRITICAL', mode: 'approval_required', reason: 'A regra robots.txt precisa ser revisada no Blogger; não alterar regras automaticamente.' };
  if (fetch.includes('not found') || fetch.includes('not found') || fetch.includes('soft 404')) return { code: 'not_found_or_soft_404', priority: 'HIGH', mode: 'approval_required', reason: 'Confirmar existência e conteúdo antes de restaurar ou redirecionar uma URL.' };
  if (fetch.includes('server error') || fetch.includes('access denied')) return { code: 'fetch_or_access_failure', priority: 'HIGH', mode: 'automatic_diagnostic', reason: 'Verificar resposta HTTP e disponibilidade pública; alterações de acesso exigem revisão.' };
  if (googleCanonical && userCanonical && googleCanonical !== userCanonical) return { code: 'canonical_mismatch', priority: 'HIGH', mode: 'approval_required', reason: 'Comparar conteúdo, host e URL canônica antes de alterar qualquer publicação.' };
  if (state.includes('crawled') && state.includes('not indexed')) return { code: 'crawled_not_indexed', priority: 'MEDIUM', mode: 'approval_required', reason: 'Revisar utilidade, originalidade, duplicidade, links internos e canonical; não há API geral para forçar inclusão.' };
  if (state.includes('discovered') && state.includes('not indexed')) return { code: 'discovered_not_indexed', priority: 'MEDIUM', mode: 'automatic_diagnostic', reason: 'Verificar sitemap, links internos e data da última consulta; aguardar rastreamento.' };
  if (state.includes('indexed') && !state.includes('not indexed')) return { code: 'indexed', priority: 'LOW', mode: 'no_action', reason: 'O Search Console informa que a URL está indexada.' };
  return { code: 'indexing_state_unclear', priority: 'LOW', mode: 'automatic_diagnostic', reason: 'Dados insuficientes para recomendar uma alteração segura.' };
}

/**
 * Builds an explainable, non-mutating remediation plan from saved Search Console
 * inspections and the existing on-page audit. This function never calls Google
 * or Blogger and never performs a write operation.
 */
export function buildRemediationPlan({ onPageReport = {}, inspections = [] } = {}) {
  const actions = [];
  for (const item of onPageReport.results || []) {
    for (const issue of item.issues || []) {
      const mapping = ISSUE_ACTIONS[issue.code];
      if (!mapping) continue;
      actions.push({
        url: item.url || '',
        title: item.title || '',
        contentType: item.contentType || 'content',
        source: 'on_page_audit',
        issueCode: issue.code,
        actionCode: mapping.code,
        priority: mapping.priority,
        mode: mapping.mode,
        diagnosis: issue.diagnosis || issue.code,
        reason: mapping.reason
      });
    }
  }
  for (const row of inspections) {
    const diagnosis = classifyInspection(row);
    if (diagnosis.mode === 'no_action') continue;
    actions.push({
      url: row.url || '',
      title: row.title || '',
      contentType: row.content_type || row.contentType || 'content',
      source: 'search_console',
      actionCode: diagnosis.code,
      priority: diagnosis.priority,
      mode: diagnosis.mode,
      diagnosis: diagnosis.code.replace(/_/g, ' '),
      reason: diagnosis.reason
    });
  }
  actions.sort((a, b) =>
    (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9) ||
    a.url.localeCompare(b.url) || a.actionCode.localeCompare(b.actionCode)
  );
  const summary = {
    total: actions.length,
    automaticDiagnostics: actions.filter(item => item.mode === 'automatic_diagnostic').length,
    approvalRequired: actions.filter(item => item.mode === 'approval_required').length,
    noMutation: true
  };
  return { generatedAt: new Date().toISOString(), mode: 'plan_only', summary, actions };
}
