import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeExternalResearchQuestion,
  normalizeExternalMonetizationCase
} from '../src/external-ai-monetization-research.js';

test('normalizes bounded external AI research questions and provider focus', () => {
  assert.deepEqual(normalizeExternalResearchQuestion({
    question:'Quais características editoriais aparecem em relatos de aprovação AdSense?',
    niche:'finanças',
    provider_focus:'anthropic_claude'
  }), {
    question:'Quais características editoriais aparecem em relatos de aprovação AdSense?',
    niche:'finanças',
    providerFocus:'anthropic_claude'
  });
  assert.throws(() => normalizeExternalResearchQuestion({question:'curto'}), /invalid_research_question/);
  assert.throws(() => normalizeExternalResearchQuestion({question:'Uma pergunta suficientemente longa',provider_focus:'all_private_chats'}), /invalid_provider_focus/);
});

test('accepts a public documented case with descriptive article count and provenance', () => {
  const item=normalizeExternalMonetizationCase({
    source_url:'https://example.org/case-study?utm_source=private#section',
    source_title:'Estudo de caso de criação de site',
    source_type:'public_case',
    ai_provider:'anthropic_claude',
    creation_platform:'Site builder',
    niche:'finanças pessoais',
    reported_result:'approved',
    article_count:37,
    article_count_basis:'O autor informou 37 artigos na data da aprovação.',
    content_factors:['Artigos originais e aprofundados'],
    changes_before_result:['Revisou páginas institucionais'],
    evidence_summary:'Relato público descreve a estrutura editorial e o resultado de monetização do site.',
    evidence_level:'public_documented'
  });
  assert.equal(item.sourceUrl,'https://example.org/case-study');
  assert.equal(item.articleCount,37);
  assert.equal(item.aiProvider,'anthropic_claude');
  assert.equal(item.evidenceLevel,'public_documented');
});

test('rejects unsafe source URLs and invalid or unsupported case claims', () => {
  const base={source_title:'Caso público',evidence_summary:'Resumo suficientemente longo para documentar o caso.'};
  for(const source_url of [
    'http://example.org/case','https://localhost/case','https://localhost./case',
    'https://sub.localhost/case','https://127.0.0.1/case','https://172.16.0.1/case',
    'https://[::1]/case','https://2130706433/case','https://0x7f000001/case',
    'https://0177.0.0.1/case','https://printer.local/case','https://service.internal/case',
    'https://user:pass@example.org/case','javascript:alert(1)'
  ]) {
    assert.throws(()=>normalizeExternalMonetizationCase({...base,source_url}));
  }
  assert.throws(()=>normalizeExternalMonetizationCase({...base,source_url:'https://example.org',article_count:-1}));
  assert.throws(()=>normalizeExternalMonetizationCase({...base,source_url:{toString:()=> 'https://example.org'}}), /invalid_source_url/);
  assert.throws(()=>normalizeExternalMonetizationCase({...base,source_url:'https://example.org/'.repeat(130)}), /invalid_source_url/);
  assert.throws(()=>normalizeExternalMonetizationCase({...base,source_url:'https://example.org',article_count:12}), /article_count_basis_required/);
  assert.throws(()=>normalizeExternalMonetizationCase({...base,source_url:'https://example.org',reported_result:'guaranteed'}));
  assert.throws(()=>normalizeExternalMonetizationCase({...base,source_url:'https://example.org',event_date:'2026-02-31'}));
  assert.throws(()=>normalizeExternalMonetizationCase({...base,source_url:'https://example.org',ai_provider:'private_chatgpt'}));
});

test('accepts voluntary contributions without a public URL but requires a URL for public cases', () => {
  const voluntary=normalizeExternalMonetizationCase({
    source_type:'voluntary_submission',
    source_title:'Relato voluntário de monetização',
    ai_provider:'openai_chatgpt',
    reported_result:'under_review',
    evidence_summary:'O participante compartilhou voluntariamente um resumo do processo de criação e monetização.'
  });
  assert.equal(voluntary.sourceUrl,null);
  assert.equal(voluntary.sourceType,'voluntary_submission');
  assert.throws(()=>normalizeExternalMonetizationCase({
    source_type:'public_case',
    source_title:'Relato público',
    evidence_summary:'Resumo de fonte pública com detalhes suficientes.'
  }),/invalid_source_url/);
});

test('never accepts arbitrary nested conversation or personal data fields', () => {
  const item=normalizeExternalMonetizationCase({
    source_url:'https://example.org/case',
    source_title:'Caso público',
    evidence_summary:'Resumo público sem conteúdo de conversas privadas.',
    conversation_transcript:'do not store',
    user_email:'private@example.org'
  });
  assert.equal(Object.hasOwn(item,'conversation_transcript'),false);
  assert.equal(Object.hasOwn(item,'user_email'),false);
});
