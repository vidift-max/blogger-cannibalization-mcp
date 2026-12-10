import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEditorialComponents } from '../src/editorial-components.js';

test('rejects quiz options beyond the supported maximum instead of silently truncating', () => {
  const result = validateEditorialComponents([{
    type: 'quiz', title: 'Quiz', question: 'Pergunta?',
    options: ['A','B','C','D','E','F','G'], correct_index: 0, explanation: 'Explicação'
  }]);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes('invalid_quiz_0'));
});

test('rejects tabs beyond the supported maximum instead of silently truncating', () => {
  const result = validateEditorialComponents([{
    type: 'tabs', title: 'Abas',
    items: Array.from({ length: 9 }, (_, index) => ({ title: 'Aba ' + index, text: 'Conteúdo ' + index }))
  }]);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes('invalid_tabs_0'));
});

test('rejects chips beyond the supported maximum instead of silently truncating', () => {
  const result = validateEditorialComponents([{
    type: 'chips', title: 'Temas',
    items: Array.from({ length: 21 }, (_, index) => 'Tema ' + index)
  }]);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes('invalid_chips_0'));
});

test('accepts components at their documented item limits', () => {
  const result = validateEditorialComponents([
    { type: 'quiz', title: 'Quiz', question: 'Pergunta?', options: ['A','B','C','D','E','F'], correct_index: 0, explanation: 'Explicação' },
    { type: 'tabs', title: 'Abas', items: Array.from({ length: 8 }, (_, index) => ({ title: 'Aba ' + index, text: 'Conteúdo ' + index })) },
    { type: 'chips', title: 'Temas', items: Array.from({ length: 20 }, (_, index) => 'Tema ' + index) }
  ]);
  assert.equal(result.valid, true);
  assert.equal(result.components[0].options.length, 6);
  assert.equal(result.components[1].items.length, 8);
  assert.equal(result.components[2].items.length, 20);
});
