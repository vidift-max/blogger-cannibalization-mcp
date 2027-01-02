import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInspectionCommand, inspectionCommandLimits } from '../src/agent-command-policy.js';

const active = { sessionActive: true, paused: false, stopped: false, host: 'www.blogger.com', origin: 'https://www.blogger.com', pathname: '/blog/layout/123', userId: 'user-1', blogId: 'blog-1', captureRunId: 'run-1', permissionRevision: '1', permissions: { observe: true, capture: true, click: true, scroll: true, keypress: true } };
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
  assert.equal(validateInspectionCommand({ type: 'capture' }, { ...active, origin: 'https://accounts.google.com' }).reason, 'page_outside_inspection_allowlist');
  assert.equal(validateInspectionCommand({ type: 'capture' }, { ...active, pathname: '/blog/posts/123' }).reason, 'page_outside_inspection_allowlist');
  assert.equal(validateInspectionCommand({ type: 'capture' }, { ...active, pathname: '/blog/settings/basic' }).ok, true);
});

test('blocks every capability when its explicit session permission is missing or false', () => {
  const cases = [
    [{ type: 'observe' }, 'observe'],
    [{ type: 'capture' }, 'capture'],
    [{ type: 'click', target: domTarget }, 'click'],
    [{ type: 'open_panel', target: domTarget }, 'click'],
    [{ type: 'close_panel', target: domTarget }, 'click'],
    [{ type: 'scroll', deltaY: 100 }, 'scroll'],
    [{ type: 'keypress', key: 'PageDown' }, 'keypress']
  ];
  for (const [command, permission] of cases) {
    assert.equal(validateInspectionCommand(command, { ...active, permissions: { ...active.permissions, [permission]: false } }).reason, 'permission_not_granted', permission);
    const missing = { ...active, permissions: { ...active.permissions } };
    delete missing.permissions[permission];
    assert.equal(validateInspectionCommand(command, missing).reason, 'permission_not_granted', permission + ' missing');
    assert.equal(validateInspectionCommand(command, { ...active, permissions: undefined }).reason, 'permission_not_granted', permission + ' permissions missing');
  }
});

test('pause and stop remain available as safety controls without granting browser capabilities', () => {
  const restricted = { ...active, permissions: {} };
  assert.equal(validateInspectionCommand({ type: 'pause' }, restricted).ok, true);
  assert.equal(validateInspectionCommand({ type: 'stop' }, restricted).ok, true);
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


test('inspection runtime executes one validated command per step and records order', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  const events = [];
  const runtime = createInspectionAgentRuntime({
    getContext: async () => active,
    observe: async () => { events.push('observe'); return { page: 'layout' }; },
    plan: async snapshot => { events.push('plan'); assert.equal(snapshot.page, 'layout'); return { type: 'scroll', deltaY: 300 }; },
    execute: async (command, meta) => { events.push('execute'); assert.equal(command.deltaY, 300); return meta.sequence; }
  });
  assert.deepEqual(await runtime.step(), { state: 'ready', executed: true, sequence: 1, result: 1 });
  assert.deepEqual(events, ['observe', 'plan', 'execute']);
});

test('inspection runtime blocks execution when any required session binding is missing', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  for (const field of ['userId', 'blogId', 'captureRunId', 'permissionRevision', 'origin']) {
    let executions = 0;
    const incomplete = { ...active };
    delete incomplete[field];
    const runtime = createInspectionAgentRuntime({
      getContext: async () => incomplete,
      observe: async () => ({}),
      plan: async () => ({ type: 'observe' }),
      execute: async () => { executions += 1; }
    });
    const result = await runtime.step();
    assert.equal(result.state, 'blocked', field);
    assert.equal(result.reason, 'session_binding_incomplete', field);
    assert.equal(executions, 0, field);
  }
});

test('inspection runtime fails closed on unsafe plans and does not execute them', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  let executions = 0;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => active,
    observe: async () => ({}),
    plan: async () => ({ type: 'click', target: { id: 'save-button', source: 'dom', label: 'Salvar' } }),
    execute: async () => { executions += 1; }
  });
  const result = await runtime.step();
  assert.equal(result.state, 'blocked');
  assert.equal(result.reason, 'mutation_control_blocked');
  assert.equal(executions, 0);
});

test('pause and stop interrupt the inspection runtime and prevent subsequent actions', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  let executions = 0;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => active,
    observe: async () => ({}),
    plan: async () => ({ type: 'observe' }),
    execute: async () => { executions += 1; }
  });
  assert.equal(runtime.pause(), 'paused');
  assert.equal((await runtime.step()).reason, 'runtime_not_running');
  assert.equal(runtime.resume(), 'ready');
  assert.equal((await runtime.step()).executed, true);
  assert.equal(runtime.stop(), 'stopped');
  assert.equal((await runtime.step()).reason, 'runtime_not_running');
  assert.equal(executions, 1);
});

