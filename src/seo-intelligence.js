const PRIORITY_WEIGHT = { CRITICAL: 40, HIGH: 28, MEDIUM: 16, LOW: 6 };

const RECOMMENDATIONS = {
  robots_block: { title: 'Acesso do Google bloqueado por robots.txt', nextStep: 'Verificar a regra robots.txt e confirmar se o bloqueio é intencional antes de propor qualquer alteração.', category: 'crawl_access' },
  not_found_or_soft_404: { title: 'URL não encontrada ou tratada como soft 404', nextStep: 'Abrir a URL publicamente e confirmar se o conteúdo existe, foi removido ou mudou de endereço.', category: 'availability' },
  canonical_mismatch: { title: 'Google e Blogger indicam URLs canônicas diferentes', nextStep: 'Comparar as duas URLs, conteúdo e redirecionamentos; não alterar canonical nem redirect sem validar a URL preferida.', category: 'canonical' },
  crawled_not_indexed: { title: 'Google rastreou, mas ainda não indexou', nextStep: 'Revisar utilidade, originalidade, intenção de busca, duplicidade, canonical e links internos. Não existe comando geral para forçar indexação.', category: 'quality' },
  discovered_not_indexed: { title: 'Google descobriu a URL, mas ainda não a rastreou', nextStep: 'Verificar sitemap, links internos e se a URL responde corretamente; depois acompanhar uma inspeção atualizada.', category: 'discovery' },
  inspection_error: { title: 'Inspeção do Search Console falhou', nextStep: 'Verificar a mensagem de erro, permissões e cota; não interpretar ausência de dados como problema de indexação.', category: 'data_quality' },
  fetch_or_access_failure: { title: 'Google não conseguiu acessar a página', nextStep: 'Testar a resposta pública da URL e investigar disponibilidade, bloqueios ou erros de servidor.', category: 'crawl_access' },
  missing_title: { title: 'Conteúdo sem título', nextStep: 'Preparar um título descritivo que represente o conteúdo e a intenção de busca; apresentar prévia antes de publicar.', category: 'content' },
  empty_content: { title: 'Conteúdo não foi recebido pelo catálogo', nextStep: 'Atualizar a sincronização e comparar com a página pública antes de concluir que o artigo está vazio.', category: 'data_quality' },
  images_missing_alt: { title: 'Imagem sem texto alternativo', nextStep: 'Analisar cada imagem e sugerir texto alternativo apenas quando ela transmitir informação; imagens decorativas podem usar alt vazio.', category: 'accessibility' },
  duplicate_title: { title: 'Títulos repetidos podem indicar sobreposição', nextStep: 'Comparar conteúdo, intenção de busca, consultas e desempenho antes de sugerir diferenciação editorial.', category: 'cannibalization' },
  no_internal_links: { title: 'Artigo sem links internos detectados', nextStep: 'Localizar conteúdos realmente relacionados e sugerir links úteis, sem inserir links artificiais.', category: 'internal_linking' },
  long_title: { title: 'Título longo para revisão editorial', nextStep: 'Avaliar se é possível torná-lo mais claro e direto; o limite interno não é uma regra fixa do Google.', category: 'content' },
  short_title: { title: 'Título pode não explicar suficientemente o assunto', nextStep: 'Revisar clareza e intenção de busca; não aumentar o tamanho apenas para atingir uma contagem.', category: 'content' },
  short_content_review: { title: 'Conteúdo precisa de revisão de utilidade', nextStep: 'Verificar se responde à necessidade do leitor; não existe contagem universal de palavras exigida pelo Google.', category: 'content' }
};

function canonicalUrl(value) {
  try {
    const url = new URL(String(value || ''));
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/$/, '');
    return url.toString();
  } catch { return String(value || '').trim(); }
}

function ageInDays(value, now) {
  if (!value) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return Math.max(0, (now - timestamp) / 86400000);
}

function priorityFor(code, fallback) {
  if (['robots_block'].includes(code)) return 'CRITICAL';
  if (['not_found_or_soft_404','canonical_mismatch','inspection_error','fetch_or_access_failure','missing_title'].includes(code)) return 'HIGH';
  if (['crawled_not_indexed','discovered_not_indexed','images_missing_alt','duplicate_title','no_internal_links','short_content_review'].includes(code)) return 'MEDIUM';
  return fallback || 'LOW';
}

/**
 * Converts existing audit findings and saved Search Console inspections into
 * actionable, explainable cases. It never performs network requests or writes.
 */
