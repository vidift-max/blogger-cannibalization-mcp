import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEditorialDraft, validateClaudeEditorialResponse } from './claude-editorial.js';

const source = 'https://data.example.org/economy-report';
const content = {
  content_type: 'article',
  title: 'Indicadores econômicos',
  meta_description: 'Análise de indicadores econômicos por período.',
  slug_suggestion: 'indicadores-economicos',
  excerpt: 'Veja a evolução dos indicadores.',
  sections: [
    { id: 'economy', heading: 'Evolução econômica', body_html: '<p>Texto explicativo do período.</p>' },
    { id: 'policy', heading: 'Impactos', body_html: '<p>Consequências para as famílias.</p>' }
  ],
  components: [{
    type: 'trend',
    title: 'Evolução do indicador',
    section_id: 'economy',
    position: 'before_content',
    metric: 'Indicador',
    unit: '%',
    items: [
      { date: '2025', label: '2025', value: 3.4, detail: 'Crescimento anual.', source_url: source },
      { date: '2026', label: '2026', value: -1.2, detail: 'Redução anual.', source_url: source }
    ]
  }]
};

test('Claude component is inserted in its declared section and position', () => {
  const validation = validateClaudeEditorialResponse(content);
  assert.equal(validation.valid, true);
  const draft = buildEditorialDraft(content);
  const componentAt = draft.renderedHtml.indexOf('data-editorial-component="trend"');
  const bodyAt = draft.renderedHtml.indexOf('Texto explicativo do período.');
  assert.ok(componentAt >= 0);
  assert.ok(bodyAt > componentAt);
});

test('Claude component cannot target a nonexistent section', () => {
  const invalid = structuredClone(content);
  invalid.components[0].section_id = 'missing-section';
  const validation = validateClaudeEditorialResponse(invalid);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.includes('invalid_component_section_0'));
});
