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


const FRIENDLY = {
  'uses-responsive-images': {
    title: 'Algumas imagens estão maiores do que precisam',
    explanation: 'Há imagens que ocupam mais espaço do que o necessário na página. Isso pode aumentar o tempo de carregamento.',
    nextStep: 'Identificar as imagens afetadas e preparar versões adequadas sem trocar a origem, a qualidade ou a aparência.',
    handling: 'Solução pode ser preparada após validar cada imagem.'
  },
  'modern-image-formats': {
    title: 'Algumas imagens podem ficar mais leves',
    explanation: 'Certas imagens podem ser entregues em formatos mais modernos e menores, mantendo a aparência.',
    nextStep: 'Verificar compatibilidade e qualidade antes de propor qualquer conversão.',
    handling: 'Exige validação visual antes da aplicação.'
  },
  'offscreen-images': {
    title: 'Imagens que aparecem mais abaixo podem carregar depois',
    explanation: 'Algumas imagens fora da primeira parte da página podem estar sendo carregadas cedo demais.',
    nextStep: 'Identificar a imagem principal e preservar o conteúdo mais importante antes de ajustar o carregamento.',
    handling: 'Exige identificar e preservar a imagem principal.'
  },
  'image-elements-have-explicit-width-and-height': {
    title: 'Algumas imagens não reservam espaço antes de aparecer',
    explanation: 'Quando uma imagem carrega sem espaço previamente reservado, o conteúdo pode se mover na tela.',
    nextStep: 'Calcular proporções e testar o layout em celular e computador antes de alterar o HTML.',
    handling: 'Exige teste visual em cada modelo de página.'
  },
  'render-blocking-resources': {
    title: 'Alguns arquivos atrasam a abertura da página',
    explanation: 'Certos arquivos precisam carregar antes que a página fique pronta para o visitante.',
    nextStep: 'Mapear dependências de menus, fontes, widgets, anúncios e medições antes de propor mudanças.',
    handling: 'Revisão cuidadosa do tema; não remover arquivos às cegas.'
  },
  'unused-css-rules': {
    title: 'Há estilos que talvez não sejam necessários nessa página',
    explanation: 'Parte dos estilos carregados pode não ser usada em algumas telas, mas pode ser necessária em outras páginas.',
    nextStep: 'Comparar os modelos e componentes do blog antes de sugerir qualquer limpeza.',
    handling: 'Revisão do tema inteiro antes de alterar.'
  },
  'unused-javascript': {
    title: 'Alguns scripts podem estar carregando sem necessidade',
    explanation: 'Há códigos que podem consumir tempo mesmo quando não são necessários para mostrar o conteúdo principal.',
    nextStep: 'Identificar a função de cada script e preservar anúncios, estatísticas, consentimento, menus e widgets.',
    handling: 'Nunca remover scripts externos sem identificar sua função.'
  },
  'font-display': {
    title: 'As fontes podem atrasar a exibição do texto',
    explanation: 'O visitante pode esperar mais tempo até que o texto apareça com a fonte escolhida pelo blog.',
    nextStep: 'Verificar as fontes usadas e testar uma estratégia que preserve a aparência.',
    handling: 'Exige teste visual e de carregamento.'
  },
  'uses-long-cache-ttl': {
    title: 'Alguns arquivos precisam ser baixados novamente com frequência',
    explanation: 'O navegador pode não conseguir guardar certos arquivos por tempo suficiente para visitas futuras.',
    nextStep: 'Separar os arquivos controlados pelo blog daqueles hospedados pelo Blogger ou por outros serviços.',
    handling: 'Alguns ajustes dependem do Blogger ou de terceiros.'
  },
  'third-party-summary': {
    title: 'Serviços externos podem deixar o blog mais pesado',
    explanation: 'Ferramentas externas, anúncios, estatísticas e widgets também usam tempo e conexão do visitante.',
    nextStep: 'Identificar cada serviço e seu propósito. Não remover anúncios, métricas ou recursos importantes automaticamente.',
    handling: 'Precisa identificar o serviço e sua finalidade.'
  },
  'third-party-facades': {
    title: 'Alguns recursos externos podem esperar até serem necessários',
    explanation: 'Certos componentes externos podem ser carregados apenas quando o visitante precisar deles.',
    nextStep: 'Verificar se o componente pode aguardar sem prejudicar anúncios, consentimento, acessibilidade ou funcionamento.',
    handling: 'Exige teste de funcionamento antes de aplicar.'
  }
};
const DEFAULT_FRIENDLY = {
  title: 'Encontramos um ponto que merece atenção',
  explanation: 'O PageSpeed identificou um detalhe técnico que pode afetar a experiência dessa página.',
  nextStep: 'A plataforma precisa investigar a causa antes de sugerir uma alteração.',
  handling: 'Análise individual necessária; nenhuma alteração automática será feita.'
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
    const plain = FRIENDLY[id] || DEFAULT_FRIENDLY;
    actions.push({
      id,
      title: String(finding.title || id),
      friendlyTitle: plain.title,
      userExplanation: plain.explanation,
      nextStep: plain.nextStep,
      handlingLabel: plain.handling,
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
      approvalRequired: true,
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


/**
 * Fail-closed execution gate for future PageSpeed fixers.
 * A recommendation is never executable merely because Lighthouse reported it.
 */
export function evaluatePageSpeedCorrectionEligibility({
  action,
  transformerValidated = false,
  backupVerified = false,
  bloggerWriteScope = false,
  explicitApproval = false,
  rollbackReady = false
} = {}) {
  const blockers = [];
  if (!action || action.executionMode !== 'validated_transformer') blockers.push('transformer_not_validated');
  if (!action || action.automaticExecutionAllowed !== true) blockers.push('action_not_allowlisted');
  if (!transformerValidated) blockers.push('transformer_validation_missing');
  if (!backupVerified) blockers.push('verified_backup_required');
  if (!bloggerWriteScope) blockers.push('blogger_write_scope_required');
  if (!explicitApproval) blockers.push('explicit_user_approval_required');
  if (!rollbackReady) blockers.push('rollback_not_ready');
  if (!action || !['low'].includes(action.risk)) blockers.push('risk_not_low');
  return {
    eligible: blockers.length === 0,
    mode: blockers.length === 0 ? 'approved_execution' : 'blocked',
    blockers
  };
}
