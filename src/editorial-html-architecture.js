import crypto from 'node:crypto';

const MAX_HTML_LENGTH = 1_000_000;
const MAX_NODES = 3000;
const MAX_DEPTH = 40;
const VOID_TAGS = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const BLOCKED_CONTENT = new Set(['script','style','svg','math','iframe','object','embed','template','noscript']);
const RAW_TEXT_CONTENT = new Set(['script','style','textarea','title','xmp','noembed','noframes']);
const ALLOWED_TAGS = new Set([
  'article','main','header','footer','nav','section','aside','div','span',
  'h1','h2','h3','h4','h5','h6','p','blockquote','figure','figcaption',
  'picture','img','source','ul','ol','li','dl','dt','dd',
  'table','caption','thead','tbody','tfoot','tr','th','td',
  'a','strong','em','b','i','small','mark','time','code','pre',
  'br','hr','details','summary','address','button','form','label','input','select','option','textarea','fieldset','legend'
]);
const COMPONENT_CLASS = /(?:^|[-_])(card|grid|row|column|col|hero|banner|toc|table|faq|accordion|tabs?|tab|carousel|slider|chip|badge|callout|quote|author|meta|related|sidebar|container|wrapper|button|cta|image|gallery|media|review|rating|pros|cons|step|timeline|notice|alert|disclosure|comparison|compare|trend|chart|graph|explorer|metric|indicator|progress|data-viz|visualization|tooltip|hotspot)(?:$|[-_])/i;

function decodeEntities(value) {
  return String(value).replace(/&(?:amp|lt|gt|quot|apos|nbsp);/gi, entity => ({
    '&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' '
  })[entity.toLowerCase()] || '');
}

function tokenizeHtml(source) {
  const tokens = [];
  let cursor = 0;
  while (cursor < source.length) {
    const open = source.indexOf('<', cursor);
    if (open === -1) {
      if (cursor < source.length) tokens.push(source.slice(cursor));
      break;
    }
    if (open > cursor) tokens.push(source.slice(cursor, open));
    if (source.startsWith('<!--', open)) {
      const end = source.indexOf('-->', open + 4);
      cursor = end === -1 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith('<!', open) || source.startsWith('<?', open)) {
      const end = source.indexOf('>', open + 2);
      cursor = end === -1 ? source.length : end + 1;
      continue;
    }
    let quote = null;
    let end = open + 1;
    for (; end < source.length; end++) {
      const char = source[end];
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === '>') {
        break;
      }
    }
    if (end >= source.length) {
      tokens.push(source.slice(open));
      break;
    }
    const token = source.slice(open, end + 1);
    tokens.push(token);
    const match = token.match(/^<\s*([a-zA-Z][a-zA-Z0-9:-]*)\b/);
    const closing = /^<\//.test(token);
    if (match && !closing && RAW_TEXT_CONTENT.has(match[1].toLowerCase()) && !VOID_TAGS.has(match[1].toLowerCase()) && !/\/\s*>$/.test(token)) {
      const tag = match[1];
      const closePattern = new RegExp('</' + tag + '\\s*>', 'ig');
      closePattern.lastIndex = end + 1;
      const close = closePattern.exec(source);
      if (close) {
        tokens.push(close[0]);
        cursor = closePattern.lastIndex;
        continue;
      }
      cursor = source.length;
      break;
    }
    cursor = end + 1;
  }
  return tokens;
}

