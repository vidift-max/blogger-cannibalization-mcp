import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInspectionCommand, inspectionCommandLimits } from '../src/agent-command-policy.js';

const active = { sessionActive: true, paused: false, stopped: false, host: 'www.blogger.com', pathname: '/blog/layout/123' };
const domTarget = { id: 'gadget-html1', source: 'dom', label: 'HTML/JavaScript Gadget', role: 'button' };

test('allows bounded observation, capture, Gadget clicks and panel inspection on an authorized Blogger page', () => {
  for (const type of ['observe', 'capture']) assert.equal(validateInspectionCommand({ type }, active).ok, true);
  assert.equal(validateInspectionCommand({ type: 'click', target: domTarget }, active).ok, true);
  assert.equal(validateInspectionCommand({ type: 'open_panel', target: domTarget }, active).ok, true);
  assert.equal(validateInspectionCommand({ type: 'close_panel', target: domTarget }, active).ok, true);
  for (const type of ['click', 'open_panel', 'close_panel']) {
    assert.equal(validateInspectionCommand({ type, target: { id: 'unknown-control', source: 'dom', role: 'button' } }, active).reason, 'mutation_control_blocked');
  }
});

test('allows small scroll steps and only navigation keys', () => {
  assert.equal(validateInspectionCommand({ type: 'scroll', deltaY: 650 }, active).ok, true);
  assert.equal(validateInspectionCommand({ type: 'keypress', key: 'PageDown' }, active).ok, true);
  assert.equal(validateInspectionCommand({ type: 'keypress', key: 'ArrowUp' }, active).ok, true);
  assert.ok(inspectionCommandLimits.maxScrollPixelsPerAction <= 800);
});

test('blocks inactive, paused, stopped and out-of-scope sessions/pages', () => {
  assert.equal(validateInspectionCommand({ type: 'capture' }, { ...active, sessionActive: false }).reason, 'session_not_active');
  assert.equal(validateInspectionCommand({ type: 'click', target: domTarget }, { ...active, paused: true }).reason, 'session_not_active');
  assert.equal(validateInspectionCommand({ type: 'capture' }, { ...active, stopped: true }).reason, 'session_not_active');
  assert.equal(validateInspectionCommand({ type: 'capture' }, { ...active, host: 'accounts.google.com' }).reason, 'page_outside_inspection_allowlist');
  assert.equal(validateInspectionCommand({ type: 'capture' }, { ...active, pathname: '/blog/posts/123' }).reason, 'page_outside_inspection_allowlist');
  assert.equal(validateInspectionCommand({ type: 'capture' }, { ...active, pathname: '/blog/settings/basic' }).ok, true);
});

test('blocks save, publish, delete, remove and other mutation controls', () => {
  for (const label of ['Salvar', 'Save changes', 'Publicar', 'Delete Gadget', 'Remover', 'Apply changes', 'Editar Gadget', 'Edit HTML', 'Update settings', 'Atualizar configuração', 'Alterar layout', 'Add widget', 'Adicionar Gadget', 'Create page', 'Criar página', 'Enable feature', 'Desativar opção']) {
    const result = validateInspectionCommand({ type: 'click', target: { ...domTarget, label } }, active);
    assert.equal(result.ok, false, label);
    assert.equal(result.reason, 'mutation_control_blocked', label);
  }
});

test('blocks arbitrary selectors, broad visual clicks, oversized scrolling and mutating keyboard shortcuts', () => {
  assert.equal(validateInspectionCommand({ type: 'click', target: { selector: 'body', source: 'dom' } }, active).reason, 'invalid_target');
  assert.equal(validateInspectionCommand({ type: 'click', target: { id: 'screen', source: 'visual', x: 0, y: 0, width: 900, height: 700, viewportWidth: 1000, viewportHeight: 700 } }, active).reason, 'visual_target_too_broad');
  assert.equal(validateInspectionCommand({ type: 'scroll', deltaY: 2000 }, active).reason, 'scroll_limit_exceeded');
  assert.equal(validateInspectionCommand({ type: 'keypress', key: 'Enter' }, active).reason, 'key_not_allowed');
  assert.equal(validateInspectionCommand({ type: 'keypress', key: 'Control+S' }, active).reason, 'key_not_allowed');
});

test('pause and stop are always represented as explicit control commands', () => {
  assert.deepEqual(validateInspectionCommand({ type: 'pause' }, active), { ok: true, command: { type: 'pause' } });
  assert.deepEqual(validateInspectionCommand({ type: 'stop' }, active), { ok: true, command: { type: 'stop' } });
});

test('unknown command types fail closed', () => {
  assert.equal(validateInspectionCommand({ type: 'execute_script', source: 'alert(1)' }, active).reason, 'command_not_allowed');
});
