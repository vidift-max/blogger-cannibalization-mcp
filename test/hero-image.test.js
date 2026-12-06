import test from 'node:test';
import assert from 'node:assert/strict';
import { extractHeroImageUrl } from '../src/hero-image.js';

test('extracts the first hero image from Blogger content', () => {
  assert.equal(
    extractHeroImageUrl('<div><img src="https://blogger.googleusercontent.com/img/a.jpg"></div>'),
    'https://blogger.googleusercontent.com/img/a.jpg'
  );
});

test('prefers Blogger lazy-loaded image source over placeholder src', () => {
  assert.equal(
    extractHeroImageUrl('<img src="https://example.com/blank.gif" data-src="https://blogger.googleusercontent.com/hero.jpg">'),
    'https://blogger.googleusercontent.com/hero.jpg'
  );
});

test('supports protocol-relative and HTML-escaped image URLs', () => {
  assert.equal(
    extractHeroImageUrl('<img src="//blogger.googleusercontent.com/img.jpg?a=1&amp;b=2">'),
    'https://blogger.googleusercontent.com/img.jpg?a=1&b=2'
  );
});

test('skips unsafe and non-image URL schemes', () => {
  assert.equal(
    extractHeroImageUrl('<img src="data:image/png;base64,AAAA"><img src="javascript:alert(1)">'),
    null
  );
});

test('returns null when the content has no image', () => {
  assert.equal(extractHeroImageUrl('<p>Texto sem imagem</p>'), null);
});

test('continues to the next image when the first image URL is unusable', () => {
  assert.equal(
    extractHeroImageUrl('<img src="/relative.jpg"><img src="https://example.com/hero.jpg">'),
    'https://example.com/hero.jpg'
  );
});
