const MAX_THEME_SOURCE_LENGTH = 2_000_000;

function countMatches(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

export function analyzeBloggerThemeXml(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Cole o XML/HTML do tema antes de analisar.');
  if (input.length > MAX_THEME_SOURCE_LENGTH) throw new Error('O tema excede o limite de 2 MB. Cole uma versão menor para inspeção.');
  const source = input;
  const findings = [];
  const add = (category, title, status, detail) => findings.push({ category, title, status, detail });
  const has = pattern => pattern.test(source);
  const counts = {
    bloggerSections: countMatches(source, /<b:section\\b/gi),
    bloggerWidgets: countMatches(source, /<b:widget\\b/gi),
    styleBlocks: countMatches(source, /<style\\b/gi),
    scriptBlocks: countMatches(source, /<script\\b/gi),
    externalScripts: countMatches(source, /<script\\b[^>]*\\bsrc\\s*=/gi),
    mediaQueries: countMatches(source, /@media\\b/gi),
    jsonLdBlocks: countMatches(source, /<script\\b[^>]*type\\s*=\\s*["']application\\/ld\\+json["']/gi),
    images: countMatches(source, /<img\\b/gi),
    imagesWithoutAlt: countMatches(source, /<img\\b(?![^>]*\\balt\\s*=)[^>]*>/gi),
    inlineEventHandlers: countMatches(source, /\\son[a-z]+\\s*=/gi),
    styleAttributes: countMatches(source, /\\sstyle\\s*=/gi),
    duplicateIds: 0
  };

  const checks = [
    { ok: has(/<title\\b[^>]*>[^<]+<\\/title>/i), category: 'Metadados', title: 'Título da página', detail: 'Foi encontrado um elemento title.' , missing: 'Não foi encontrado um título HTML claro.' },
    { ok: has(/<meta\\b[^>]*name\\s*=\\s*["']viewport["']/i), category: 'Responsividade', title: 'Meta viewport', detail: 'O tema declara a configuração viewport para dispositivos móveis.', missing: 'Meta viewport não encontrada; a apresentação em tablets e celulares pode ficar inadequada.' },
    { ok: has(/<meta\\b[^>]*name\\s*=\\s*["']description["']/i), category: 'SEO', title: 'Meta description', detail: 'Foi encontrada uma declaração de meta description.', missing: 'Meta description não encontrada no XML. Confirme se o Blogger a injeta dinamicamente.' },
    { ok: has(/<link\\b[^>]*rel\\s*=\\s*["']canonical["']/i) || has(/data:blog\\.canonicalUrl/i), category: 'SEO', title: 'URL canônica', detail: 'Foi encontrada uma referência de canonical ou data:blog.canonicalUrl.', missing: 'Não foi localizada uma referência de canonical. Verifique a saída publicada antes de concluir que está ausente.' },
    { ok: has(/<b:skin\\b/i), category: 'CSS', title: 'Bloco b:skin do Blogger', detail: 'O bloco de skin do Blogger foi localizado.', missing: 'Bloco b:skin não localizado; confirme se o texto colado é o XML completo do tema.' },
    { ok: counts.bloggerSections > 0, category: 'Gadgets', title: 'Seções do Blogger', detail: counts.bloggerSections + ' elemento(s) b:section encontrado(s).', missing: 'Nenhuma b:section encontrada; confirme se o XML é um tema Blogger completo.' },
    { ok: counts.bloggerWidgets > 0, category: 'Gadgets', title: 'Widgets/gadgets', detail: counts.bloggerWidgets + ' elemento(s) b:widget encontrado(s).', missing: 'Nenhum b:widget encontrado. O tema pode não conter gadgets ou o trecho colado pode estar incompleto.' },
    { ok: counts.mediaQueries > 0, category: 'Responsividade', title: 'Regras CSS responsivas', detail: counts.mediaQueries + ' regra(s) @media encontrada(s).', missing: 'Nenhuma regra @media encontrada. Verifique a responsividade em um teste visual.' },
    { ok: counts.jsonLdBlocks > 0, category: 'Dados estruturados', title: 'JSON-LD', detail: counts.jsonLdBlocks + ' bloco(s) JSON-LD encontrado(s).', missing: 'Nenhum bloco JSON-LD identificado no XML. Dados estruturados podem ser gerados por outro componente.' }
  ];
  for (const check of checks) add(check.category, check.title, check.ok ? 'ok' : (check.category === 'SEO' || check.category === 'Responsividade' ? 'warning' : 'info'), check.ok ? check.detail : check.missing);

  if (has(/<meta\\b[^>]*name\\s*=\\s*["']robots["'][^>]*content\\s*=\\s*["'][^"']*noindex/i)) {
    add('SEO', 'Diretiva noindex', 'warning', 'Foi encontrada uma meta robots com noindex. Confirme se é intencional para todas as páginas que usam este tema.');
  }
  if (has(/@import\\s/i)) add('CSS', 'CSS @import', 'warning', 'Foi encontrado @import. Isso pode atrasar a descoberta de folhas de estilo e deve ser revisado.');
  else add('CSS', 'Importações CSS', 'ok', 'Nenhuma regra @import foi detectada.');
  if (has(/https?:\\/\\//i) && has(/(?:src|href)\\s*=\\s*["']http:\\/\\//i)) add('Segurança', 'Recursos HTTP', 'warning', 'Há referências explícitas a recursos HTTP não criptografados. Prefira HTTPS.');
  if (has(/\\b(?:eval\\s*\\(|new\\s+Function\\s*\\(|document\\.write\\s*\\()/i)) add('JavaScript', 'Execução dinâmica/document.write', 'warning', 'Foi encontrado eval, new Function ou document.write. Revise a necessidade e a origem do código.');
  if (has(/\\bhref\\s*=\\s*["']\\s*javascript:/i)) add('Segurança', 'URL javascript:', 'warning', 'Foi encontrado um link javascript:. Revise e substitua por um manipulador seguro quando apropriado.');
  if (counts.inlineEventHandlers > 0) add('JavaScript', 'Manipuladores inline', 'warning', counts.inlineEventHandlers + ' atributo(s) de evento inline encontrado(s), como onclick. Revise CSP, acessibilidade e manutenção.');
  if (counts.styleAttributes > 0) add('CSS', 'Estilos inline', 'info', counts.styleAttributes + ' atributo(s) style encontrado(s). Considere consolidar estilos repetidos no CSS do tema.');
  if (counts.imagesWithoutAlt > 0) add('Acessibilidade', 'Imagens sem ALT', 'warning', counts.imagesWithoutAlt + ' tag(s) img sem atributo alt identificada(s). Confira se são imagens informativas ou decorativas.');
  else if (counts.images > 0) add('Acessibilidade', 'Texto alternativo das imagens', 'ok', 'As tags img identificadas incluem atributo alt.');
  if (counts.externalScripts > 0) add('JavaScript', 'Scripts externos', 'info', counts.externalScripts + ' script(s) com src encontrado(s). Confirme a origem, necessidade e impacto de desempenho.');
  if (has(/<link\\b[^>]*rel\\s*=\\s*["']preconnect["']/i) || has(/<link\\b[^>]*rel\\s*=\\s*["']preload["']/i)) add('Desempenho', 'Preconnect/preload', 'ok', 'Foram encontradas dicas de carregamento antecipado.');
  else add('Desempenho', 'Preconnect/preload', 'info', 'Nenhuma dica preconnect/preload foi detectada no XML.');

  const ids = [...source.matchAll(/\\bid\\s*=\\s*["']([^"']+)["']/gi)].map(match => match[1]);
  counts.duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index).length;
  if (counts.duplicateIds > 0) add('HTML', 'IDs repetidos', 'warning', counts.duplicateIds + ' ocorrência(s) de ID repetido(s) foram identificadas. Confirme se não são duplicações legítimas em trechos condicionais.');
  else add('HTML', 'IDs duplicados', 'ok', 'Nenhum ID repetido foi detectado por inspeção textual.');

  add('Escopo', 'Execução e envio', 'ok', 'O XML foi tratado somente como texto local. Nenhum script foi executado, nenhum dado foi enviado e nenhuma alteração foi feita no Blogger.');
  const warnings = findings.filter(item => item.status === 'warning').length;
  const infos = findings.filter(item => item.status === 'info').length;
  const passed = findings.filter(item => item.status === 'ok').length;
  return { counts, findings, summary: { warnings, infos, passed, total: findings.length } };
}

if (typeof document !== 'undefined') {
  const input = document.getElementById('themeXmlInput');
  const status = document.getElementById('themeAuditStatus');
  const summary = document.getElementById('themeAuditSummary');
  const list = document.getElementById('themeAuditFindings');
  const run = document.getElementById('runThemeAudit');
  const clear = document.getElementById('clearThemeAudit');

  run?.addEventListener('click', () => {
    try {
      const report = analyzeBloggerThemeXml(input?.value || '');
      summary.textContent = report.summary.warnings + ' alertas · ' + report.summary.infos + ' observações · ' + report.summary.passed + ' verificações positivas.';
      summary.hidden = false;
      list.replaceChildren();
      for (const finding of report.findings) {
        const item = document.createElement('li');
        item.className = finding.status;
        const heading = document.createElement('strong');
        heading.textContent = finding.category + ' — ' + finding.title + ': ';
        const detail = document.createElement('span');
        detail.textContent = finding.detail;
        item.append(heading, detail);
        list.append(item);
      }
      status.textContent = 'Inspeção concluída localmente. Os resultados são indícios para revisão manual, não uma confirmação do tema publicado.';
    } catch (error) {
      summary.hidden = true;
      list.replaceChildren();
      status.textContent = error.message;
    }
  });

  clear?.addEventListener('click', () => {
    if (input) input.value = '';
    summary.hidden = true;
    list.replaceChildren();
    status.textContent = 'Campo limpo. Nenhum conteúdo foi enviado ou armazenado.';
  });
}
