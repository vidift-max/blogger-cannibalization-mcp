const ALLOWED_TAGS = new Set(['p','h2','h3','h4','ul','ol','li','strong','em','b','i','blockquote','a','table','thead','tbody','tr','th','td','br','hr']);
const BLOCKED_TAG = /<(?!\\/?(?:p|h2|h3|h4|ul|ol|li|strong|em|b|i|blockquote|a|table|thead|tbody|tr|th|td|br|hr)\\b)[a-z][^>]*>/i;
const DANGEROUS_ATTRIBUTE = /\\s(?:on[a-z]+|style|srcdoc)\\s*=/i;
const UNSAFE_URL = /(?:href|src)\\s*=\\s*["']?\\s*(?:javascript:|data:|vbscript:)/i;

function cleanText(value, max = 4000) {
  return String(value ?? '').replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]/g, '').trim().slice(0, max);
}

export function buildClaudeEditorialPackage({ topic, contentType = 'article', targetBlog = null, blogs = [], brief, sources = [] }) {
  const normalizedTopic = cleanText(topic, 500);
  if (!normalizedTopic) throw new Error('topic_required');
  if (!['article', 'page'].includes(contentType)) throw new Error('invalid_content_type');
  const related = Array.isArray(brief?.relevant_documents) ? brief.relevant_documents : [];
  const conflicts = Array.isArray(brief?.cannibalization_findings) ? brief.cannibalization_findings : [];
  const blogCoverage = blogs.map(blog => {
    const documents = related.filter(item => String(item.blog_id) === String(blog.id));
    return { blog_name: cleanText(blog.name, 150), blog_url: cleanText(blog.url, 500), related_documents: documents.length };
  });
  const recommended = targetBlog || blogs
    .map(blog => ({ ...blog, score: related.filter(item => String(item.blog_id) === String(blog.id)).reduce((sum, item) => sum + Number(item.score || 0), 0) }))
    .sort((a, b) => a.score - b.score)[0] || null;
  const editorialBrief = {
    topic: normalizedTopic,
    content_type: contentType,
    recommended_blog: recommended ? { name: cleanText(recommended.name, 150), url: cleanText(recommended.url, 500) } : null,
    blog_coverage: blogCoverage,
    related_documents: related.map(item => ({
      blog_name: cleanText(item.blog_name, 150), type: item.document_type,
      title: cleanText(item.title, 300), url: cleanText(item.url, 1000),
      matched_terms: item.matched_terms || [], excerpt: cleanText(item.excerpt, 500),
      similarity_score: item.score
    })),
    cannibalization_findings: conflicts,
    occupied_topics: brief?.occupied_topics || [],
    external_sources: sources
  };
  const prompt = [
    '# Briefing editorial — escrever conteúdo para Blogger',
    'Você é responsável exclusivamente pela redação. Não edite tema, HTML estrutural, CSS, JavaScript, scripts ou infraestrutura.',
    'Use apenas fatos sustentados pelas fontes abaixo. Não invente números, datas, taxas, citações ou URLs.',
    'Analise os conteúdos relacionados e escolha um ângulo que não repita a intenção de busca já atendida. Se não houver diferenciação suficiente, sinalize e não force um novo artigo.',
    'Entregue somente JSON válido conforme o contrato: content_type, title, meta_description, slug_suggestion, excerpt, sections[{id,heading,body_html}], faq[{question,answer_html}], conclusion, sources[{title,publisher,url,published_at}], internal_link_suggestions[{url,anchor_text,reason}], editorial_notes[].',
    'Use apenas HTML semântico nos campos body_html/answer_html/conclusion. Não inclua tags de documento, CSS, atributos de evento, scripts, iframes ou formulários.',
    'BRIEFING JSON:',
    JSON.stringify(editorialBrief, null, 2)
  ].join('\\n\\n');
  return { ...editorialBrief, prompt_for_claude: prompt, copy_only_this_to_claude: true };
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
  }
  if (!Array.isArray(value.sections) || !value.sections.length) errors.push('sections_required');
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
  for (const html of htmlFields) {
    if (BLOCKED_TAG.test(html) || DANGEROUS_ATTRIBUTE.test(html) || UNSAFE_URL.test(html)) {
      errors.push('unsafe_html'); break;
    }
  }
  if (value.sources !== undefined && !Array.isArray(value.sources)) errors.push('invalid_sources');
  if (value.internal_link_suggestions !== undefined && !Array.isArray(value.internal_link_suggestions)) errors.push('invalid_internal_links');
  return { valid: errors.length === 0, errors: [...new Set(errors)], content: errors.length ? null : value };
}
