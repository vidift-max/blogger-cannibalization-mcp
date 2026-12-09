import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEditorialImage, renderResponsiveEditorialImage } from './editorial-media.js';

const validImage = {
  src: 'https://cdn.example.com/hero.jpg',
  srcset: [
    { src: 'https://cdn.example.com/hero-480.jpg', width: 480 },
    { src: 'https://cdn.example.com/hero-960.jpg', width: 960 }
  ],
  sizes: '(max-width: 700px) 100vw, 700px',
  alt: 'Pessoa analisando documentos financeiros',
  width: 1400,
  height: 900,
  role: 'hero',
  caption: 'Imagem ilustrativa'
};

test('normalizes verified HTTPS responsive image candidates', () => {
  const result = normalizeEditorialImage(validImage);
  assert.equal(result.valid, true);
  assert.deepEqual(result.image.srcset.map(item => item.width), [480, 960]);
});

test('rejects non-HTTPS URLs, credentials and missing informative alt text', () => {
  for (const src of ['http://cdn.example.com/a.jpg', 'javascript:alert(1)', 'https://user:pass@example.com/a.jpg']) {
    assert.equal(normalizeEditorialImage({ ...validImage, src }).valid, false);
  }
  assert.ok(normalizeEditorialImage({ ...validImage, alt: '' }).errors.includes('image_alt_required'));
});

test('rejects duplicate or malformed srcset candidates', () => {
  const result = normalizeEditorialImage({
    ...validImage,
    srcset: [
      { src: 'https://cdn.example.com/a.jpg', width: 480 },
      { src: 'https://cdn.example.com/b.jpg', width: 480 }
    ]
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes('invalid_image_srcset_candidate'));
});

test('prioritizes only an above-the-fold hero image', () => {
  const hero = renderResponsiveEditorialImage(validImage, { aboveFold: true });
  assert.match(hero.html, /fetchpriority="high"/);
  assert.match(hero.html, /loading="eager"/);
  assert.match(hero.html, /480w/);
  const belowFold = renderResponsiveEditorialImage(validImage, { aboveFold: false });
  assert.doesNotMatch(belowFold.html, /fetchpriority/);
  assert.match(belowFold.html, /loading="lazy"/);
});

test('decorative images require empty alt text and dimensions remain explicit', () => {
  const result = renderResponsiveEditorialImage({
    src: validImage.src, width: 400, height: 300, role: 'decorative', alt: ''
  });
  assert.equal(result.valid, true);
  assert.match(result.html, /alt=""/);
  assert.match(result.html, /width="400"/);
  assert.match(result.html, /height="300"/);
});

test('escapes caption and alt text instead of accepting markup', () => {
  const result = renderResponsiveEditorialImage({
    ...validImage, caption: '<script>alert(1)</script>', alt: 'Foto "principal"'
  });
  assert.equal(result.valid, true);
  assert.doesNotMatch(result.html, /<script>/);
  assert.match(result.html, /&lt;script&gt;/);
});

test('emite política de referrer restritiva e título escapado', () => {
  const result = renderResponsiveEditorialImage({
    src: 'https://images.example/content.jpg', alt: 'Imagem informativa',
    width: 800, height: 600, role: 'content', title: 'Título "seguro"'
  });
  assert.equal(result.valid, true);
  assert.match(result.html, /referrerpolicy="no-referrer"/);
  assert.match(result.html, /title="Título &quot;seguro&quot;"/);
});
