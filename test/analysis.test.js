import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePosts } from '../src/analysis.js';
test('identifica títulos e conteúdos semelhantes como possível conflito', () => {
  const out = analyzePosts([
    { id: 1, title: 'Melhores contas digitais para estudantes', content_text: 'Comparação de contas digitais para estudantes e tarifas' },
    { id: 2, title: 'Melhores contas digitais para estudantes', content_text: 'Contas digitais, tarifas e comparação para estudantes' }
  ]);
  assert.ok(out.length > 0);
  assert.ok(out[0].score >= 0.18);
});
test('não sinaliza artigos sem relação textual', () => {
  const out = analyzePosts([
    { id: 1, title: 'Como fazer pão de fermentação natural', content_text: 'Farinha, água e fermento' },
    { id: 2, title: 'Trilhas para caminhar no inverno', content_text: 'Montanhas, botas e neve' }
  ]);
  assert.equal(out.length, 0);
});


test('preserva sinais fracos de sobreposição textual como LOW', () => {
  const out = analyzePosts([
    { id: 1, title: 'U.S. Wages Rose 3.1%, but Real Pay Fell 0.6%: What It Means', content_text: '' },
    { id: 2, title: 'U.S. Productivity Rose 3.6% in Q3: What It Means for Workers, Pay and Prices', content_text: '' }
  ]);
  assert.ok(out.length > 0);
  assert.equal(out[0].risk, 'LOW');
  assert.equal(out[0].classification, 'sinal_fraco');
  assert.ok(out[0].score >= 0.18 && out[0].score < 0.48);
});
