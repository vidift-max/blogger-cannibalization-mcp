import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePageContentIdentity, isStaticPageHomepagePayload } from '../src/page-content-identity.js';

const page = {
  title: 'International Bank Comparison Tool',
  url: 'https://www.smarttravelfinance.com/p/international-bank-comparison-tool.html'
};
const homeHtml = `
<div class="stf-home"><div class="stf-topbar"></div>
<h1 class="hero-title">Smarter Financial Decisions Start With Better Data.</h1>
</div>`;

test('blocks a known HOME-page payload returned for a static Blogger page', () => {
  assert.deepEqual(validatePageContentIdentity(page, { content: homeHtml }), {
    matches: false,
    reason: 'page_content_looks_like_homepage',
    message: 'O Blogger retornou o HTML da página inicial para uma página estática. O conteúdo foi bloqueado, mesmo com ID, título e URL correspondentes.'
  });
});

test('allows the intended bank-comparison content', () => {
  const result = validatePageContentIdentity(page, {
    content: '<main><h1>International Bank Comparison Tool</h1><p>Compare banks.</p></main>'
  });
  assert.equal(result.matches, true);
});

test('does not treat the blog root as a static page', () => {
  const result = validatePageContentIdentity({
    ...page, url: 'https://www.smarttravelfinance.com/'
  }, { content: homeHtml });
  assert.equal(result.matches, true);
});

test('fails closed when live HTML is unavailable', () => {
  assert.equal(validatePageContentIdentity(page, {}).reason, 'live_page_content_unavailable');
});

test('shared signature detector identifies the HOME payload only on static page URLs', () => {
  assert.equal(isStaticPageHomepagePayload(page, homeHtml), true);
  assert.equal(isStaticPageHomepagePayload({ url: 'https://www.smarttravelfinance.com/' }, homeHtml), false);
  assert.equal(isStaticPageHomepagePayload(page, '<main><h1>Bank Comparison</h1></main>'), false);
});
