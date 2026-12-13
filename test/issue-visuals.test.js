import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('shared issue visuals distinguish pending and verified states', async () => {
  const [script, css, shell] = await Promise.all([
    read('../public/issue-visuals.js'),
    read('../public/blogger-shell.css'),
    read('../public/blogger-shell.js')
  ]);
  assert.ok(script.includes("new Set(['pending', 'resolved'])"));
  assert.ok(script.includes("element.dataset.bcIssueState = normalized"));
  assert.ok(script.includes("dot.dataset.state = normalized"));
  assert.ok(script.includes("issue.state === 'resolved'"));
  assert.ok(script.includes("issues.length > 0"));
  assert.ok(css.includes('rgba(217,45,32,.12)'));
  assert.ok(css.includes('rgba(18,183,106,.12)'));
  assert.ok(css.includes('bc-issue-pulse'));
  assert.ok(css.includes('prefers-reduced-motion:reduce'));
  assert.ok(shell.includes('/issue-visuals.js'));
});

test('a document is green only after all findings are verified or a completed audit finds none', async () => {
  const script = await read('../public/issue-visuals.js');
  assert.match(script, /issues\.every\(issue => issue && issue\.state === 'resolved'\)/);
  assert.match(script, /options\.auditComplete === true/);
  assert.match(script, /bc-document-resolved/);
  assert.match(script, /bc-document-pending/);
  assert.match(script, /bc-document-unverified/);
});


test('editorial evidence snippets receive their own pending visual marker', async () => {
  const ui = await read('../public/corrections-center.js');
  assert.match(ui, /BloggerIssueVisuals\.mark\(snippet,\{id:item\.key\+'\:evidence\:'\+index,state:'pending'/);
  assert.match(ui, /Trecho de evidência pendente de correção e verificação/);
  assert.doesNotMatch(ui, /mark\(snippet,\{[^}]*state:'resolved'/);
});