test('inspection runtime does not run concurrent steps', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const runtime = createInspectionAgentRuntime({
    getContext: async () => active,
    observe: async () => { await wait; return {}; },
    plan: async () => ({ type: 'observe' }),
    execute: async () => 'ok'
  });
  const first = runtime.step();
  await Promise.resolve();
  const second = await runtime.step();
  assert.equal(second.reason, 'step_already_running');
  release();
  assert.equal((await first).executed, true);
});


test('inspection runtime rechecks the exact capability grant immediately before execution', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  let contextReads = 0;
  let executions = 0;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => {
      contextReads += 1;
      return contextReads === 1
        ? active
        : { ...active, permissions: { ...active.permissions, scroll: false } };
    },
    observe: async () => ({ page: 'layout' }),
    plan: async () => ({ type: 'scroll', deltaY: 200 }),
    execute: async () => { executions += 1; }
  });
  const result = await runtime.step();
  assert.equal(result.state, 'blocked');
  assert.equal(result.reason, 'permission_not_granted');
  assert.equal(executions, 0);
});

test('inspection runtime rechecks remote pause immediately before executing a planned action', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  let contextReads = 0;
  let executions = 0;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => (++contextReads === 1 ? active : { ...active, paused: true }),
    observe: async () => ({ page: 'layout' }),
    plan: async () => ({ type: 'scroll', deltaY: 200 }),
    execute: async () => { executions += 1; }
  });
  const result = await runtime.step();
  assert.equal(result.state, 'paused');
  assert.equal(result.reason, 'session_not_active');
  assert.equal(executions, 0);
});


test('remote pause aborts an in-flight planning adapter before any command is executed', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  let releasePlan;
  let planStarted;
  const started = new Promise(resolve => { planStarted = resolve; });
  const waitForPlan = new Promise(resolve => { releasePlan = resolve; });
  let executions = 0;
  let receivedSignal;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => active,
    observe: async () => ({}),
    plan: async (_snapshot, { signal }) => {
      receivedSignal = signal;
      planStarted();
      await waitForPlan;
      return { type: 'observe' };
    },
    execute: async () => { executions += 1; }
  });
  const pending = runtime.step();
  await started;
  assert.equal(runtime.pause(), 'paused');
  assert.equal(receivedSignal.aborted, true);
  releasePlan();
  const result = await pending;
  assert.equal(result.executed, false);
  assert.equal(result.reason, 'runtime_interrupted');
  assert.equal(executions, 0);
  assert.equal(runtime.getState(), 'paused');
});

test('remote stop signals an executing adapter and reports that the action had already started', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  let signal;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const runtime = createInspectionAgentRuntime({
    getContext: async () => active,
    observe: async () => ({}),
    plan: async () => ({ type: 'observe' }),
    execute: async (_command, meta) => {
      signal = meta.signal;
      markStarted();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('adapter_aborted')), { once: true });
      });
    }
  });
  const pending = runtime.step();
  await started;
  assert.equal(runtime.stop(), 'stopped');
  assert.equal(signal.aborted, true);
  const result = await pending;
  assert.equal(result.state, 'stopped');
  assert.equal(result.executed, true);
  assert.equal(result.interrupted, true);
  assert.equal(result.reason, 'runtime_interrupted');
});


test('inspection runtime blocks execution if any authorized session identity changes mid-step', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  const initial = { ...active, userId: 'user-1', blogId: 'blog-1', captureRunId: 'run-1', permissionRevision: '1', origin: 'https://www.blogger.com' };
  const changes = [
    ['userId', 'user-2'],
    ['blogId', 'blog-2'],
    ['captureRunId', 'run-2'],
    ['permissionRevision', '2'],
    ['origin', 'https://accounts.google.com']
  ];
  for (const [field, value] of changes) {
    let contextReads = 0;
    let executions = 0;
    const runtime = createInspectionAgentRuntime({
      getContext: async () => (++contextReads === 1 ? initial : { ...initial, [field]: value }),
      observe: async () => ({ page: 'layout' }),
      plan: async () => ({ type: 'scroll', deltaY: 120 }),
      execute: async () => { executions += 1; }
    });
    const result = await runtime.step();
    assert.equal(result.state, 'blocked', field);
    assert.equal(result.executed, false, field);
    assert.equal(result.reason, 'session_binding_changed', field);
    assert.equal(executions, 0, field);
  }
});
test('inspection runtime also blocks when a previously bound session identity disappears', async () => {
  const { createInspectionAgentRuntime } = await import('../src/agent-command-policy.js');
  const initial = { ...active, user_id: 'user-1', blog_id: 'blog-1', capture_run_id: 'run-1' };
  const changed = { ...active, user_id: 'user-1', capture_run_id: 'run-1' };
  delete changed.blogId;
  delete changed.blog_id;
  let contextReads = 0;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => (++contextReads === 1 ? initial : changed),
    observe: async () => ({}),
    plan: async () => ({ type: 'observe' }),
    execute: async () => assert.fail('must not execute without the original blog binding')
  });
  const result = await runtime.step();
  assert.equal(result.reason, 'session_binding_changed');
  assert.equal(result.executed, false);
});
