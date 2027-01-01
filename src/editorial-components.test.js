import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEditorialComponents, validateEditorialComponents } from './editorial-components.js';

const source = 'https://data.example.org/report';

test('trend interaction validates dated values and renders clickable details', () => {
  const input = [{
    type: 'trend',
    title: 'Evolução do indicador',
    section_id: 'economy',
    position: 'before_content',
    metric: 'Indicador econômico',
    unit: '%',
    items: [
      { date: '2025-01', label: 'Janeiro de 2025', value: 4.2, detail: 'Aumento observado no período.', source_url: source },
      { date: '2026-01', label: 'Janeiro de 2026', value: -2.1, detail: 'Redução observada no período.', source_url: source }
    ]
  }];
  const result = validateEditorialComponents(input);
  assert.equal(result.valid, true);
  assert.equal(result.components[0].section_id, 'economy');
  const html = renderEditorialComponents(input);
  assert.match(html, /<details/);
  assert.match(html, /<meter/);
  assert.match(html, /2026-01/);
  assert.match(html, /Fonte dos dados/);
});

test('comparison requires a verified HTTPS source for every numeric value', () => {
  const valid = [{
    type: 'comparison',
    title: 'Comparação de resultados',
    items: [
      { label: 'Setor A', value: 12.5, unit: '%', direction: 'increase', detail: 'Crescimento no período.', source_url: source },
      { label: 'Setor B', value: -3.2, unit: '%', direction: 'decrease', detail: 'Queda no período.', source_url: source }
    ]
  }];
  assert.equal(validateEditorialComponents(valid).valid, true);
  const invalid = structuredClone(valid);
  invalid[0].items[1].source_url = 'javascript:alert(1)';
  assert.equal(validateEditorialComponents(invalid).valid, false);
});

test('timeline and explorer reveal context without executing custom scripts', () => {
  const timeline = [{
    type: 'timeline',
    title: 'Linha do tempo',
    items: [
      { date: '2024', title: 'Evento inicial', detail: 'Primeiro acontecimento.' },
      { date: '2025-06', title: 'Consequência', detail: 'Efeito observado.' }
    ]
  }];
  const explorer = [{
    type: 'explorer',
    title: 'Explore os fatores',
    items: [
      { label: 'Fator 1', title: 'Mercado', summary: 'Resumo curto.', detail: 'Explicação completa.' },
      { label: 'Fator 2', title: 'Política', summary: 'Outro resumo.', detail: 'Outra explicação.' }
    ]
  }];
  assert.equal(validateEditorialComponents(timeline).valid, true);
  assert.equal(validateEditorialComponents(explorer).valid, true);
  assert.match(renderEditorialComponents(timeline), /<details/);
  assert.match(renderEditorialComponents(explorer), /Explore os fatores/);
});
