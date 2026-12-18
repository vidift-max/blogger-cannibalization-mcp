import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createEditorialCreationState,
  setEditorialContentType,
  advanceEditorialCreation,
  returnToEditorialCreationStage,
  saveEditorialCreationValue,
  serializeEditorialCreationState,
  restoreEditorialCreationState,
  validateEditorialCreationState
} from '../src/editorial-creation-workflow.js';

test('content type is the first mandatory step and only article/page are accepted', () => {
  const initial = createEditorialCreationState();
  assert.equal(initial.stage, 'content_type');
  assert.equal(initial.contentType, null);
  assert.throws(() => advanceEditorialCreation(initial), /editorial_creation_stage_evidence_required|content_type_required/);
  assert.throws(() => setEditorialContentType(initial, 'news'), /invalid_content_type/);
  assert.equal(setEditorialContentType(initial, 'article').stage, 'html_architecture');
  assert.equal(setEditorialContentType(initial, 'page').contentType, 'page');
});

test('the workflow advances one stage at a time only when the current stage has evidence', () => {
  let state = setEditorialContentType(createEditorialCreationState(), 'page');
  assert.throws(() => advanceEditorialCreation(state), /editorial_creation_stage_evidence_required/);
  state = advanceEditorialCreation(state, { architectureSummary: { sections: 3 } });
  assert.equal(state.stage, 'research_settings');
  state = advanceEditorialCreation(state, { period: '7d', language: 'pt-BR', market: 'BR' });
  assert.equal(state.stage, 'chatgpt_research');
  state = advanceEditorialCreation(state, { chatgptPrompt: 'prompt' });
  assert.equal(state.stage, 'brief_review');
  state = advanceEditorialCreation(state, { chatgptBrief: 'brief' });
  assert.equal(state.stage, 'claude_production');
  state = advanceEditorialCreation(state, { claudeDraft: 'draft' });
  assert.equal(state.stage, 'final_review');
  assert.throws(() => advanceEditorialCreation(state, { finalReview: true }), /editorial_creation_already_at_final_stage/);
});

test('back navigation preserves saved values and invalidates only later completion markers', () => {
  let state = setEditorialContentType(createEditorialCreationState(), 'article');
  state = advanceEditorialCreation(state, { architectureVersionId: 'arch-1' });
  state = saveEditorialCreationValue(state, 'researchPreferences', { period: '7d' });
  const returned = returnToEditorialCreationStage(state, 'html_architecture');
  assert.equal(returned.stage, 'html_architecture');
  assert.deepEqual(returned.values.researchPreferences, { period: '7d' });
  assert.deepEqual(returned.completedStages, ['content_type']);
});

test('snapshots restore valid progress and reject malformed or unsupported state', () => {
  const state = saveEditorialCreationValue(
    setEditorialContentType(createEditorialCreationState(), 'page'),
    'briefing', { sourceCount: 2 }
  );
  const restored = restoreEditorialCreationState(serializeEditorialCreationState(state));
  assert.equal(validateEditorialCreationState(restored), true);
  assert.equal(restored.contentType, 'page');
  assert.deepEqual(restored.values.briefing, { sourceCount: 2 });
  assert.throws(() => restoreEditorialCreationState('{broken'), /invalid_editorial_creation_snapshot/);
  assert.throws(() => restoreEditorialCreationState({ version: 99 }), /invalid_editorial_creation_snapshot/);
});

test('state validation rejects skipped, reordered, future, and duplicate completion markers', () => {
  const valid = setEditorialContentType(createEditorialCreationState(), 'article');
  assert.equal(validateEditorialCreationState(valid), true);
  assert.equal(validateEditorialCreationState({ ...valid, completedStages: [] }), false);
  assert.equal(validateEditorialCreationState({ ...valid, completedStages: ['html_architecture'] }), false);
  assert.equal(validateEditorialCreationState({ ...valid, completedStages: ['content_type', 'content_type'] }), false);
  assert.equal(validateEditorialCreationState({ ...valid, stage: 'final_review' }), false);
  assert.equal(validateEditorialCreationState({ ...valid, contentType: 'video' }), false);
  assert.equal(validateEditorialCreationState({ ...valid, values: [] }), false);
});

test('changing the content type resets the workflow and its dependent saved values', () => {
  let state = setEditorialContentType(createEditorialCreationState(), 'article');
  state = saveEditorialCreationValue(state, 'briefing', 'old article briefing');
  const changed = setEditorialContentType(state, 'page');
  assert.equal(changed.contentType, 'page');
  assert.equal(changed.stage, 'html_architecture');
  assert.deepEqual(changed.completedStages, ['content_type']);
  assert.deepEqual(changed.values, {});
});

test('the creation page requires Article or Page before revealing the HTML architecture', () => {
  const html = readFileSync(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const gate = html.indexOf('id="editorialContentTypeGate"');
  const architecture = html.indexOf('id="htmlArchitectureLibrary"');
  const workspace = html.indexOf('id="editorialCreationWorkspace" hidden');
  assert.ok(gate >= 0 && architecture > gate);
  assert.ok(workspace > gate);
  assert.match(html, /data-editorial-content-type="article"/);
  assert.match(html, /data-editorial-content-type="page"/);
  assert.match(script, /editorialCreationWorkspace'\)\.hidden = false/);
  assert.doesNotMatch(script, /requestedCreateType/);
});

test('creation inherits the overview active blog and cannot switch it through the URL or page selector', () => {
  const html = readFileSync(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(html, /<select id="blogSelect" hidden/);
  assert.doesNotMatch(html, /Blog de destino/);
  assert.match(html, /href="\/app\.html"/);
  assert.match(script, /data\.selectedBlogId/);
  assert.doesNotMatch(script, /get\('blogId'\)/);
  assert.doesNotMatch(script, /api\('\/blogs\/selected'/);
  assert.doesNotMatch(script, /blogSelect'\)\.addEventListener\('change'/);
});

test('editorial prompt and Claude package resolve the active Blogger on the server', () => {
  const routes = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const promptStart = routes.indexOf("router.post('/editorial/chatgpt-prompt'");
  const packageStart = routes.indexOf("router.post('/editorial/claude-package'");
  const validateStart = routes.indexOf("router.post('/editorial/validate-claude-response'");
  const promptRoute = routes.slice(promptStart, packageStart);
  const packageRoute = routes.slice(packageStart, validateStart);
  assert.ok(promptStart >= 0 && packageStart > promptStart && validateStart > packageStart);
  for (const route of [promptRoute, packageRoute]) {
    assert.match(route, /JOIN editorial_selected_blogs selected/);
    assert.doesNotMatch(route, /req\.body\?\.blogId|requestedBlogId/);
  }
  const promptClientStart = client.indexOf("api('/editorial/chatgpt-prompt'");
  const promptClientEnd = client.indexOf('});', promptClientStart);
  const packageClientStart = client.indexOf("api('/editorial/claude-package'");
  const packageClientEnd = client.indexOf('});', packageClientStart);
  assert.doesNotMatch(client.slice(promptClientStart, promptClientEnd), /blogId:/);
  assert.doesNotMatch(client.slice(packageClientStart, packageClientEnd), /blogId:/);
});