function parseAttributes(source, inlineStyleId = null) {
  const result = {};
  if (inlineStyleId) result['data-editorial-inline-style'] = inlineStyleId;
  const pattern = /([a-zA-Z_:][a-zA-Z0-9:._-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const name = match[1].toLowerCase();
    const value = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
    if (name === 'class') {
      const classes = [...new Set(value.split(/\s+/).filter(token => /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(token)))].slice(0, 24);
      if (classes.length) result.classes = classes;
    } else if (name === 'role' && /^[a-z-]{1,40}$/i.test(value)) {
      result.role = value;
    } else if (['colspan','rowspan'].includes(name) && /^\d{1,3}$/.test(value)) {
      result[name] = Number(value);
    } else if (name === 'scope' && ['row','col','rowgroup','colgroup'].includes(value)) {
      result.scope = value;
    } else if (['width','height'].includes(name) && /^\d{1,5}$/.test(value)) {
      const dimension = Number(value);
      if (dimension > 0 && dimension <= 10000) result[name] = dimension;
    } else if (name === 'loading' && ['lazy','eager'].includes(value.toLowerCase())) {
      result.loading = value.toLowerCase();
    } else if (name === 'decoding' && ['async','sync','auto'].includes(value.toLowerCase())) {
      result.decoding = value.toLowerCase();
    } else if (name === 'fetchpriority' && ['high','low','auto'].includes(value.toLowerCase())) {
      result.fetchpriority = value.toLowerCase();
    } else if (name === 'data-editorial-slot' && ['hero','inline','secondary'].includes(value.toLowerCase())) {
      result.editorial_slot = value.toLowerCase();
    } else if (name === 'data-editorial-inline-style' && /^s[1-9][0-9]{0,4}$/.test(value)) {
      result['data-editorial-inline-style'] = value;
    } else if (name.startsWith('data-') && ['data-component','data-layout','data-editorial-component','data-editorial-root'].includes(name) && /^[a-zA-Z0-9 _-]{1,80}$/.test(value)) {
      result[name] = value;
    }
  }
  return result;
}


/**
 * Extract only code physically embedded in the supplied HTML. External URLs are
 * reported by the architecture inventory but never fetched (SSRF/CORS safety).
 * Extracted source is returned transiently for validation; it is not part of
 * the saved structure.
 */
function extractInlineStyleRules(html) {
  const rules = [];
  let blockedTag = null;
  let elementIndex = 0;
  for (const token of tokenizeHtml(html)) {
    if (token.startsWith('<!--') || token.startsWith('<!')) continue;
    const closing = /^<\//.test(token);
    const tagMatch = token.match(/^<\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!tagMatch) continue;
    const tag = tagMatch[1].toLowerCase();
    if (blockedTag) { if (closing && tag === blockedTag) blockedTag = null; continue; }
    if (!closing && BLOCKED_CONTENT.has(tag)) { if (!VOID_TAGS.has(tag)) blockedTag = tag; continue; }
    if (closing || !ALLOWED_TAGS.has(tag)) continue;
    const attrSource = token.slice(tagMatch[0].length).replace(/\/?\s*>$/, '');
    const styleMatch = attrSource.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/i);
    const id = 's' + (++elementIndex);
    if (styleMatch) {
      const declarations = decodeEntities(styleMatch[1] ?? styleMatch[2] ?? styleMatch[3] ?? '').trim();
      if (declarations && declarations.length <= 2000) {
        rules.push('[data-editorial-root][data-editorial-inline-style="' + id + '"],[data-editorial-root] [data-editorial-inline-style="' + id + '"]{' + declarations + '}');
      }
    }
  }
  return { css: rules.join('\n'), count: rules.length };
}

