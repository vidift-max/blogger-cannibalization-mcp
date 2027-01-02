import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEditorialWizardState } from '../src/editorial-wizard-state.js';

test('accepts bounded snapshots for each approved wizard stage', () => {
  for (let step = 1; step <= 8; step += 1) {
    assert.deepEqual(validateEditorialWizardState({
      step, savedAt: '2027-01-02T00:00:00.000Z',
      fields: { topic: 'Mortgage rates', researchSources: 'https://example.com', imagePlan: 'hero' }
    }), { valid: true });
  }
});

test('rejects invalid stages and malformed snapshot shapes', () => {
  for (const state of [
    { step: 0, fields: {} }, { step: 9, fields: {} },
    { step: 1, fields: [] }, [], null
  ]) assert.equal(validateEditorialWizardState(state).valid, false);
});

test('rejects unapproved field names and non-primitive values', () => {
  assert.deepEqual(validateEditorialWizardState({ step: 2, fields: { unexpected: 'x' } }), {
    valid: false, error: 'editorial_wizard_state_fields_invalid'
  });
  assert.equal(validateEditorialWizardState({ step: 2, fields: { topic: { nested: true } } }).valid, false);
});

test('rejects snapshots above 80 KB', () => {
  assert.deepEqual(validateEditorialWizardState({
    step: 2, fields: { topic: 'x'.repeat(81000) }
  }), { valid: false, error: 'editorial_wizard_state_invalid' });
});
