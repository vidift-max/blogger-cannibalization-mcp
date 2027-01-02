import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEditorialWizardState } from '../src/editorial-wizard-state.js';

test('accepts a bounded wizard snapshot with approved fields and stages 1 through 8', () => {
  for (let step = 1; step <= 8; step += 1) {
    assert.deepEqual(validateEditorialWizardState({
      step,
      savedAt: '2027-01-02T00:00:00.000Z',
      fields: { topic: 'Mortgage rates', researchSources: 'https://example.com', imagePlan: 'hero' }
    }), { valid: true });
  }
});

test('rejects invalid stages, arrays, and missing fields', () => {
  assert.equal(validateEditorialWizardState({ step: 0, fields: {} }).valid, false);
  assert.equal(validateEditorialWizardState({ step: 9, fields: {} }).valid, false);
  assert.equal(validateEditorialWizardState({ step: 1, fields: [] }).valid, false);
  assert.equal(validateEditorialWizardState([]).valid, false);
});

test('rejects unknown fields and non-primitive field values', () => {
  assert.deepEqual(validateEditorialWizardState({ step: 2, fields: { unexpected: 'x' } }), {
    valid: false, error: 'editorial_wizard_state_fields_invalid'
  });
  assert.equal(validateEditorialWizardState({ step: 2, fields: { topic: { nested: true } } }).valid, false);
});

test('rejects snapshots above the 80 KB limit', () => {
  const result = validateEditorialWizardState({ step: 2, fields: { topic: 'x'.repeat(81000) } });
  assert.deepEqual(result, { valid: false, error: 'editorial_wizard_state_invalid' });
});
