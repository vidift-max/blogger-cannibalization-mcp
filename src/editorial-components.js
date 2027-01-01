const TYPES = new Set(['carousel', 'quiz', 'tabs', 'chips', 'disclosure', 'calculator', 'timeline', 'comparison', 'trend', 'explorer']);
const clean = (value, max = 1200) => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[ch]);
const safeSourceUrl = value => { const href = safeHref(value); return href && /^https:\/\//i.test(href) ? href : ''; };
const safeHref = value => {
  const href = clean(value, 1500);
  if (!href) return '';
  try { const url = new URL(href); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; }
  catch { return href.startsWith('/') && !href.startsWith('//') && !/[\x00-\x20\\]/.test(href) ? href : ''; }
};

export function validateEditorialComponents(input) {
  if (input === undefined) return { valid: true, errors: [], components: [] };
  if (!Array.isArray(input)) return { valid: false, errors: ['components_must_be_array'], components: [] };
  const errors = [];
  if (input.length > 30) errors.push('too_many_components');
  const components = [];
  input.slice(0, 30).forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !TYPES.has(item.type)) { errors.push('invalid_component_' + index); return; }
    const title = clean(item.title || item.question || item.summary, 300);
    const sectionId = item.section_id == null ? null : clean(item.section_id, 100);
    const position = ['before_content','after_content'].includes(item.position) ? item.position : 'after_content';
    if (item.section_id != null && (!sectionId || !/^[a-zA-Z0-9_-]{1,100}$/.test(sectionId))) errors.push('invalid_component_section_' + index);
    const component = { type: item.type, title, section_id: sectionId, position };
    if (!title) errors.push('component_title_required_' + index);
    if (item.type === 'carousel') {
      if (!Array.isArray(item.items) || item.items.length < 2 || item.items.length > 12) errors.push('invalid_carousel_items_' + index);
      component.items = (Array.isArray(item.items) ? item.items : []).slice(0, 12).map(card => {
        const href = card?.href ? safeHref(card.href) : '';
        if (card?.href && !href) errors.push('invalid_carousel_href_' + index);
        return { title: clean(card?.title, 180), text: clean(card?.text, 900), href };
      });
      if (component.items.some(card => !card.title || !card.text)) errors.push('incomplete_carousel_card_' + index);
    } else if (item.type === 'quiz') {
      component.question = clean(item.question, 500);
      if (!Array.isArray(item.options) || item.options.length < 2 || item.options.length > 6) errors.push('invalid_quiz_' + index);
      component.options = Array.isArray(item.options) ? item.options.slice(0, 6).map(v => clean(v, 300)) : [];
      component.correct_index = item.correct_index;
      component.explanation = clean(item.explanation, 1500);
      if (!component.question || component.options.length < 2 || component.options.length > 6 || component.options.some(v => !v) || !Number.isInteger(component.correct_index) || component.correct_index < 0 || component.correct_index >= component.options.length) errors.push('invalid_quiz_' + index);
    } else if (item.type === 'tabs') {
      if (!Array.isArray(item.items) || item.items.length < 2 || item.items.length > 8) errors.push('invalid_tabs_' + index);
      component.items = Array.isArray(item.items) ? item.items.slice(0, 8).map(tab => ({ title: clean(tab?.title, 160), text: clean(tab?.text, 1600) })) : [];
      if (component.items.length < 2 || component.items.length > 8 || component.items.some(tab => !tab.title || !tab.text)) errors.push('invalid_tabs_' + index);
    } else if (item.type === 'chips') {
      if (!Array.isArray(item.items) || item.items.length < 1 || item.items.length > 20) errors.push('invalid_chips_' + index);
      component.items = Array.isArray(item.items) ? item.items.slice(0, 20).map(v => clean(v, 100)) : [];
      if (!component.items.length || component.items.length > 20 || component.items.some(v => !v)) errors.push('invalid_chips_' + index);
    } else if (item.type === 'disclosure') {
      component.summary = clean(item.summary || item.title, 300);
      component.text = clean(item.text, 5000);
      if (!component.summary || !component.text) errors.push('invalid_disclosure_' + index);
    } else if (item.type === 'timeline') {
      if (!Array.isArray(item.items) || item.items.length < 2 || item.items.length > 20) errors.push('invalid_timeline_items_' + index);
      component.items = (Array.isArray(item.items) ? item.items : []).slice(0, 20).map(event => {
        const date = clean(event?.date, 20);
        const sourceUrl = event?.source_url ? safeSourceUrl(event.source_url) : '';
        if (event?.source_url && !sourceUrl) errors.push('invalid_timeline_source_' + index);
        if (!/^(?:\d{4}|\d{4}-\d{2}|\d{4}-\d{2}-\d{2})$/.test(date)) errors.push('invalid_timeline_date_' + index);
        return { date, title: clean(event?.title, 180), detail: clean(event?.detail, 1800), source_url: sourceUrl };
      });
      if (component.items.length < 2 || component.items.some(event => !event.date || !event.title || !event.detail)) errors.push('incomplete_timeline_' + index);
    } else if (item.type === 'comparison') {
      if (!Array.isArray(item.items) || item.items.length < 2 || item.items.length > 6) errors.push('invalid_comparison_items_' + index);
      component.items = (Array.isArray(item.items) ? item.items : []).slice(0, 6).map(entry => {
        const sourceUrl = entry?.source_url ? safeSourceUrl(entry.source_url) : '';
        if (entry?.source_url && !sourceUrl) errors.push('invalid_comparison_source_' + index);
        if (!Number.isFinite(entry?.value) || Math.abs(entry.value) > 1e15) errors.push('invalid_comparison_value_' + index);
        const direction = ['increase','decrease','neutral'].includes(entry?.direction) ? entry.direction : 'neutral';
        return { label: clean(entry?.label, 160), value: Number.isFinite(entry?.value) ? entry.value : null, unit: clean(entry?.unit, 40), direction, period: clean(entry?.period, 80), detail: clean(entry?.detail, 1800), source_url: sourceUrl };
      });
      if (component.items.length < 2 || component.items.some(entry => !entry.label || entry.value === null || !entry.unit || !entry.detail || !entry.source_url)) errors.push('incomplete_comparison_' + index);
    } else if (item.type === 'trend') {
      component.metric = clean(item.metric || item.title, 180);
      component.unit = clean(item.unit, 40);
      if (!Array.isArray(item.items) || item.items.length < 2 || item.items.length > 20) errors.push('invalid_trend_items_' + index);
      component.items = (Array.isArray(item.items) ? item.items : []).slice(0, 20).map(point => {
        const date = clean(point?.date, 20);
        const sourceUrl = point?.source_url ? safeSourceUrl(point.source_url) : '';
        if (point?.source_url && !sourceUrl) errors.push('invalid_trend_source_' + index);
        if (!/^(?:\d{4}|\d{4}-\d{2}|\d{4}-\d{2}-\d{2})$/.test(date)) errors.push('invalid_trend_date_' + index);
        if (!Number.isFinite(point?.value) || Math.abs(point.value) > 1e15) errors.push('invalid_trend_value_' + index);
        return { date, label: clean(point?.label, 120), value: Number.isFinite(point?.value) ? point.value : null, detail: clean(point?.detail, 1800), source_url: sourceUrl };
      });
      if (!component.metric || !component.unit || component.items.length < 2 || component.items.some(point => !point.date || !point.label || point.value === null || !point.detail || !point.source_url)) errors.push('incomplete_trend_' + index);
      component.max_abs_value = Math.max(1, ...component.items.map(point => Math.abs(point.value || 0)));
    } else if (item.type === 'explorer') {
      if (!Array.isArray(item.items) || item.items.length < 2 || item.items.length > 12) errors.push('invalid_explorer_items_' + index);
      component.items = (Array.isArray(item.items) ? item.items : []).slice(0, 12).map(entry => {
        const sourceUrl = entry?.source_url ? safeHref(entry.source_url) : '';
        if (entry?.source_url && !sourceUrl) errors.push('invalid_explorer_source_' + index);
        return { label: clean(entry?.label, 120), title: clean(entry?.title, 180), summary: clean(entry?.summary, 500), detail: clean(entry?.detail, 2000), source_url: sourceUrl };
      });
      if (component.items.length < 2 || component.items.some(entry => !entry.label || !entry.title || !entry.summary || !entry.detail)) errors.push('incomplete_explorer_' + index);
    } else if (item.type === 'calculator') {
      component.kind = item.kind;
      component.inputs = item.inputs && typeof item.inputs === 'object' && !Array.isArray(item.inputs) ? item.inputs : {};
      const number = key => component.inputs[key];
      const allowedInputs = { percentage: ['amount', 'percentage'], simple_interest: ['principal', 'annual_rate', 'years'], compound_interest: ['principal', 'annual_rate', 'periods_per_year', 'years'], loan_payment: ['principal', 'annual_rate', 'months'] };
      if (allowedInputs[item.kind] && Object.keys(component.inputs).some(key => !allowedInputs[item.kind].includes(key))) errors.push('unexpected_calculator_input_' + index);
      const bounded = (key, min, max) => Number.isFinite(number(key)) && number(key) >= min && number(key) <= max;
      if (item.kind === 'percentage') {
        if (!bounded('amount', 0, 1e12) || !bounded('percentage', 0, 10000)) errors.push('invalid_calculator_' + index);
        else component.result = number('amount') * number('percentage') / 100;
      } else if (item.kind === 'simple_interest') {
        if (!bounded('principal', 0, 1e12) || !bounded('annual_rate', 0, 1000) || !bounded('years', 0, 100)) errors.push('invalid_calculator_' + index);
        else { component.interest = number('principal') * number('annual_rate') / 100 * number('years'); component.result = number('principal') + component.interest; }
      } else if (item.kind === 'compound_interest') {
        if (!bounded('principal', 0, 1e12) || !bounded('annual_rate', 0, 1000) || !Number.isInteger(number('periods_per_year')) || number('periods_per_year') < 1 || number('periods_per_year') > 365 || !bounded('years', 0, 100)) errors.push('invalid_calculator_' + index);
        else component.result = number('principal') * Math.pow(1 + number('annual_rate') / 100 / number('periods_per_year'), number('periods_per_year') * number('years'));
      } else if (item.kind === 'loan_payment') {
        if (!bounded('principal', 0, 1e12) || !bounded('annual_rate', 0, 1000) || !Number.isInteger(number('months')) || number('months') < 1 || number('months') > 600) errors.push('invalid_calculator_' + index);
        else { const rate = number('annual_rate') / 1200; component.result = rate === 0 ? number('principal') / number('months') : number('principal') * rate / (1 - Math.pow(1 + rate, -number('months'))); }
      } else errors.push('unsupported_calculator_kind_' + index);
      if (Number.isFinite(component.result) && component.result > 1e15) errors.push('calculator_result_out_of_range_' + index);
    }
    components.push(component);
  });
  return { valid: errors.length === 0, errors: [...new Set(errors)], components: errors.length ? [] : components };
}

