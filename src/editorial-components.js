const TYPES = new Set(['carousel', 'quiz', 'tabs', 'chips', 'disclosure']);
const clean = (value, max = 1200) => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[ch]);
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
    const component = { type: item.type, title };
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
      component.options = Array.isArray(item.options) ? item.options.slice(0, 6).map(v => clean(v, 300)) : [];
      component.correct_index = item.correct_index;
      component.explanation = clean(item.explanation, 1500);
      if (!component.question || component.options.length < 2 || component.options.length > 6 || component.options.some(v => !v) || !Number.isInteger(component.correct_index) || component.correct_index < 0 || component.correct_index >= component.options.length) errors.push('invalid_quiz_' + index);
    } else if (item.type === 'tabs') {
      component.items = Array.isArray(item.items) ? item.items.slice(0, 8).map(tab => ({ title: clean(tab?.title, 160), text: clean(tab?.text, 1600) })) : [];
      if (component.items.length < 2 || component.items.length > 8 || component.items.some(tab => !tab.title || !tab.text)) errors.push('invalid_tabs_' + index);
    } else if (item.type === 'chips') {
      component.items = Array.isArray(item.items) ? item.items.slice(0, 20).map(v => clean(v, 100)) : [];
      if (!component.items.length || component.items.length > 20 || component.items.some(v => !v)) errors.push('invalid_chips_' + index);
    } else if (item.type === 'disclosure') {
      component.summary = clean(item.summary || item.title, 300);
      component.text = clean(item.text, 5000);
      if (!component.summary || !component.text) errors.push('invalid_disclosure_' + index);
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
    return '<section class="ed-component ed-disclosure" data-editorial-component="disclosure"><details><summary>' + escape(component.summary) + '</summary><p>' + escape(component.text) + '</p></details></section>';
  }).join(String.fromCharCode(10));
}
