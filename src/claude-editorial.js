const ALLOWED_TAGS = new Set(['p','h2','h3','h4','ul','ol','li','strong','em','b','i','blockquote','a','table','thead','tbody','tr','th','td','br','hr']);
const BLOCKED_TAG = /<\\/?([a-z][a-z0-9:-]*)\\b[^>]*>/gi;
const DANGEROUS_ATTRIBUTE = /\\s(?:on[a-z]+|style|srcdoc|formaction|src)\\s*=/i;
const UNSAFE_URL = /(?:href)\\s*=\\s*["']?\\s*(?:javascript:|data:|vbscript:)/i;

function cleanText(value, max = 4000) {
  return String(value ?? '').replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]/g, '').trim().slice(0, max);
}

export function normalizeEditorialSources(input = []) {
  if (!Array.isArray(input)) throw new Error('sources_must_be_array');
  if (input.length > 20) throw new Error('too_many_sources');
  return input.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('invalid_source_' + index);
    const title = cleanText(item.title, 300);
    const publisher = cleanText(item.publisher, 200);
    const rawUrl = cleanText(item.url, 1500);
    if (!title || !publisher || !rawUrl) throw new Error('incomplete_source_' + index);
    let parsed;
    try { parsed = new URL(rawUrl); } catch { throw new Error('invalid_source_url_' + index); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('unsafe_source_url_' + index);
    const publishedAt = item.published_at == null || item.published_at === ''
      ? null : cleanText(item.published_at, 30);
    if (publishedAt && !/^\\d{4}-\\d{2}-\\d{2}$/.test(publishedAt)) throw new Error('invalid_source_date_' + index);
    return { title, publisher, url: parsed.toString(), published_at: publishedAt };
  });
}

export function buildClaudeEditorialPackage({ topic, contentType = 'article', targetBlog = null, blogs = [], brief, sources = [] }) {
  const normalizedTopic = cleanText(topic, 500);
  if (!normalizedTopic) throw new Error('topic_required');
  if (!['article', 'page'].includes(contentType)) throw new Error('invalid_content_type');
  const normalizedSources = normalizeEditorialSources(sources);
  const related = Array.isArray(brief?.relevant_documents) ? brief.relevant_documents : [];
  const conflicts = Array.isArray(brief?.cannibalization_findings) ? brief.cannibalization_findings : [];
  const blogCoverage = blogs.map(blog => {
    const documents = related.filter(item => String(item.blog_id) === String(blog.id));
    const relevance = documents.reduce((sum, item) => sum + Number(item.score || 0), 0);
    return {
      blog_name: cleanText(blog.name, 150), blog_url: cleanText(blog.url, 500),
      related_documents: documents.length, topical_relevance_score: relevance
    };
  });
  const recommended = targetBlog || (related.length
    ? blogs.map(blog => ({
        ...blog,
        relevance: related.filter(item => String(item.blog_id) === String(blog.id))
          .reduce((sum, item) => sum + Number(item.score || 0), 0)
      })).filter(blog => blog.relevance > 0)
        .sort((a, b) => b.relevance - a.relevance)[0] || null
    : null);
  const editorialBrief = {
    topic: normalizedTopic,
    content_type: contentType,
    recommended_blog: recommended ? {
      name: cleanText(recommended.name, 150), url: cleanText(recommended.url, 500),
      reason: targetBlog ? 'Destino selecionado explicitamente pelo usuário.' : 'Blog com maior relevância temática entre os conteúdos encontrados; revisar risco de canibalização antes de criar nova URL.'
    } : null,
    blog_coverage: blogCoverage,
    related_documents: related.map(item => ({
      blog_name: cleanText(item.blog_name, 150), type: item.document_type,
      title: cleanText(item.title, 300), url: cleanText(item.url, 1000),
      matched_terms: Array.isArray(item.matched_terms) ? item.matched_terms.map(term => cleanText(term, 80)).slice(0, 30) : [],
      excerpt: cleanText(item.excerpt, 500), similarity_score: item.score
    })),
    cannibalization_findings: conflicts,
    occupied_topics: Array.isArray(brief?.occupied_topics) ? brief.occupied_topics : [],
    external_sources: normalizedSources
  };
  const prompt = [
    '# Briefing editorial — escrever conteúdo para Blogger',
    'Você é responsável exclusivamente pela redação. Não edite tema, HTML estrutural, CSS, JavaScript, scripts ou infraestrutura.',
    'Use apenas fatos sustentados pelas fontes abaixo. Não invente números, datas, taxas, citações ou URLs.',
    'Analise os conteúdos relacionados e escolha um ângulo que não repita a intenção de busca já atendida. Se não houver diferenciação suficiente, recomende atualizar o conteúdo existente em vez de criar outra URL.',
    'Não trate a pontuação de similaridade como volume de busca, visualizações ou prova de desempenho.',
    'Se não houver fontes externas, não invente referências; liste os fatos que precisam de pesquisa.',
    'Entregue somente JSON válido conforme o contrato: content_type, title, meta_description, slug_suggestion, excerpt, sections[{id,heading,body_html}], faq[{question,answer_html}], conclusion, sources[{title,publisher,url,published_at}], internal_link_suggestions[{url,anchor_text,reason}], editorial_notes[].',
    'Use apenas HTML semântico nos campos body_html/answer_html/conclusion. Não inclua tags de documento, CSS, atributos de evento, scripts, iframes ou formulários.',
    'BRIEFING JSON:',
    JSON.stringify(editorialBrief, null, 2)
  ].join('\\n\\n');
  return { ...editorialBrief, prompt_for_claude: prompt, copy_only_this_to_claude: true };
}

