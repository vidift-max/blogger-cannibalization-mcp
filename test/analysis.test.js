import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePosts, analyzeCrossBlogPosts } from '../src/analysis.js';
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


test('preserva modificadores de intenção removidos da similaridade textual', () => {
  const out = analyzePosts([
    {
      id: 1,
      title: 'Best credit cards students guide',
      content_text: 'Credit cards help students understand balances, fees, interest rates and payment options.'
    },
    {
      id: 2,
      title: 'How credit cards students work',
      content_text: 'Credit cards help students understand balances, fees, interest rates and payment options.'
    }
  ]);
  assert.ok(out.length > 0);
  assert.equal(out[0].intent_difference, true);
});

test('compara apenas artigos de blogs diferentes e preserva a identidade de cada blog', () => {
  const posts = [
    { id: 1, blog_id: 10, blog_name: 'Blog A', blog_url: 'https://a.example', title: 'Best credit cards for students', content_text: 'Credit cards for students compare fees, balances and interest rates.' },
    { id: 2, blog_id: 10, blog_name: 'Blog A', blog_url: 'https://a.example', title: 'Best credit cards for students', content_text: 'Credit cards for students compare fees, balances and interest rates.' },
    { id: 3, blog_id: 20, blog_name: 'Blog B', blog_url: 'https://b.example', title: 'Best credit cards for students', content_text: 'Credit cards for students compare fees, balances and interest rates.' }
  ];
  const out = analyzeCrossBlogPosts(posts);
  assert.equal(out.length, 2);
  assert.ok(out.every(item => item.posts[0].blog_id !== item.posts[1].blog_id));
  assert.ok(out.some(item => item.posts.some(post => post.blog_name === 'Blog A')));
  assert.ok(out.some(item => item.posts.some(post => post.blog_name === 'Blog B')));
});

test('retorna lista vazia quando não existem pares entre blogs distintos', () => {
  assert.deepEqual(analyzeCrossBlogPosts([
    { id: 1, blog_id: 7, title: 'Credit card guide', content_text: 'Credit card fees and balances.' },
    { id: 2, blog_id: 7, title: 'Credit card comparison', content_text: 'Credit card fees and balances.' }
  ]), []);
});
