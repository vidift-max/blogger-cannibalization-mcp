const RULES = {
  'uses-responsive-images': {
    area: 'Imagens', priority: 'high', risk: 'content_change', targetScope: 'article_or_theme_markup',
    action: 'Avaliar redimensionamento responsivo e formatos modernos para as imagens afetadas.',
    reason: 'Imagens maiores que o necessário podem aumentar o tempo de transferência. A origem e a URL da imagem precisam ser preservadas.'
  },
  'modern-image-formats': {
    area: 'Imagens', priority: 'medium', risk: 'content_change', targetScope: 'article_or_theme_markup',
    action: 'Preparar alternativas WebP/AVIF quando compatíveis e manter fallback.',
    reason: 'A conversão pode reduzir bytes, mas exige validar compatibilidade, URLs e qualidade visual.'
  },
  'offscreen-images': {
    area: 'Imagens', priority: 'medium', risk: 'content_change', targetScope: 'article_or_theme_markup',
    action: 'Propor carregamento lazy apenas para imagens fora da primeira tela.',
    reason: 'A imagem principal/LCP não deve receber lazy-load indevidamente.'
  },
  'image-elements-have-explicit-width-and-height': {
    area: 'Layout', priority: 'high', risk: 'theme_change', targetScope: 'article_or_theme_markup',
    action: 'Adicionar dimensões ou proporção reservada às imagens sem espaço definido.',
    reason: 'A alteração deve preservar o layout responsivo e evitar mudanças visuais.'
  },
  'render-blocking-resources': {
    area: 'CSS e JavaScript', priority: 'high', risk: 'theme_change', targetScope: 'theme_template_or_external_dependency',
    action: 'Inspecionar CSS e scripts que bloqueiam a renderização e preparar uma alteração isolada.',
    reason: 'Adiar ou remover recursos pode quebrar menus, widgets, métricas ou monetização.'
  },
  'unused-css-rules': {
    area: 'CSS', priority: 'medium', risk: 'theme_change', targetScope: 'theme_template',
    action: 'Identificar CSS não utilizado e preparar remoção somente após teste de todos os templates.',
    reason: 'Regras aparentemente não utilizadas podem ser acionadas em páginas específicas.'
  },
  'unused-javascript': {
    area: 'JavaScript', priority: 'medium', risk: 'theme_change', targetScope: 'theme_template_or_external_dependency',
    action: 'Mapear scripts não utilizados e verificar dependências antes de qualquer alteração.',
    reason: 'Scripts de terceiros podem sustentar funcionalidades, analytics ou AdSense.'
  },
  'font-display': {
    area: 'Fontes', priority: 'medium', risk: 'theme_change', targetScope: 'theme_template_or_font_provider',
    action: 'Avaliar font-display e estratégia de pré-carregamento das fontes essenciais.',
    reason: 'A mudança deve evitar troca visual excessiva e requisições desnecessárias.'
  },
  'uses-long-cache-ttl': {
    area: 'Cache', priority: 'medium', risk: 'platform_limit', targetScope: 'platform_or_external_resource',
    action: 'Verificar quais recursos permitem cache e quais dependem de Blogger ou terceiros.',
    reason: 'Cabeçalhos de cache de recursos hospedados em plataformas externas podem não ser controláveis pelo tema.'
  },
  'third-party-summary': {
    area: 'Scripts externos', priority: 'high', risk: 'third_party_review', targetScope: 'external_script_review',
    action: 'Inventariar origem, finalidade e custo de cada script externo; não remover automaticamente.',
    reason: 'Scripts podem ser necessários para AdSense, analytics, consentimento ou widgets.'
  },
  'third-party-facades': {
    area: 'Scripts externos', priority: 'medium', risk: 'third_party_review', targetScope: 'external_script_review',
    action: 'Avaliar carregamento sob interação para widgets de terceiros que não sejam essenciais.',
    reason: 'Não aplicar a anúncios, consentimento, analytics essenciais ou recursos que precisam carregar imediatamente.'
  }
};

function priorityRank(value) {
  return value === 'high' ? 1 : value === 'medium' ? 2 : 3;
}

export function buildPageSpeedRemediationPlan(report = {}) {
  const input = [...(Array.isArray(report.opportunities) ? report.opportunities : []),
    ...(Array.isArray(report.diagnostics) ? report.diagnostics : [])];
  const seen = new Set();
  const actions = [];
  for (const finding of input) {
    const id = String(finding?.id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rule = RULES[id];
    actions.push({
      id,
      title: String(finding.title || id),
      score: Number.isFinite(finding.score) ? finding.score : null,
      savingsMs: Number.isFinite(finding.savingsMs) ? finding.savingsMs : null,
      savingsBytes: Number.isFinite(finding.savingsBytes) ? finding.savingsBytes : null,
      evidence: Array.isArray(finding.evidence) ? finding.evidence.slice(0, 8) : [],
      area: rule?.area || 'Revisão técnica',
      priority: rule?.priority || 'low',
      risk: rule?.risk || 'unknown',
      targetScope: rule?.targetScope || 'manual_triage_required',
      action: rule?.action || 'Investigar a auditoria e identificar o elemento afetado antes de propor uma mudança.',
      reason: rule?.reason || 'Não existe regra de correção validada para este achado.',
      executionMode: 'recommendation_only',
      workflowStatus: 'recommendation_only',
      persistedProposal: false,
      reviewRequired: true,
      approvalRequired: false,
      automaticExecutionAllowed: false
    });
  }
  actions.sort((a,b) => priorityRank(a.priority)-priorityRank(b.priority) || (b.savingsMs||0)-(a.savingsMs||0));
  return {
    mode: 'recommendation_only',
    summary: {
      total: actions.length,
      high: actions.filter(item => item.priority === 'high').length,
      medium: actions.filter(item => item.priority === 'medium').length,
      low: actions.filter(item => item.priority === 'low').length,
      reviewRequired: actions.length,
      automaticExecutionAllowed: 0
    },
    protections: {
      publishedContentChanged: false,
      themeChanged: false,
      adsOrPlacementChanged: false,
      scriptsRemoved: false,
      backupRequiredBeforeAnyChange: true,
      userApprovalRequired: true
    },
    actions
  };
}
