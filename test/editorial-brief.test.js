import test from 'node:test';
import assert from 'node:assert/strict';

import { buildEditorialBrief } from '../src/editorial-brief.js';

test('monta briefing com corpus relevante e conflitos de intenção', () => {
  const corpus = [
    {
      id: 1,
      title: 'Juros e financiamento',
      url: 'https://example.com/juros',
      document_type: 'article',
      labels: ['juros', 'financiamento'],
      content_text: 'Como juros afetam financiamentos.'
    },
    {
      id: 2,
      title: 'Cartão de crédito',
      url: 'https://example.com/cartao',
      document_type: 'page',
      labels: ['cartão'],
      content_text: 'Informações sobre cartões.'
    }
  ];

  const result = buildEditorialBrief({
    corpus,
    query: 'juros financiamento',
    sourceTitle: 'Mudança nos juros'
  });

  assert.equal(result.relevant_documents[0].id, 1);
  assert.ok(Array.isArray(result.cannibalization_findings));
  assert.ok(Array.isArray(result.occupied_topics));
  assert.ok(Array.isArray(result.high_risk_document_ids));
});


test('lista apenas documentos relevantes entre os IDs de alto risco', () => {
  const corpus = [
    {
      id: 10, blog_id: 1, blog_name: 'Stateside Money', blog_url: 'https://statesidemoney.com',
      title: 'Mortgage refinance options and rates', url: 'https://statesidemoney.com/mortgage-refinance',
      content_text: 'Compare mortgage refinance options and current rates.'
    },
    {
      id: 11, blog_id: 2, blog_name: 'Smart Travel Finance', blog_url: 'https://smarttravelfinance.example',
      title: 'Mortgage refinance options and rates', url: 'https://smarttravelfinance.example/mortgage-refinance',
      content_text: 'A detailed guide to mortgage refinance options and rates.'
    }
  ];

  const result = buildEditorialBrief({
    corpus,
    query: 'mortgage refinance',
    limit: 1
  });

  assert.equal(result.relevant_documents.length, 1);
  assert.equal(result.relevant_documents[0].id, 10);
  assert.ok(result.cannibalization_findings.some(finding => finding.risk === 'HIGH'));
  const conflict = result.cannibalization_findings.find(finding => finding.risk === 'HIGH');
  assert.equal(conflict.classification, 'canibalizacao_provavel');
  assert.equal(conflict.posts[0].blog_name, 'Stateside Money');
  assert.match(conflict.posts[0].url, /^https:\/\//);
  assert.equal(conflict.posts[1].blog_name, 'Smart Travel Finance');
  assert.equal(typeof conflict.intent_difference, 'boolean');
  assert.deepEqual(result.high_risk_document_ids, ['10']);
});

test('detecta páginas repetidas e sobreposição entre artigo e página', () => {
  const corpus = [
    { id: 'p1', blog_id: '1', blog_name: 'Blog A', title: 'Best checking accounts with no fees', url: 'https://a.example/checking', document_type: 'page', content_text: 'Compare the best checking accounts with no monthly fees and minimum balance requirements.' },
    { id: 'p2', blog_id: '2', blog_name: 'Blog B', title: 'Best checking accounts with no fees', url: 'https://b.example/checking', document_type: 'page', content_text: 'Compare the best checking accounts with no monthly fees and minimum balance requirements.' },
    { id: 'a3', blog_id: '3', blog_name: 'Blog C', title: 'Checking accounts with no monthly fees', url: 'https://c.example/checking-guide', document_type: 'article', content_text: 'A guide to comparing checking accounts with no monthly fees.' }
  ];
  const result = buildEditorialBrief({ corpus, query: 'checking accounts no fees', limit: 20 });
  assert.ok(result.cannibalization_findings.length > 0);
  assert.ok(result.cannibalization_findings.some(finding =>
    finding.posts.some(post => post.id === 'p1') && finding.posts.some(post => post.id === 'p2')
  ));
  assert.ok(result.cannibalization_findings.some(finding =>
    finding.posts.some(post => post.id === 'p1' && post.document_type === 'page')
      && finding.posts.some(post => post.id === 'a3' && post.document_type === 'article')
  ));
});
