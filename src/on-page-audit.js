function plainText(value) {
  return String(value || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordCount(value) {
  return (plainText(value).match(/[\p{L}\p{N}]+/gu) || []).length;
}

function normalizedTitle(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isUtilityPage(item, title) {
  if (item.content_type !== 'page') return false;
  const key = normalizedTitle(title).replace(/[’']/g, '');
  return /^(terms(?: of use| and conditions)?|privacy policy|disclaimer|about(?: us)?|contact(?: us)?)$/.test(key);
}

function internalLinkCount(html, blogHost) {
  const tags = String(html || '').match(/<a\b[^>]*>/gi) || [];
  let count = 0;
  for (const tag of tags) {
    const match = tag.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:|data:)/i.test(href)) continue;
    try {
      const parsed = new URL(href, 'https://' + blogHost);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (parsed.hostname.toLowerCase().replace(/^www\./, '') === blogHost) count++;
    } catch {}
  }
  return count;
}

function imagesWithoutAlt(html) {
  const images = String(html || '').match(/<img\b[^>]*>/gi) || [];
  // alt="" is valid for decorative images. Only a missing alt attribute is measurable
  // without interpreting the image's purpose, so do not flag intentionally empty alt.
  return images.filter(tag => !/(?:^|\s)alt\s*=/i.test(tag)).length;
}

/**
 * Read-only content checks. Length thresholds are conservative review signals, not
 * Google ranking rules. Legal/contact pages are not forced to use editorial conventions.
 */
export function analyzeOnPageSeo(items, blogUrl, profile = {}) {
  const profileContext = {
    language: profile.language || 'undetermined',
    niche: profile.niche || 'undetermined',
    audience: profile.audience || 'a confirmar',
    purpose: profile.purpose || 'a confirmar',
    confirmedFields: Array.isArray(profile.confirmed_fields) ? profile.confirmed_fields : []
  };
  let blogHost = '';
  try { blogHost = new URL(blogUrl).hostname.toLowerCase().replace(/^www\./, ''); } catch {}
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
    const add = (code, priority, diagnosis, recommendation, evidence = []) => issues.push({ code, priority, diagnosis, recommendation, evidence });
    const utilityPage = isUtilityPage(item, title);
    const titleLength = Array.from(title).length;

    if (!title) add('missing_title','ALTA','Título ausente','Definir um título claro que represente o assunto principal antes de propor qualquer publicação.');
    else if (titleLength < 12 && !utilityPage) add('short_title','BAIXA','Título muito curto para revisão','Verificar se o título identifica suficientemente o assunto e a intenção de busca; não aumentar apenas para atingir uma contagem.');
    else if (titleLength > 90) add('long_title','BAIXA','Título muito longo para revisão','Avaliar se o título pode ficar mais direto sem perder contexto ou precisão. O limite é apenas um sinal editorial interno, não um fator fixo do Google.');

    if (!words) add('empty_content','ALTA','Conteúdo sem texto detectável','Verificar se o corpo foi sincronizado corretamente e se a página realmente possui conteúdo útil.');
    else if (words < 250 && !utilityPage) add('short_content_review','MÉDIA','Conteúdo curto — revisar intenção e utilidade','Avaliar se o conteúdo responde completamente à necessidade do leitor. 250 palavras é apenas um alerta interno; não é uma exigência do Google.');

    const missingAlt = imagesWithoutAlt(html);
    if (missingAlt) {
      const imageEvidence = (html.match(/<img\b[^>]*>/gi) || []).filter(tag => !/(?:^|\s)alt\s*=/i.test(tag)).slice(0,5);
      add('images_missing_alt','MÉDIA',missingAlt+' imagem(ns) sem atributo alt','Verificar cada imagem e adicionar texto alternativo descritivo somente quando ela transmitir informação; alt vazio é válido para imagens decorativas.', imageEvidence.map(tag => ({ detail: 'Tag de imagem sem atributo alt', snippet: tag.slice(0,500) })));
    }

    // Contextual links are useful for editorial articles, but are not a universal
    // requirement for legal, contact, or other static Blogger pages.
    if (item.content_type === 'article' && blogHost && internalLinkCount(html, blogHost) === 0 && words > 80) {
      add('no_internal_links','MÉDIA','Nenhum link interno detectado no artigo','Avaliar se existem artigos relacionados que ajudem o leitor a continuar a navegação. Adicionar somente links contextualmente úteis.');
    }

    const titleKey = normalizedTitle(title);
    if (titleKey && (titleGroups.get(titleKey) || []).length > 1) {
      add('duplicate_title','MÉDIA','Título repetido em mais de um conteúdo','Comparar URL, assunto e intenção de busca. Diferenciar títulos quando os conteúdos tiverem propósitos distintos; não excluir nem redirecionar automaticamente.');
    }

    // Additional structural checks. These are source-level signals, not a
    // substitute for rendering the live page in a browser.
    const h1Count = (html.match(/<h1\b[^>]*>/gi) || []).length;
    const headings = [...html.matchAll(/<h([1-6])\b[^>]*>/gi)].map(match => Number(match[1]));
    if (html.trim() && h1Count === 0 && !utilityPage) add('missing_h1','MÉDIA','Nenhum H1 encontrado no HTML sincronizado','Verificar se o título principal está representado por um H1 no conteúdo ou no tema. Não duplicar H1 se o tema já fornece um.');
    if (h1Count > 1) add('multiple_h1','BAIXA','Mais de um H1 encontrado','Revisar a hierarquia para manter um título principal claro; alguns temas podem inserir H1 fora do corpo sincronizado.', [...html.matchAll(/<h1\b[^>]*>[\s\S]*?<\/h1\s*>/gi)].slice(0,5).map(match => ({ detail: 'H1 encontrado', snippet: match[0].slice(0,500) })));
    if (headings.some((level,index)=>index>0 && level-headings[index-1]>1)) {
      add('heading_hierarchy','BAIXA','Possível salto na hierarquia de subtítulos','Revisar a sequência H2/H3/H4 para que a estrutura seja lógica e acessível.');
    }
    // Source-level CSS checks. These are conservative syntax signals; external stylesheets
    // and the rendered cascade still require browser inspection.
    const normalizedHtmlForStyles = html.toLowerCase();
    const styleOpenCount = normalizedHtmlForStyles.split('<style').length - 1;
    const styleCloseCount = normalizedHtmlForStyles.split('</style').length - 1;
    if (styleOpenCount > styleCloseCount) {
      const index = html.toLowerCase().lastIndexOf('<style');
      add('possibly_truncated_style','ALTA','Bloco de CSS possivelmente incompleto','Inspecionar o HTML original: foi detectado um bloco <style> sem fechamento correspondente.', [{ detail: 'Início do bloco de CSS sem fechamento detectado', snippet: html.slice(Math.max(0,index), Math.max(0,index)+500) }]);
    }
    const styleBlocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)];
    for (const block of styleBlocks) {
      const css = block[1]
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '');
      const opens = (css.match(/\{/g) || []).length;
      const closes = (css.match(/\}/g) || []).length;
      if (opens !== closes) {
        add('css_unbalanced_braces','ALTA','CSS com chaves possivelmente desbalanceadas','Conferir as regras do bloco CSS e parear cada chave de abertura com uma chave de fechamento antes de alterar o tema ou o artigo.', [{ detail: 'Trecho do bloco CSS que precisa ser revisado', snippet: block[0].slice(0,700) }]);
        break;
      }
    }

    const normalizedHtmlForScripts = html.toLowerCase();
    const scriptOpenCount = normalizedHtmlForScripts.split('<script').length - 1;
    const scriptCloseCount = normalizedHtmlForScripts.split('</script').length - 1;
    if (scriptOpenCount > scriptCloseCount) {
      const index = html.toLowerCase().lastIndexOf('<script');
      add('possibly_truncated_script','ALTA','Bloco de JavaScript possivelmente incompleto','Inspecionar o HTML original: foram detectadas mais aberturas de script do que fechamentos correspondentes.', [{ detail: 'Início do bloco de script sem fechamento detectado', snippet: html.slice(Math.max(0,index), Math.max(0,index)+500) }]);
    }
    const jsonLdBlocks = [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)];
    for (const block of jsonLdBlocks) {
      try { JSON.parse(block[1].trim()); }
      catch { add('invalid_json_ld','ALTA','JSON-LD com sintaxe inválida','Corrigir o JSON-LD antes de publicar; validar aspas, vírgulas e chaves sem inventar dados estruturados.', [{ detail: 'Bloco JSON-LD inválido', snippet: block[0].slice(0,700) }]); break; }
    }
    if (/<a\b(?![^>]*\bhref\s*=)[^>]*>/i.test(html)) {
      add('anchor_without_href','BAIXA','Link sem atributo href detectado','Verificar se o elemento deveria ser um link funcional ou apenas um botão/elemento visual.');
    }
    if (/<(iframe|video|audio)\b/i.test(html) && !/title\s*=|aria-label\s*=/i.test(html)) {
      add('embedded_media_label','BAIXA','Mídia incorporada pode precisar de identificação acessível','Verificar título ou rótulo acessível em vídeos, áudios e conteúdo incorporado.');
    }

    issues.sort((a,b)=>(priorities[a.priority]??9)-(priorities[b.priority]??9));
    results.push({
      id: item.id,
      contentType: item.content_type,
      title,
      url: item.url || '',
      wordCount: words,
      issueCount: issues.length,
      profileContext,
      issues
    });
  }

  return {
    checked: results.length,
    articles: results.filter(item => item.contentType === 'article').length,
    pages: results.filter(item => item.contentType === 'page').length,
    issueCount: results.reduce((sum,item)=>sum+item.issueCount,0),
    profileContext,
    results
  };
}