function containsBlockedMarkup(html) {
  const tags = [...String(html).matchAll(BLOCKED_TAG)].map(match => match[1].toLowerCase());
  return tags.some(tag => !ALLOWED_TAGS.has(tag));
}

export function validateClaudeEditorialResponse(input) {
  let value;
  try { value = typeof input === 'string' ? JSON.parse(input) : input; }
  catch { return { valid: false, errors: ['invalid_json'], content: null }; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { valid: false, errors: ['object_required'], content: null };
  const errors = [];
  if (!['article', 'page'].includes(value.content_type)) errors.push('invalid_content_type');
  for (const key of ['title','meta_description','slug_suggestion','excerpt']) {
    if (typeof value[key] !== 'string' || !value[key].trim()) errors.push('missing_' + key);
    else if (value[key].length > (key === 'title' ? 300 : 2000)) errors.push('oversized_' + key);
  }
  if (!Array.isArray(value.sections) || !value.sections.length || value.sections.length > 60) errors.push('sections_required_or_too_many');
  if (value.faq !== undefined && !Array.isArray(value.faq)) errors.push('invalid_faq');
  if (Array.isArray(value.faq) && value.faq.length > 30) errors.push('too_many_faq_items');
  const htmlFields = [];
  for (const [index, section] of (Array.isArray(value.sections) ? value.sections : []).entries()) {
    if (!section || typeof section.id !== 'string' || typeof section.heading !== 'string' || typeof section.body_html !== 'string') {
      errors.push('invalid_section_' + index); continue;
    }
    htmlFields.push(section.body_html);
  }
  for (const [index, item] of (Array.isArray(value.faq) ? value.faq : []).entries()) {
    if (!item || typeof item.question !== 'string' || typeof item.answer_html !== 'string') errors.push('invalid_faq_' + index);
    else htmlFields.push(item.answer_html);
  }
  if (typeof value.conclusion === 'string') htmlFields.push(value.conclusion);
  if (htmlFields.some(html => containsBlockedMarkup(html) || DANGEROUS_ATTRIBUTE.test(html) || UNSAFE_URL.test(html))) errors.push('unsafe_html');
  if (value.sources !== undefined) {
    try { normalizeEditorialSources(value.sources); } catch { errors.push('invalid_sources'); }
  }
  if (value.internal_link_suggestions !== undefined && !Array.isArray(value.internal_link_suggestions)) errors.push('invalid_internal_links');
  if (Array.isArray(value.internal_link_suggestions) && value.internal_link_suggestions.length > 100) errors.push('too_many_internal_links');
  return { valid: errors.length === 0, errors: [...new Set(errors)], content: errors.length ? null : value };
}