export function renderEditorialComponents(input) {
  const validation = validateEditorialComponents(input);
  if (!validation.valid) throw new Error('invalid_editorial_components');
  return validation.components.map(component => {
    const heading = '<h2>' + escape(component.title) + '</h2>';
    if (component.type === 'carousel') return '<section class="ed-component ed-carousel" data-editorial-component="carousel">' + heading + '<div class="ed-carousel__track" role="region" aria-label="' + escape(component.title) + '"><ul>' + component.items.map(card => '<li><article><h3>' + escape(card.title) + '</h3><p>' + escape(card.text) + '</p>' + (card.href ? '<a href="' + escape(card.href) + '" rel="nofollow noopener noreferrer">Saiba mais</a>' : '') + '</article></li>').join('') + '</ul></div></section>';
    if (component.type === 'quiz') return '<section class="ed-component ed-quiz" data-editorial-component="quiz">' + heading + '<p>' + escape(component.question) + '</p><ol>' + component.options.map(option => '<li>' + escape(option) + '</li>').join('') + '</ol><details><summary>Ver resposta e explicação</summary><p><strong>Resposta:</strong> ' + escape(component.options[component.correct_index]) + '</p><p>' + escape(component.explanation) + '</p></details></section>';
    if (component.type === 'tabs') return '<section class="ed-component ed-tabs" data-editorial-component="tabs">' + heading + component.items.map((tab, index) => '<details' + (index === 0 ? ' open' : '') + '><summary>' + escape(tab.title) + '</summary><p>' + escape(tab.text) + '</p></details>').join('') + '</section>';
    if (component.type === 'chips') return '<section class="ed-component ed-chips" data-editorial-component="chips">' + heading + '<ul>' + component.items.map(item => '<li>' + escape(item) + '</li>').join('') + '</ul></section>';
    if (component.type === 'disclosure') return '<section class="ed-component ed-disclosure" data-editorial-component="disclosure"><details><summary>' + escape(component.summary) + '</summary><p>' + escape(component.text) + '</p></details></section>';
    if (component.type === 'timeline') return '<section class="ed-component ed-timeline" data-editorial-component="timeline">' + heading + '<ol>' + component.items.map(event => '<li><details><summary><time datetime="' + escape(event.date) + '">' + escape(event.date) + '</time> · <strong>' + escape(event.title) + '</strong></summary><p>' + escape(event.detail) + '</p>' + (event.source_url ? '<a href="' + escape(event.source_url) + '" rel="nofollow noopener noreferrer">Fonte</a>' : '') + '</details></li>').join('') + '</ol></section>';
    if (component.type === 'comparison') return '<section class="ed-component ed-comparison" data-editorial-component="comparison">' + heading + '<div>' + component.items.map(entry => '<details data-direction="' + escape(entry.direction) + '"><summary><strong>' + escape(entry.label) + '</strong> · <b>' + escape(new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(entry.value) + ' ' + entry.unit) + '</b>' + (entry.period ? ' · ' + escape(entry.period) : '') + '</summary><p>' + escape(entry.detail) + '</p><a href="' + escape(entry.source_url) + '" rel="nofollow noopener noreferrer">Fonte dos dados</a></details>').join('') + '</div></section>';
    if (component.type === 'trend') return '<section class="ed-component ed-trend" data-editorial-component="trend">' + heading + '<p>' + escape(component.metric) + ' (' + escape(component.unit) + ')</p><div>' + component.items.map(point => {
      const width = Math.max(1, Math.round(Math.abs(point.value) / component.max_abs_value * 100));
      const direction = point.value < 0 ? 'decrease' : point.value > 0 ? 'increase' : 'neutral';
      const value = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(point.value) + ' ' + component.unit;
      return '<details data-direction="' + direction + '"><summary><time datetime="' + escape(point.date) + '">' + escape(point.label) + '</time> · <strong>' + escape(value) + '</strong><meter min="0" max="100" value="' + width + '">' + width + '%</meter></summary><p>' + escape(point.detail) + '</p><a href="' + escape(point.source_url) + '" rel="nofollow noopener noreferrer">Fonte dos dados</a></details>';
    }).join('') + '</div></section>';
    if (component.type === 'explorer') return '<section class="ed-component ed-explorer" data-editorial-component="explorer">' + heading + '<div>' + component.items.map(entry => '<details><summary><strong>' + escape(entry.label) + ' — ' + escape(entry.title) + '</strong><span>' + escape(entry.summary) + '</span></summary><p>' + escape(entry.detail) + '</p>' + (entry.source_url ? '<a href="' + escape(entry.source_url) + '" rel="nofollow noopener noreferrer">Saiba mais</a>' : '') + '</details>').join('') + '</div></section>';
    const labels = Object.entries(component.inputs).map(([key, value]) => '<dt>' + escape(key.replaceAll('_', ' ')) + '</dt><dd>' + escape(value) + '</dd>').join('');
    const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(component.result);
    return '<section class="ed-component ed-calculator" data-editorial-component="calculator"><h2>' + escape(component.title) + '</h2><p>Simulação calculada com os valores informados:</p><dl>' + labels + '</dl><p><strong>Resultado estimado: <output>' + escape(formatted) + '</output></strong></p><p>Resultado informativo; confira premissas, taxas e condições aplicáveis.</p></section>';
  }).join(String.fromCharCode(10));
}
