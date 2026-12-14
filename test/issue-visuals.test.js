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


test('editorial evidence snippets remain pending while the global marker system has no artificial cap', async () => {
  const ui = await read('../public/corrections-center.js');
  assert.ok(ui.includes("BloggerIssueVisuals.mark(snippet,{id:item.key+':evidence:'+index,state:lifecycleState"));
  assert.ok(ui.includes("Trecho de evidência pendente de correção e verificação"));
  assert.doesNotMatch(ui, /markerCount<5/);
});

test('issue markers are accessible buttons and open a floating detail panel',async()=>{
 const [script,css,ui]=await Promise.all([read('../public/issue-visuals.js'),read('../public/blogger-shell.css'),read('../public/corrections-center.js')]);
 assert.match(script,/dot\.type='button'/);
 assert.match(script,/addEventListener\('click'/);
 assert.match(script,/role','dialog'/);
 assert.match(script,/bc:issue-open/);
 assert.match(css,/\.bc-issue-panel/);
 assert.doesNotMatch(ui,/markerCount<5/);
 assert.match(ui,/reason:item\.reason/);
 assert.match(ui,/action:item\.action,url:item\.url/);
 assert.match(ui,/correctionUrl:correctionTarget\.pathname\+correctionTarget\.search/);
 assert.match(script,/bc-issue-panel-correction/);
});
