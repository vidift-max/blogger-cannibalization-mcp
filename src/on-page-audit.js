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

function internalLinkCount(html, blogHost) {
  const links = String(html || '').match(/<a\\b[^>]*href\\s*=\\s*(['"])[^'"]+\\1[^>]*>/gi) || [];
  let count = 0;
  for (const tag of links) {
    const href = tag.match(/href\\s*=\\s*(['"])(.*?)\\1/i)?.[2];
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) continue;
    try {
      const parsed = new URL(href, 'https://' + blogHost);
      if (parsed.hostname.toLowerCase().replace(/^www\\./, '') === blogHost) count++;
    } catch {}
  }
  return count;
}

function imagesWithoutAlt(html) {
  const images = String(html || '').match(/<img\\b[^>]*>/gi) || [];
  return images.filter(tag => {
    const alt = tag.match(/\\balt\\s*=\\s*(['"])(.*?)\\1/i);
    return !alt || !alt[2].trim();
  }).length;
}

/**
 * Read-only content checks. Length thresholds are review signals, not Google ranking rules.
 * Canonical tags, robots directives, redirects and HTTP responses are outside this catalog-only audit.
 */
export function analyzeOnPageSeo(items, blogUrl) {
  let blogHost = '';
  try { blogHost = new URL(blogUrl).hostname.toLowerCase().replace(/^www\\./, ''); } catch {}
  const safeItems = Array.isArray(items) ? items : [];
  const titleGroups = new Map();
  for (const item of safeItems) {
    const key = String(item.title || '').trim().toLowerCase().replace(/\\s+/g, ' ');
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

    if (!title) add('missing_title','ALTA','Título ausente','Definir um título claro que represente o assunto principal antes de propor qualquer publicação.');
    else if (title.length < 20) add('short_title','BAIXA','Título muito curto para revisão','Verificar se o título identifica suficientemente o assunto e a intenção de busca; não aumentar apenas para atingir uma contagem.');
    else if (title.length > 70) add('long_title','BAIXA','Título longo para revisão','Avaliar se o título pode ficar mais direto sem perder contexto ou precisão.');

    if (!words) add('empty_content','ALTA','Conteúdo sem texto detectável','Verificar se o corpo foi sincronizado corretamente e se a página realmente possui conteúdo útil.');
    else if (words < 250) add('short_content_review','MÉDIA','Conteúdo curto — revisar intenção e utilidade','Avaliar se a página responde completamente à necessidade do leitor. 250 palavras é apenas um alerta interno, não uma exigência do Google.');

    const missingAlt = imagesWithoutAlt(html);
    if (missingAlt) add('images_missing_alt','MÉDIA',missingAlt+' imagem(ns) sem texto alternativo','Adicionar texto alternativo descritivo às imagens informativas; imagens decorativas podem usar alt vazio intencionalmente.');

    if (blogHost && internalLinkCount(html, blogHost) === 0 && words > 80) {
      add('no_internal_links','MÉDIA','Nenhum link interno detectado no conteúdo','Avaliar se existem artigos ou páginas relacionados que ajudem o leitor a continuar a navegação. Adicionar somente links contextualmente úteis.');
    }

    const titleKey = title.toLowerCase().replace(/\\s+/g, ' ');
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
