function plainText(value) {
  return String(value || '')
    .replace(/<script\\b[\\s\\S]*?<\\/script>/gi, ' ')
    .replace(/<style\\b[\\s\\S]*?<\\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\\s+/g, ' ')
    .trim();
}

function wordCount(value) {
  return (plainText(value).match(/[\\p{L}\\p{N}]+/gu) || []).length;
}

function normalizedTitle(value) {
  return String(value || '').trim().toLowerCase().replace(/\\s+/g, ' ');
}

function isUtilityPage(item, title) {
  if (item.content_type !== 'page') return false;
  const key = normalizedTitle(title).replace(/[’']/g, '');
  return /^(terms(?: of use| and conditions)?|privacy policy|disclaimer|about(?: us)?|contact(?: us)?)$/.test(key);
}

function internalLinkCount(html, blogHost) {
  const tags = String(html || '').match(/<a\\b[^>]*>/gi) || [];
  let count = 0;
  for (const tag of tags) {
    const match = tag.match(/(?:^|\\s)href\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))/i);
    const href = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:|data:)/i.test(href)) continue;
    try {
      const parsed = new URL(href, 'https://' + blogHost);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (parsed.hostname.toLowerCase().replace(/^www\\./, '') === blogHost) count++;
    } catch {}
  }
  return count;
}

function imagesWithoutAlt(html) {
  const images = String(html || '').match(/<img\\b[^>]*>/gi) || [];
  // alt="" is valid for decorative images. Only a missing alt attribute is measurable
  // without interpreting the image's purpose, so do not flag intentionally empty alt.
  return images.filter(tag => !/(?:^|\\s)alt\\s*=/i.test(tag)).length;
}

/**
 * Read-only content checks. Length thresholds are conservative review signals, not
 * Google ranking rules. Legal/contact pages are not forced to use editorial conventions.
 */
export function analyzeOnPageSeo(items, blogUrl) {
  let blogHost = '';
  try { blogHost = new URL(blogUrl).hostname.toLowerCase().replace(/^www\\./, ''); } catch {}
  const safeItems = Array.isArray(items) ? items : [];
  const titleGroups = new Map();
  for (const item of safeItems) {
    const key = normalizedTitle(item.title);
    if (!key) continue;
    titleGroups.set(key, [...(titleGroups.get(key) || []), item]);
  }

  const results = [];
  const priorities = { 'ALTA': 0, 'MÉDIA': 1, 'BAIXA': 2 };
  for (const item of safeItems) {
    const title = String(item.title || '').trim();
    const html = String(item.content_html || '');
    const text = String(item.content_text || plainText(html));
    const words = wordCount(text);
    const issues = [];
    const add = (code, priority, diagnosis, recommendation) => issues.push({ code, priority, diagnosis, recommendation });
    const utilityPage = isUtilityPage(item, title);
    const titleLength = Array.from(title).length;

    if (!title) add('missing_title','ALTA','Título ausente','Definir um título claro que represente o assunto principal antes de propor qualquer publicação.');
    else if (titleLength < 12 && !utilityPage) add('short_title','BAIXA','Título muito curto para revisão','Verificar se o título identifica suficientemente o assunto e a intenção de busca; não aumentar apenas para atingir uma contagem.');
    else if (titleLength > 90) add('long_title','BAIXA','Título muito longo para revisão','Avaliar se o título pode ficar mais direto sem perder contexto ou precisão. O limite é apenas um sinal editorial interno, não um fator fixo do Google.');

    if (!words) add('empty_content','ALTA','Conteúdo sem texto detectável','Verificar se o corpo foi sincronizado corretamente e se a página realmente possui conteúdo útil.');
    else if (words < 250 && !utilityPage) add('short_content_review','MÉDIA','Conteúdo curto — revisar intenção e utilidade','Avaliar se o conteúdo responde completamente à necessidade do leitor. 250 palavras é apenas um alerta interno; não é uma exigência do Google.');

    const missingAlt = imagesWithoutAlt(html);
    if (missingAlt) add('images_missing_alt','MÉDIA',missingAlt+' imagem(ns) sem atributo alt','Verificar cada imagem e adicionar texto alternativo descritivo somente quando ela transmitir informação; alt vazio é válido para imagens decorativas.');

    // Contextual links are useful for editorial articles, but are not a universal
    // requirement for legal, contact, or other static Blogger pages.
    if (item.content_type === 'article' && blogHost && internalLinkCount(html, blogHost) === 0 && words > 80) {
      add('no_internal_links','MÉDIA','Nenhum link interno detectado no artigo','Avaliar se existem artigos relacionados que ajudem o leitor a continuar a navegação. Adicionar somente links contextualmente úteis.');
    }

    const titleKey = normalizedTitle(title);
    if (titleKey && (titleGroups.get(titleKey) || []).length > 1) {
      add('duplicate_title','MÉDIA','Título repetido em mais de um conteúdo','Comparar URL, assunto e intenção de busca. Diferenciar títulos quando os conteúdos tiverem propósitos distintos; não excluir nem redirecionar automaticamente.');
    }

    issues.sort((a,b)=>(priorities[a.priority]??9)-(priorities[b.priority]??9));
    results.push({
      id: item.id,
      contentType: item.content_type,
      title,
      url: item.url || '',
      wordCount: words,
      issueCount: issues.length,
      issues
    });
  }

  return {
    checked: results.length,
    articles: results.filter(item => item.contentType === 'article').length,
    pages: results.filter(item => item.contentType === 'page').length,
    issueCount: results.reduce((sum,item)=>sum+item.issueCount,0),
    results
  };
}
