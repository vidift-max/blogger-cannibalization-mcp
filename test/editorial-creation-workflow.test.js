import test from 'node:test';
import assert from 'node:assert/strict';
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
  assert.throws(() => advanceEditorialCreation(initial), /invalid_editorial_creation_state|content_type_required/);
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
