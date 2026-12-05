import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/demo-pages.yml', import.meta.url), 'utf8');
const guide = readFileSync(new URL('../docs/demo-pages-deployment.md', import.meta.url), 'utf8');

test('Pages demo deployment is manual only', () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:\n/m);
  assert.doesNotMatch(workflow, /^  push:/m);
  assert.doesNotMatch(workflow, /^  pull_request:/m);
});

test('Pages deployment grants only the required read and Pages identity permissions', () => {
  assert.match(workflow, /permissions:\n  contents: read\n  pages: write\n  id-token: write/);
  assert.match(workflow, /environment:\n      name: github-pages/);
});

test('Pages artifact publishes only the standalone fictional demo', () => {
  assert.match(workflow, /cp public\/demo\.html _site\/index\.html/);
  assert.match(workflow, /path: _site/);
  assert.doesNotMatch(workflow, /cp -r public|path: \.|path: public|cp -r \. /);
  assert.doesNotMatch(workflow, /\.env|TOKEN_ENCRYPTION_KEY|DATABASE_URL/);
});

test('Pages workflow uses official GitHub Pages deployment actions', () => {
  assert.match(workflow, /actions\/configure-pages@v5/);
  assert.match(workflow, /actions\/upload-pages-artifact@v4/);
  assert.match(workflow, /actions\/deploy-pages@v4/);
});

test('deployment guide clearly states setup, manual publication, and demo-only scope', () => {
  assert.match(guide, /Settings → Pages/);
  assert.match(guide, /GitHub Actions/);
  assert.match(guide, /Run workflow/);
  assert.ok(guide.includes("**somente** `public/demo.html`"));
  assert.match(guide, /não publica alterações em nenhum blog/);
  assert.match(guide, /não há URL pública confirmada/);
});
