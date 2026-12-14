const MAX_THEME_SOURCE_LENGTH = 2_000_000;

function countMatches(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

function readXmlAttributes(source) {
  const attributes = {};
  for (const match of String(source || '').matchAll(/([:\w-]+)\s*=\s*(["'])(.*?)\2/gs)) {
    attributes[match[1].toLowerCase()] = match[3];
  }
  return attributes;
}

export function extractBloggerLayoutArchitecture(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('XML do tema ausente.');
  if (input.length > MAX_THEME_SOURCE_LENGTH) throw new Error('O tema excede o limite de 2 MB.');
  const sections = [];
  const widgets = [];
  const sectionPattern = /<b:section\b([^>]*?)(?:\/\s*>|>([\s\S]*?)<\/b:section\s*>)/gi;
  for (const match of input.matchAll(sectionPattern)) {
    const attrs = readXmlAttributes(match[1]);
    const section = {
      id: attrs.id || 'sem-id',
      name: attrs.name || attrs.id || 'Seção sem nome',
      className: attrs.class || '',
      maxWidgets: attrs.maxwidgets || 'sem limite declarado',
      showAddElement: attrs.showaddelement || 'padrão do tema',
      growth: attrs.growth || 'padrão do tema',
      widgets: []
    };
    const body = match[2] || '';
    for (const widgetMatch of body.matchAll(/<b:widget\b([^>]*?)(?:\/\s*>|>)/gi)) {
      const widgetAttrs = readXmlAttributes(widgetMatch[1]);
      const widget = {
        id: widgetAttrs.id || 'sem-id',
        type: widgetAttrs.type || 'tipo não declarado',
        title: widgetAttrs.title || widgetAttrs.type || 'Gadget sem título',
        locked: widgetAttrs.locked || 'false/padrão',
        visible: widgetAttrs.visible || 'true/padrão',
        mobile: widgetAttrs.mobile || 'padrão'
      };
      section.widgets.push(widget);
      widgets.push({ ...widget, sectionId: section.id, sectionName: section.name });
    }
    sections.push(section);
  }
  const rootAttributes = readXmlAttributes((input.match(/<html\b([^>]*)>/i) || [,''])[1]);
  const version = {
    templateUrl: rootAttributes['b:templateurl'] || '',
    templateVersion: rootAttributes['b:templateversion'] || '',
    layoutsVersion: rootAttributes['b:layoutsversion'] || '',
    defaultWidgetVersion: rootAttributes['b:defaultwidgetversion'] || '',
    version: rootAttributes['b:version'] || ''
  };
  const knownFamilies = ['Emporio','Essential','Contempo','Soho','Notable','Simple','Picture Window','Awesome Inc.','Watermark','Ethereal','Travel','Dynamic Views'];
  const lower = input.toLowerCase();
  const matches = knownFamilies.filter(name => lower.includes(name.toLowerCase()));
  return { sections, widgets, version, familyCandidates: matches, totalSections: sections.length, totalWidgets: widgets.length };
}

export function classifyLayoutSection(section) {
  const source = [section.id, section.name, section.className].join(' ').toLowerCase();
  if (/(header|cabec|topo|top-banner)/.test(source)) return 'header';
  if (/(nav|menu|navigation|navega)/.test(source)) return 'navigation';
  if (/(footer|rodap|bottom)/.test(source)) return 'footer';
  if (/(sidebar|side-bar|aside|lateral)/.test(source)) return 'sidebar';
  if (/(main|content|conteudo|blog|post)/.test(source)) return 'main';
  return 'other';
}

export function sectionCanAcceptGadget(section) {
  const add = String(section.showAddElement || '').toLowerCase();
  if (!['yes', 'true'].includes(add)) return false;
  const max = Number(section.maxWidgets);
  return !Number.isFinite(max) || max <= 0 || section.widgets.length < max;
}

export function findCompatibleGadgetSection(sections, preferredRole) {
  if (!Array.isArray(sections) || !preferredRole) return null;
  return sections.find(section =>
    classifyLayoutSection(section) === preferredRole && sectionCanAcceptGadget(section)
  ) || null;
}

export function gadgetPlanForCategory(category) {
  const plans = {
    'Finanças': [
      ['Pesquisa do blog', 'BlogSearch', 'sidebar'],
      ['Etiquetas e categorias', 'Label', 'sidebar'],
      ['Artigos populares', 'PopularPosts', 'sidebar'],
      ['Aviso editorial ou transparência', 'HTML', 'footer']
    ],
    'Games': [
      ['Pesquisa de jogos e guias', 'BlogSearch', 'sidebar'],
      ['Categorias de jogos', 'Label', 'sidebar'],
      ['Guias populares', 'PopularPosts', 'sidebar'],
      ['Conteúdo em destaque', 'FeaturedPost', 'main']
    ],
    'Marketing': [
      ['Pesquisa do blog', 'BlogSearch', 'sidebar'],
      ['Categorias de conteúdo', 'Label', 'sidebar'],
      ['Artigos populares', 'PopularPosts', 'sidebar'],
      ['Chamada ou recurso próprio', 'HTML', 'footer']
    ],
    'Viagens': [
      ['Pesquisa de destinos', 'BlogSearch', 'sidebar'],
      ['Categorias de destinos', 'Label', 'sidebar'],
      ['Destino em destaque', 'FeaturedPost', 'main'],
      ['Guias populares', 'PopularPosts', 'sidebar']
    ]
,    'Saúde e bem-estar': [
      ['Pesquisa de saúde e bem-estar', 'BlogSearch', 'sidebar'],
      ['Temas e categorias', 'Label', 'sidebar'],
      ['Guias mais consultados', 'PopularPosts', 'sidebar'],
      ['Aviso editorial e fontes', 'HTML', 'footer']
    ],
    'Educação': [
      ['Pesquisa de conteúdos educativos', 'BlogSearch', 'sidebar'],
      ['Disciplinas e categorias', 'Label', 'sidebar'],
      ['Guia em destaque', 'FeaturedPost', 'main'],
      ['Materiais populares', 'PopularPosts', 'sidebar']
    ],
    'Tecnologia': [
      ['Pesquisa de tecnologia', 'BlogSearch', 'sidebar'],
      ['Categorias tecnológicas', 'Label', 'sidebar'],
      ['Análises populares', 'PopularPosts', 'sidebar'],
      ['Avisos e recursos', 'HTML', 'footer']
    ]
  };
  return plans[category] || [
    ['Pesquisa do blog', 'BlogSearch', 'sidebar'],
    ['Etiquetas e categorias', 'Label', 'sidebar'],
    ['Conteúdo popular', 'PopularPosts', 'sidebar']
  ];
}

function renderLayoutMap(architecture) {
  const root = document.getElementById('themeLayoutMap');
  if (!root) return;
  root.replaceChildren();
  const heading = document.createElement('h3');
  heading.textContent = 'Mapa visual das áreas encontradas';
  root.append(heading);
  const note = document.createElement('p');
  note.className = 'theme-architecture-note';
  note.textContent = 'Mapa estrutural inferido pelos IDs, nomes e classes do XML. A posição visual publicada pode variar conforme o CSS do tema; confirme no Blogger antes de mover qualquer Gadget.';
  root.append(note);
  const grid = document.createElement('div');
  grid.className = 'theme-layout-map-grid';
  for (const section of architecture.sections) {
    const role = classifyLayoutSection(section);
    const zone = document.createElement('section');
    zone.className = 'theme-layout-zone';
    zone.dataset.role = role;
    const title = document.createElement('strong');
    title.textContent = section.name + ' · ' + section.id;
    const details = document.createElement('p');
    details.textContent = section.widgets.length + ' Gadget(s) · Adicionar: ' + section.showAddElement + ' · Crescimento: ' + section.growth;
    zone.append(title, details);
    grid.append(zone);
  }
  root.append(grid);
}

function renderGadgetRecommendations(architecture) {
  const root = document.getElementById('themeGadgetRecommendations');
  if (!root) return;
  root.replaceChildren();
  const category = document.getElementById('blogEditorialCategory')?.value || '';
  const heading = document.createElement('h3');
  heading.textContent = 'Sugestões de Gadgets por categoria';
  root.append(heading);
  if (!category) {
    const note = document.createElement('p');
    note.textContent = 'Confirme a categoria editorial do blog para receber sugestões específicas.';
    root.append(note);
    return;
  }
  const card = document.createElement('section');
  card.className = 'theme-gadget-recommendations';
  const title = document.createElement('strong');
  title.textContent = 'Categoria: ' + category;
  card.append(title);
  const note = document.createElement('p');
  note.textContent = 'Sugestões preliminares. Só indicamos uma seção como candidata quando o XML declara showaddelement="yes" e há capacidade aparente. A instalação continua manual e deve ser conferida no Blogger.';
  card.append(note);
  const list = document.createElement('ul');
  const existing = new Set(architecture.widgets.map(widget => String(widget.type || '').toLowerCase()));
  for (const [label, type, preferredRole] of gadgetPlanForCategory(category)) {
    const item = document.createElement('li');
    const existingWidget = architecture.widgets.find(widget => String(widget.type || '').toLowerCase() === type.toLowerCase());
    const target = findCompatibleGadgetSection(architecture.sections, preferredRole);
    const summary = document.createElement('span');
    if (existing.has(type.toLowerCase())) {
      summary.textContent = label + ' (' + type + '): já existe no Layout; revisar a configuração atual em vez de duplicar.';
    } else {
      summary.textContent = label + ' (' + type + '): ' + (target
        ? 'seção candidata "' + target.name + '" (' + target.id + '). Confirme a capacidade e a posição no Blogger.'
        : 'nenhuma seção declara espaço de adição disponível. Não instalar até revisar o Layout no Blogger.');
    }
    const help = document.createElement('button');
    help.type = 'button';
    help.className = 'button secondary';
    help.textContent = 'Copiar prompt deste Gadget para ChatGPT';
    help.addEventListener('click', async () => {
      const sectionContext = (target ? [target] : architecture.sections).map(section => ({
        id: section.id, name: section.name, className: section.className,
        maxWidgets: section.maxWidgets, showAddElement: section.showAddElement,
        growth: section.growth, widgets: section.widgets.map(widget => ({
          id: widget.id, type: widget.type, title: widget.title,
          locked: widget.locked, visible: widget.visible, mobile: widget.mobile
        }))
      }));
      const prompt = [
        'Ajude a configurar um Gadget específico em um blog Blogger, em português e passo a passo para tablet Android.',
        'Categoria editorial confirmada: ' + category + '.',
        'Gadget em análise: ' + label + ' (tipo Blogger: ' + type + ').',
        existingWidget ? 'Já existe um Gadget desse tipo: ' + JSON.stringify(existingWidget) + '. Não recomende duplicá-lo; explique como revisar a configuração existente.' : 'O XML não mostra um Gadget desse tipo. Não presuma que seja seguro instalar sem confirmar a seção.',
        target ? 'Seção candidata: ' + target.name + ' (ID ' + target.id + ').' : 'Nenhuma seção com showaddelement="yes" e capacidade aparente foi encontrada; proponha apenas verificações, não instalação.',
        'Dados estruturais extraídos do XML: ' + JSON.stringify(sectionContext),
        'Explique onde tocar no Blogger, qual opção escolher, quais campos preencher e como confirmar o resultado. Respeite showaddelement, maxwidgets, growth, locked e visible. Não invente controles que não aparecem na interface. Não mande substituir o tema inteiro nem remover Gadgets sem verificar dependências. Se faltarem dados, faça uma pergunta objetiva.'
      ].join('\n\n');
      try {
        await navigator.clipboard.writeText(prompt);
        help.textContent = 'Prompt copiado';
      } catch {
        help.textContent = 'Não foi possível copiar';
      }
    });
    item.append(summary, document.createTextNode(' '), help);
    list.append(item);
  }
  card.append(list);
  root.append(card);
}

export function analyzeBloggerThemeXml(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Cole o XML/HTML do tema antes de analisar.');
  if (input.length > MAX_THEME_SOURCE_LENGTH) throw new Error('O tema excede o limite de 2 MB. Cole uma versão menor para inspeção.');
  const source = input;
  const architecture = extractBloggerLayoutArchitecture(source);
  const findings = [];
  const add = (category, title, status, detail) => findings.push({ category, title, status, detail });
  const has = pattern => pattern.test(source);
  const counts = {
    bloggerSections: countMatches(source, /<b:section\b/gi),
    bloggerWidgets: countMatches(source, /<b:widget\b/gi),
    styleBlocks: countMatches(source, /<style\b/gi),
    scriptBlocks: countMatches(source, /<script\b/gi),
    externalScripts: countMatches(source, /<script\b[^>]*\bsrc\s*=/gi),
    mediaQueries: countMatches(source, /@media\b/gi),
    jsonLdBlocks: countMatches(source, /<script\b[^>]*type\s*=\s*["']application\/ld\+json["']/gi),
    images: countMatches(source, /<img\b/gi),
    imagesWithoutAlt: countMatches(source, /<img\b(?![^>]*\balt\s*=)[^>]*>/gi),
    inlineEventHandlers: countMatches(source, /\son[a-z]+\s*=/gi),
    styleAttributes: countMatches(source, /\sstyle\s*=/gi),
    duplicateIds: 0
  };

  const checks = [
    { ok: has(/<title\b[^>]*>[^<]+<\/title>/i), category: 'Metadados', title: 'Título da página', detail: 'Foi encontrado um elemento title.', missing: 'Não foi encontrado um título HTML claro.' },
    { ok: has(/<meta\b[^>]*name\s*=\s*["']viewport["']/i), category: 'Responsividade', title: 'Meta viewport', detail: 'O tema declara a configuração viewport para dispositivos móveis.', missing: 'Meta viewport não encontrada; a apresentação em tablets e celulares pode ficar inadequada.' },
    { ok: has(/<meta\b[^>]*name\s*=\s*["']description["']/i), category: 'SEO', title: 'Meta description', detail: 'Foi encontrada uma declaração de meta description.', missing: 'Meta description não encontrada no XML. Confirme se o Blogger a injeta dinamicamente.' },
    { ok: has(/<link\b[^>]*rel\s*=\s*["']canonical["']/i) || has(/data:blog\.canonicalUrl/i), category: 'SEO', title: 'URL canônica', detail: 'Foi encontrada uma referência de canonical ou data:blog.canonicalUrl.', missing: 'Não foi localizada uma referência de canonical. Verifique a saída publicada antes de concluir que está ausente.' },
    { ok: has(/<b:skin\b/i), category: 'CSS', title: 'Bloco b:skin do Blogger', detail: 'O bloco de skin do Blogger foi localizado.', missing: 'Bloco b:skin não localizado; confirme se o XML é o tema completo.' },
    { ok: counts.bloggerSections > 0, category: 'Gadgets', title: 'Seções do Blogger', detail: counts.bloggerSections + ' elemento(s) b:section encontrado(s).', missing: 'Nenhuma b:section encontrada; confirme se o XML é um tema Blogger completo.' },
    { ok: counts.bloggerWidgets > 0, category: 'Gadgets', title: 'Widgets/gadgets', detail: counts.bloggerWidgets + ' elemento(s) b:widget encontrado(s).', missing: 'Nenhum b:widget encontrado. O tema pode não conter gadgets ou o trecho colado pode estar incompleto.' },
    { ok: counts.mediaQueries > 0, category: 'Responsividade', title: 'Regras CSS responsivas', detail: counts.mediaQueries + ' regra(s) @media encontrada(s).', missing: 'Nenhuma regra @media encontrada. Verifique a responsividade em um teste visual.' },
    { ok: counts.jsonLdBlocks > 0, category: 'Dados estruturados', title: 'JSON-LD', detail: counts.jsonLdBlocks + ' bloco(s) JSON-LD encontrado(s).', missing: 'Nenhum bloco JSON-LD identificado no XML. Dados estruturados podem ser gerados por outro componente.' }
  ];
  for (const check of checks) add(check.category, check.title, check.ok ? 'ok' : (check.category === 'SEO' || check.category === 'Responsividade' ? 'warning' : 'info'), check.ok ? check.detail : check.missing);

  if (has(/<meta\b[^>]*name\s*=\s*["']robots["'][^>]*content\s*=\s*["'][^"']*noindex/i)) {
    add('SEO', 'Diretiva noindex', 'warning', 'Foi encontrada uma meta robots com noindex. Confirme se é intencional para todas as páginas que usam este tema.');
  }
  if (has(/@import\s/i)) add('CSS', 'CSS @import', 'warning', 'Foi encontrado @import. Isso pode atrasar a descoberta de folhas de estilo e deve ser revisado.');
  else add('CSS', 'Importações CSS', 'ok', 'Nenhuma regra @import foi detectada.');
  if (has(/(?:src|href)\s*=\s*["']http:\/\//i)) add('Segurança', 'Recursos HTTP', 'warning', 'Há referências explícitas a recursos HTTP não criptografados. Prefira HTTPS.');
  if (has(/\b(?:eval\s*\(|new\s+Function\s*\(|document\.write\s*\()/i)) add('JavaScript', 'Execução dinâmica/document.write', 'warning', 'Foi encontrado eval, new Function ou document.write. Revise a necessidade e a origem do código.');
  if (has(/\bhref\s*=\s*["']\s*javascript:/i)) add('Segurança', 'URL javascript:', 'warning', 'Foi encontrado um link javascript:. Revise e substitua por um manipulador seguro quando apropriado.');
  if (counts.inlineEventHandlers > 0) add('JavaScript', 'Manipuladores inline', 'warning', counts.inlineEventHandlers + ' atributo(s) de evento inline encontrado(s), como onclick. Revise CSP, acessibilidade e manutenção.');
  if (counts.styleAttributes > 0) add('CSS', 'Estilos inline', 'info', counts.styleAttributes + ' atributo(s) style encontrado(s). Considere consolidar estilos repetidos no CSS do tema.');
  if (counts.imagesWithoutAlt > 0) add('Acessibilidade', 'Imagens sem ALT', 'warning', counts.imagesWithoutAlt + ' tag(s) img sem atributo alt identificada(s). Confira se são imagens informativas ou decorativas.');
  else if (counts.images > 0) add('Acessibilidade', 'Texto alternativo das imagens', 'ok', 'As tags img identificadas incluem atributo alt.');
  if (counts.externalScripts > 0) add('JavaScript', 'Scripts externos', 'info', counts.externalScripts + ' script(s) com src encontrado(s). Confirme a origem, necessidade e impacto de desempenho.');
  if (has(/<link\b[^>]*rel\s*=\s*["'](?:preconnect|preload)["']/i)) add('Desempenho', 'Preconnect/preload', 'ok', 'Foram encontradas dicas de carregamento antecipado.');
  else add('Desempenho', 'Preconnect/preload', 'info', 'Nenhuma dica preconnect/preload foi detectada no XML.');

  const ids = [...source.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]);
  counts.duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index).length;
  if (counts.duplicateIds > 0) add('HTML', 'IDs repetidos', 'warning', counts.duplicateIds + ' ocorrência(s) de ID repetido(s) foram identificadas. Confirme se não são duplicações legítimas em trechos condicionais.');
  else add('HTML', 'IDs duplicados', 'ok', 'Nenhum ID repetido foi detectado por inspeção textual.');

  add('Escopo', 'Execução e envio', 'ok', 'Nenhum script foi executado: o analisador trata o XML somente como texto. O arquivo só é enviado pelo fluxo autenticado para armazenamento criptografado por usuário/blog; nenhuma alteração é feita no Blogger.');
  const warnings = findings.filter(item => item.status === 'warning').length;
  const infos = findings.filter(item => item.status === 'info').length;
  const passed = findings.filter(item => item.status === 'ok').length;
  return { counts, findings, architecture, summary: { warnings, infos, passed, total: findings.length } };
}

if (typeof document !== 'undefined') {
  const input = document.getElementById('themeXmlInput');
  const status = document.getElementById('themeAuditStatus');
  const summary = document.getElementById('themeAuditSummary');
  const list = document.getElementById('themeAuditFindings');
  const run = document.getElementById('runThemeAudit');
  const clear = document.getElementById('clearThemeAudit');
  const categorySelect = document.getElementById('blogEditorialCategory');
  let currentArchitecture = null;

  categorySelect?.addEventListener('change', () => {
    if (currentArchitecture) renderGadgetRecommendations(currentArchitecture);
  });

  run?.addEventListener('click', () => {
    try {
      const report = analyzeBloggerThemeXml(input?.value || '');
      summary.textContent = report.summary.warnings + ' alertas · ' + report.summary.infos + ' observações · ' + report.summary.passed + ' verificações positivas. Arquitetura: ' + report.architecture.totalSections + ' seções e ' + report.architecture.totalWidgets + ' Gadgets.';
      summary.hidden = false;
      list.replaceChildren();
      currentArchitecture = report.architecture;
      renderLayoutMap(report.architecture);
      renderGadgetRecommendations(report.architecture);
      const architecture = document.getElementById('themeArchitectureInventory');
      if (architecture) {
        architecture.replaceChildren();
        const heading = document.createElement('h3'); heading.textContent = 'Mapa estrutural encontrado no XML'; architecture.append(heading);
        const family = document.createElement('p');
        family.textContent = 'Possíveis famílias citadas no arquivo: ' + (report.architecture.familyCandidates.join(', ') || 'não identificadas com segurança') + '.';
        architecture.append(family);
        const versions = report.architecture.version;
        const versionLine = document.createElement('p');
        versionLine.textContent = 'Versões declaradas — template: ' + (versions.templateVersion || 'não declarada') + '; layouts: ' + (versions.layoutsVersion || 'não declarado') + '; widgets: ' + (versions.defaultWidgetVersion || 'não declarado') + '.';
        architecture.append(versionLine);
        for (const section of report.architecture.sections) {
          const card = document.createElement('section'); card.className = 'theme-architecture-section';
          const title = document.createElement('strong'); title.textContent = section.name + ' (' + section.id + ')'; card.append(title);
          const details = document.createElement('p');
          details.textContent = 'Classe: ' + (section.className || 'não declarada') + ' · Limite: ' + section.maxWidgets + ' · Adicionar Gadget: ' + section.showAddElement + ' · Crescimento: ' + section.growth;
          card.append(details);
          const list = document.createElement('ul');
          for (const widget of section.widgets) {
            const item = document.createElement('li');
            item.textContent = widget.title + ' — ' + widget.id + ' (' + widget.type + '), bloqueado: ' + widget.locked + ', visível: ' + widget.visible + ', mobile: ' + widget.mobile;
            list.append(item);
          }
          if (!section.widgets.length) { const item = document.createElement('li'); item.textContent = 'Nenhum Gadget identificado nesta seção.'; list.append(item); }
          card.append(list); architecture.append(card);
        }
      }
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
      document.getElementById('themeArchitectureInventory')?.replaceChildren();
      document.getElementById('themeLayoutMap')?.replaceChildren();
      document.getElementById('themeGadgetRecommendations')?.replaceChildren();
      currentArchitecture = null;
      status.textContent = error.message;
    }
  });

  clear?.addEventListener('click', () => {
    if (input) input.value = '';
    summary.hidden = true;
    list.replaceChildren();
    document.getElementById('themeArchitectureInventory')?.replaceChildren();
    document.getElementById('themeLayoutMap')?.replaceChildren();
    document.getElementById('themeGadgetRecommendations')?.replaceChildren();
    currentArchitecture = null;
    status.textContent = 'Campo limpo. Nenhum conteúdo foi enviado ou armazenado.';
  });
}