export function extractEmbeddedEditorialAssets(input = {}) {
  const html = typeof input.html === 'string' ? input.html : '';
  if (!html.trim()) throw new Error('html_template_required');
  if (html.length > MAX_HTML_LENGTH) throw new Error('html_template_too_large');
  const cssBlocks = [];
  const jsBlocks = [];
  const inlineStyles = extractInlineStyleRules(html);
  const rawTextTags = new Set(['script','style','textarea','title','xmp','noembed','noframes']);
  let externalCssRequiresManualSource = false;
  let externalJsRequiresManualSource = false;
  let externalCssCount = 0;
  let externalJsCount = 0;
  let inlineStyleAttributesDetected = false;
  let cursor = 0;
  while (cursor < html.length) {
    const open = html.indexOf('<', cursor);
    if (open < 0) break;
    if (html.startsWith('<!--', open)) {
      const commentEnd = html.indexOf('-->', open + 4);
      cursor = commentEnd < 0 ? html.length : commentEnd + 3;
      continue;
    }
    let quote = null;
    let endTag = open + 1;
    for (; endTag < html.length; endTag++) {
      const char = html[endTag];
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") quote = char;
      else if (char === '>') break;
    }
    if (endTag >= html.length) break;
    const token = html.slice(open, endTag + 1);
    const match = token.match(/^<\s*([a-zA-Z][a-zA-Z0-9:-]*)\b/);
    if (!match || /^<\//.test(token)) {
      cursor = endTag + 1;
      continue;
    }
    const tag = match[1].toLowerCase();
    const attributes = token.slice(match[0].length, -1);
    if (/\bstyle\s*=/.test(attributes)) inlineStyleAttributesDetected = true;
    if (tag === 'link' && /\brel\s*=\s*["']?stylesheet\b/i.test(attributes)) {
      externalCssRequiresManualSource = true;
      externalCssCount++;
    }
    if (tag === 'script' && /\bsrc\s*=/i.test(attributes)) {
      externalJsRequiresManualSource = true;
      externalJsCount++;
    }
    if (!rawTextTags.has(tag) || /\/\s*>$/.test(token)) {
      cursor = endTag + 1;
      continue;
    }
    const closePattern = new RegExp('</' + tag + '\\s*>', 'ig');
    closePattern.lastIndex = endTag + 1;
    const close = closePattern.exec(html);
    if (!close) break;
    const body = html.slice(endTag + 1, close.index).trim();
    if (tag === 'style') {
      const type = (attributes.match(/\btype\s*=\s*["']?([^\s"'>]+)/i) || [])[1];
      if ((!type || type.toLowerCase() === 'text/css') && body) cssBlocks.push(body);
    } else if (tag === 'script') {
      const type = (attributes.match(/\btype\s*=\s*["']?([^\s"'>]+)/i) || [])[1];
      const external = /\bsrc\s*=/i.test(attributes);
      const executable = !type || ['text/javascript','application/javascript','text/ecmascript','application/ecmascript','module'].includes(type.toLowerCase());
      if (!external && executable && body) jsBlocks.push(body);
    }
    cursor = closePattern.lastIndex;
  }
  const css = [...cssBlocks, inlineStyles.css].filter(Boolean).join('\n\n');
  const js = jsBlocks.join('\\n\\n');
  return {
    css,
    js,
    css_block_count: cssBlocks.length + inlineStyles.count,
    inline_style_rule_count: inlineStyles.count,
    js_block_count: jsBlocks.length,
    css_char_count: css.length,
    js_char_count: js.length,
    external_css_requires_manual_source: externalCssRequiresManualSource,
    external_js_requires_manual_source: externalJsRequiresManualSource,
    external_css_count: externalCssCount,
    external_js_count: externalJsCount,
    inline_style_attributes_detected: inlineStyleAttributesDetected,
    source_code_stored: false,
    external_resources_fetched: false
  };
}

export function extractEditorialArchitecture(input = {}) {
  const html = typeof input.html === 'string' ? input.html : '';
  const contentType = ['article','page','both'].includes(input.contentType) ? input.contentType : 'both';
  if (!html.trim()) throw new Error('html_template_required');
  if (html.length > MAX_HTML_LENGTH) throw new Error('html_template_too_large');

  const root = { tag: 'root', children: [] };
  const stack = [root];
  let nodeCount = 0;
  let blockedTag = null;
  let inlineStyleElementIndex = 0;
  const tokens = tokenizeHtml(html);

  for (const token of tokens) {
    if (token.startsWith('<!--') || token.startsWith('<!')) continue;
    const closing = /^<\//.test(token);
    const tagMatch = token.match(/^<\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!tagMatch) continue;
    const tag = tagMatch[1].toLowerCase();

    if (blockedTag) {
      if (closing && tag === blockedTag) blockedTag = null;
      continue;
    }
    if (!closing && BLOCKED_CONTENT.has(tag)) {
      if (!VOID_TAGS.has(tag)) blockedTag = tag;
      continue;
    }
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) continue;
    if (++nodeCount > MAX_NODES) throw new Error('html_template_too_many_elements');
    if (stack.length > MAX_DEPTH) throw new Error('html_template_too_deep');

    const attrSource = token.slice(tagMatch[0].length).replace(/\/?\s*>$/, '');
    const inlineStyleId = 's' + (++inlineStyleElementIndex);
    const attributes = parseAttributes(attrSource, /\bstyle\s*=/.test(attrSource) ? inlineStyleId : null);
    const node = { tag, ...(attributes.classes ? { classes: attributes.classes } : {}), ...(Object.keys(attributes).some(key => key !== 'classes') ? { attributes: Object.fromEntries(Object.entries(attributes).filter(([key]) => key !== 'classes')) } : {}), children: [] };
    stack[stack.length - 1].children.push(node);
    if (!VOID_TAGS.has(tag) && !/\/\s*>$/.test(token)) stack.push(node);
  }

  // Detect implementation requirements as booleans only. Never retain script, style,
  // preload URLs, image URLs, inline code, or source text from the supplied template.
  const scriptBlocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  const executableScriptBlocks = scriptBlocks.filter(match =>
    !/\btype\s*=\s*["'](?:application\/ld\+json|application\/json|importmap)["']/i.test(match[1] || '')
  );
  const scriptAttributes = executableScriptBlocks.map(match => match[1] || '').join(' ');
  const scriptBodies = executableScriptBlocks.map(match => match[2] || '').join(' ');
  const markupAndStyles = html;
  const hasImagePreload = /<link\b(?=[^>]*\brel\s*=\s*["']?preload)(?=[^>]*\bas\s*=\s*["']?image)[^>]*>/i.test(html)
    || /<link\b(?=[^>]*\bas\s*=\s*["']?image)(?=[^>]*\brel\s*=\s*["']?preload)[^>]*>/i.test(html);
  const hasCarousel = /(?:carousel|swiper|splide|slick-slider|glide__)/i.test(markupAndStyles)
    || /(?:carousel|swiper|splide|slick|glide)/i.test(scriptAttributes + ' ' + scriptBodies);
  const hasQuiz = /(?:quiz|question-card|answer-option|quiz-container)/i.test(markupAndStyles)
    || /(?:quiz|question|correctAnswer|score|submitAnswer)/i.test(scriptAttributes + ' ' + scriptBodies);
  const hasTimeline = /(?:timeline|chronology|milestone)/i.test(markupAndStyles);
  const hasComparison = /(?:comparison|compare|versus|vs-card)/i.test(markupAndStyles);
  const hasTrend = /(?:trend|chart|graph|data-viz|visualization|progress-bar)/i.test(markupAndStyles);
  const hasExplorer = /(?:explorer|tooltip|hotspot|interactive-panel)/i.test(markupAndStyles);
  const hasInteractiveScripts = executableScriptBlocks.length > 0;
  // Distinguish observed CSS rules from class-name hints. External resources are
  // recorded only as dependency flags; their contents are never fetched or retained.
  const hasInlineStyleBlocks = /<style\b[^>]*>[\s\S]*?<\/style\s*>/i.test(html);
  const hasExternalStylesheets = /<link\b(?=[^>]*\brel\s*=\s*(?:["']stylesheet["']|stylesheet\b))[^>]*>/i.test(html);
  const hasExplicitResponsiveCss = /@media\s*\(/i.test(html);
  const hasResponsiveClassHints = /(?:\b(?:col|grid|flex|responsive|mobile|tablet|desktop)[-_])/i.test(html);
  const hasLayoutCssHints = /(?:display\s*:\s*(?:grid|flex)|grid-template-columns)/i.test(html);
  const externalScriptBlocks = [...html.matchAll(/<script\b([^>]*)>/gi)]
    .filter(match => /\bsrc\s*=/i.test(match[1] || ''));
  const inlineExecutableScriptBlocks = executableScriptBlocks
    .filter(match => !/\bsrc\s*=/i.test(match[1] || ''));
  const hasResponsiveCss = hasExplicitResponsiveCss;
  const components = new Set();
  const tagCounts = {};
  const headings = [];
  const walk = (node, depth = 0) => {
    if (node.tag === 'root') { node.children.forEach(child => walk(child, depth)); return; }
    tagCounts[node.tag] = (tagCounts[node.tag] || 0) + 1;
    if (/^h[1-6]$/.test(node.tag)) headings.push({ level: Number(node.tag[1]), depth });
    for (const className of node.classes || []) if (COMPONENT_CLASS.test(className)) components.add(className);
    for (const child of node.children || []) walk(child, depth + 1);
  };
  walk(root);
  const structure = root.children;
  const imageSlots = [];
  const collectImages = (nodes, path = [], ancestors = []) => {
    nodes.forEach((node, index) => {
      const nextPath = [...path, index];
      const ancestorClasses = ancestors.flatMap(item => item.classes || []).slice(-16);
      if (node.tag === 'img') {
        const classes = node.classes || [];
        const classText = classes.join(' ').toLowerCase();
        const explicitRole = node.attributes?.editorial_slot;
        const isHero = explicitRole === 'hero'
          || /(?:^|[-_])(hero|featured|main-image)(?:$|[-_])/.test(classText)
          || node.attributes?.fetchpriority === 'high';
        imageSlots.push({
          path: nextPath,
          order: imageSlots.length,
          role: isHero ? 'hero' : explicitRole === 'inline' || explicitRole === 'secondary' ? 'inline' : 'unassigned',
          tag: node.tag,
          classes: classes.slice(0, 12),
          ancestor_classes: ancestorClasses,
          width: node.attributes?.width ?? null,
          height: node.attributes?.height ?? null,
          loading: node.attributes?.loading ?? null,
          decoding: node.attributes?.decoding ?? null,
          fetchpriority: node.attributes?.fetchpriority ?? null
        });
      }
      collectImages(node.children || [], nextPath, [...ancestors, node]);
    });
  };
  collectImages(structure);
  const heroIndex = imageSlots.findIndex(slot => slot.role === 'hero');
  if (heroIndex >= 0) {
    const nextImage = imageSlots.find(slot => slot.order > heroIndex && slot.role === 'unassigned');
    if (nextImage) nextImage.role = 'inline_candidate';
  }
  const hasHeroImage = imageSlots.some(slot => slot.role === 'hero');
  const canonical = JSON.stringify(structure);
  return {
    content_type: contentType,
    structure,
    inventory: {
      element_count: nodeCount,
      tag_counts: tagCounts,
      heading_hierarchy: headings,
      detected_components: [...components].sort(),
      layout_plan: deriveEditorialLayoutPlan(structure),
      has_navigation: Boolean(tagCounts.nav),
      has_tables: Boolean(tagCounts.table),
      has_images: Boolean(tagCounts.img),
      image_count: imageSlots.length,
      image_slots: imageSlots,
      has_faq_patterns: Boolean(components.size && [...components].some(name => /faq|accordion/i.test(name))),
      has_hero_image: hasHeroImage,
      has_image_preload: hasImagePreload,
      has_carousel: hasCarousel,
      has_quiz: hasQuiz,
      has_timeline: hasTimeline,
      has_comparison: hasComparison,
      has_trend: hasTrend,
      has_explorer: hasExplorer,
      has_data_interactions: hasTimeline || hasComparison || hasTrend || hasExplorer,
      has_interactive_scripts: hasInteractiveScripts,
      has_inline_executable_scripts: inlineExecutableScriptBlocks.length > 0,
      has_external_script_dependencies: externalScriptBlocks.length > 0,
      has_inline_style_blocks: hasInlineStyleBlocks,
      has_external_stylesheet_dependencies: hasExternalStylesheets,
      has_explicit_responsive_css: hasExplicitResponsiveCss,
      has_responsive_class_hints: hasResponsiveClassHints,
      has_layout_css_hints: hasLayoutCssHints,
      has_responsive_rules: hasResponsiveCss,
      css_and_js_dependency_contents_inspected: false,
      source_code_stored: false,
      source_urls_stored: false
    },
    structure_sha256: crypto.createHash('sha256').update(canonical).digest('hex'),
    source_html_stored: false,
    source_text_stored: false
  };
}


/**
 * Resolve a previously captured image slot against the saved structure.
 * A stale, malformed, or tampered path never falls back to another image.
 */
export function resolveEditorialArchitectureImageSlot(structure, slot) {
  if (!Array.isArray(structure) || !slot || !Array.isArray(slot.path) ||
      slot.path.length < 1 || slot.path.length > MAX_DEPTH ||
      !slot.path.every(index => Number.isInteger(index) && index >= 0 && index < MAX_NODES)) {
    return { valid: false, error: 'invalid_editorial_image_slot' };
  }
  let nodes = structure;
  let node = null;
  for (const index of slot.path) {
    if (!Array.isArray(nodes) || index >= nodes.length) {
      return { valid: false, error: 'editorial_image_slot_not_found' };
    }
    node = nodes[index];
    if (!node || typeof node !== 'object') {
      return { valid: false, error: 'editorial_image_slot_not_found' };
    }
    nodes = node.children;
  }
  if (node.tag !== 'img') {
    return { valid: false, error: 'editorial_image_slot_target_mismatch' };
  }
  const allowedRoles = new Set(['hero', 'inline', 'inline_candidate', 'unassigned']);
  if (slot.role !== undefined && !allowedRoles.has(slot.role)) {
    return { valid: false, error: 'invalid_editorial_image_slot_role' };
  }
  return {
    valid: true,
    slot: {
      path: [...slot.path],
      role: slot.role || 'unassigned',
      tag: 'img',
      classes: Array.isArray(node.classes) ? node.classes.slice(0, 12) : [],
      attributes: Object.fromEntries(
        Object.entries(node.attributes || {}).filter(([key]) =>
          ['width','height','loading','decoding','fetchpriority','editorial_slot'].includes(key)
        )
      )
    }
  };
}

export function deriveEditorialLayoutPlan(structure, options = {}) {
  const maxNodes = Math.min(120, Math.max(10, Number(options.maxNodes) || 80));
  const plan = [];
  let visited = 0;
  const roleFor = (node) => {
    const classes = (node.classes || []).join(' ').toLowerCase();
    const tokens = classes.split(/[^a-z0-9_-]+/).filter(Boolean);
    if (tokens.some(token => /(?:^|[-_])(grid|row|columns?|cols?)(?:$|[-_])/.test(token))) return 'layout_group';
    if (tokens.some(token => /(?:^|[-_])(card|tile)(?:$|[-_])/.test(token))) return 'card';
    if (tokens.some(token => /(?:^|[-_])(hero|banner|masthead)(?:$|[-_])/.test(token))) return 'hero';
    if (tokens.some(token => /(?:^|[-_])(sidebar|aside)(?:$|[-_])/.test(token)) || node.tag === 'aside') return 'sidebar';
    if (tokens.some(token => /(?:^|[-_])(toc|table-of-contents)(?:$|[-_])/.test(token))) return 'table_of_contents';
    if (tokens.some(token => /(?:^|[-_])(faq|accordion)(?:$|[-_])/.test(token))) return 'faq_group';
    if (node.tag === 'nav') return 'navigation';
    if (node.tag === 'header') return 'header';
    if (node.tag === 'footer') return 'footer';
    if (node.tag === 'main') return 'main_content';
    if (node.tag === 'article') return 'article';
    if (node.tag === 'section') return 'content_section';
    return null;
  };
  const visit = (nodes, path = [], depth = 0) => {
    if (!Array.isArray(nodes) || depth > 40 || plan.length >= maxNodes) return;
    nodes.forEach((node, index) => {
      if (plan.length >= maxNodes || ++visited > 3000 || !node || typeof node !== 'object') return;
      const nextPath = [...path, index];
      const role = roleFor(node);
      const childTags = (node.children || []).slice(0, 24).map(child => child?.tag).filter(tag => typeof tag === 'string');
      if (role) {
        const classes = (node.classes || []).slice(0, 8);
        const classText = classes.join(' ').toLowerCase();
        const columnHints = [...classText.matchAll(/(?:^|\s|[-_])col(?:-[a-z]+)?-(\d{1,2})(?=$|\s|[-_])/g)]
          .map(match => Math.min(12, Number(match[1]))).filter(value => value > 0);
        const spanHints = [...classText.matchAll(/(?:^|\s|[-_])(?:span|colspan)-?(\d{1,2})(?=$|\s|[-_])/g)]
          .map(match => Math.min(12, Number(match[1]))).filter(value => value > 0);
        const directWrappers = (node.children || []).filter(child => child && ['div','section','aside','article'].includes(child.tag));
        plan.push({
          path: nextPath,
          depth,
          tag: node.tag,
          role,
          classes,
          child_count: (node.children || []).length,
          direct_child_tags: childTags,
          layout_columns: role === 'layout_group' ? directWrappers.length : null,
          column_width_hint: columnHints.length ? Math.max(...columnHints) : null,
          grid_span_hint: spanHints.length ? Math.max(...spanHints) : null
        });
      }
      visit(node.children, nextPath, depth + 1);
    });
  };
  visit(Array.isArray(structure) ? structure : []);
  return plan;
}

export function formatEditorialArchitectureOutline(structure, options = {}) {
  const maxLines = Math.min(160, Math.max(20, Number(options.maxLines) || 100));
  const maxChars = Math.min(8000, Math.max(1000, Number(options.maxChars) || 6000));
  const lines = [];
  const visit = (node, depth) => {
    if (lines.length >= maxLines) return;
    const classes = (node.classes || []).slice(0, 8).map(value => '.' + value).join('');
    const attrs = Object.entries(node.attributes || {})
      .filter(([key]) => ['role','data-component','data-layout','data-editorial-component'].includes(key))
      .map(([key,value]) => '[' + key + '=' + JSON.stringify(value) + ']').join('');
    lines.push('  '.repeat(Math.min(depth, 8)) + '<' + node.tag + classes + attrs + '>');
    for (const child of node.children || []) {
      if (lines.length >= maxLines) break;
      visit(child, depth + 1);
    }
  };
  for (const node of Array.isArray(structure) ? structure : []) {
    if (lines.length >= maxLines) break;
    visit(node, 0);
  }
  let outline = lines.join('\n');
  if (lines.length >= maxLines || outline.length > maxChars) {
    outline = outline.slice(0, maxChars) + '\n… estrutura resumida para economizar tokens';
  }
  return outline;
}