export function buildSeoIntelligence({ onPageReport = {}, inspections = [], now = Date.now() } = {}) {
  const byUrl = new Map();
  const ensure = (url, title = '') => {
    const key = canonicalUrl(url);
    if (!key) return null;
    if (!byUrl.has(key)) byUrl.set(key, { url: key, title, signals: [], evidence: [], categories: new Set() });
    const item = byUrl.get(key);
    if (!item.title && title) item.title = title;
    return item;
  };

  for (const page of onPageReport.results || []) {
    for (const issue of page.issues || []) {
      const rule = RECOMMENDATIONS[issue.code];
      if (!rule) continue;
      const item = ensure(page.url, page.title);
      if (!item) continue;
      item.signals.push({ code: issue.code, priority: priorityFor(issue.code, issue.priority), source: 'on_page_audit' });
      item.evidence.push({ source: 'on_page_audit', detail: issue.diagnosis || issue.code });
      item.categories.add(rule.category);
    }
  }

  for (const row of inspections) {
    const state = String(row.coverage_state || row.coverageState || row.indexing_state || '').toLowerCase();
    const robots = String(row.robots_txt_state || row.robotsTxtState || '').toLowerCase();
    const fetch = String(row.page_fetch_state || row.pageFetchState || '').toLowerCase();
    const error = row.inspection_error || row.error;
    const googleCanonical = row.google_canonical || row.googleCanonical || '';
    const userCanonical = row.user_canonical || row.userCanonical || '';
    let code = 'indexing_state_unclear';
    if (error) code = 'inspection_error';
    else if (robots.includes('disallowed')) code = 'robots_block';
    else if (fetch.includes('not found') || fetch.includes('soft 404')) code = 'not_found_or_soft_404';
    else if (fetch.includes('server error') || fetch.includes('access denied')) code = 'fetch_or_access_failure';
    else if (googleCanonical && userCanonical && canonicalUrl(googleCanonical) !== canonicalUrl(userCanonical)) code = 'canonical_mismatch';
    else if (state.includes('crawled') && state.includes('not indexed')) code = 'crawled_not_indexed';
    else if (state.includes('discovered') && state.includes('not indexed')) code = 'discovered_not_indexed';
    else if (state.includes('indexed') && !state.includes('not indexed')) continue;
    if (code === 'indexing_state_unclear') continue;
    const item = ensure(row.url, row.title);
    if (!item) continue;
    const rule = RECOMMENDATIONS[code];
    item.signals.push({ code, priority: priorityFor(code), source: 'search_console' });
    item.evidence.push({
      source: 'search_console',
      detail: row.coverage_state || row.coverageState || row.page_fetch_state || row.pageFetchState || error || code,
      inspectedAt: row.inspected_at || row.inspectedAt || null,
      lastCrawl: row.last_crawl_time || row.lastCrawlTime || null
    });
    item.categories.add(rule.category);
  }

  const cases = [...byUrl.values()].map(item => {
    const uniqueSignals = [...new Map(item.signals.map(signal => [signal.code, signal])).values()];
    const priority = uniqueSignals.reduce((best, signal) =>
      (PRIORITY_WEIGHT[signal.priority] || 0) > (PRIORITY_WEIGHT[best] || 0) ? signal.priority : best, 'LOW');
    const inspectedAt = item.evidence.find(e => e.source === 'search_console')?.inspectedAt;
    const ageDays = ageInDays(inspectedAt, now);
    const freshness = ageDays === null ? 'unknown' : ageDays <= 7 ? 'fresh' : ageDays <= 30 ? 'aging' : 'stale';
    const score = Math.min(100,
      (PRIORITY_WEIGHT[priority] || 0) +
      Math.min(24, Math.max(0, uniqueSignals.length - 1) * 8) +
      (freshness === 'fresh' ? 12 : freshness === 'aging' ? 6 : 0)
    );
    const leadCode = uniqueSignals.sort((a,b) => (PRIORITY_WEIGHT[b.priority] || 0) - (PRIORITY_WEIGHT[a.priority] || 0))[0]?.code;
    const recommendation = RECOMMENDATIONS[leadCode] || {
      title: 'Dados insuficientes para diagnóstico conclusivo',
      nextStep: 'Atualizar a sincronização e executar uma nova inspeção antes de recomendar mudanças.',
      category: 'data_quality'
    };
    return {
      url: item.url,
      title: item.title,
      priority,
      score,
      confidence: uniqueSignals.some(s => s.source === 'search_console') ? 'evidence_backed' : 'on_page_signal',
      freshness,
      signalCount: uniqueSignals.length,
      signals: uniqueSignals,
      categories: [...item.categories],
      evidence: item.evidence,
      diagnosis: recommendation.title,
      nextStep: recommendation.nextStep,
      executionPolicy: 'no_change_without_preview_and_user_approval'
    };
  }).sort((a,b) => b.score - a.score || a.url.localeCompare(b.url));

  return {
    generatedAt: new Date(now).toISOString(),
    mode: 'decision_support_only',
    summary: {
      pagesWithFindings: cases.length,
      critical: cases.filter(item => item.priority === 'CRITICAL').length,
      high: cases.filter(item => item.priority === 'HIGH').length,
      medium: cases.filter(item => item.priority === 'MEDIUM').length,
      low: cases.filter(item => item.priority === 'LOW').length,
      staleEvidence: cases.filter(item => item.freshness === 'stale').length,
      requiresFreshInspection: cases.filter(item => item.freshness === 'stale' || item.freshness === 'unknown').length
    },
    cases
  };
}
